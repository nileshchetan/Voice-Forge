import tempfile
import unittest
from pathlib import Path

from emotion_adapter import (
    CORE_EMOTION_PROFILES,
    EmotionEngineError,
    ExpressiveEmotionAdapter,
    normalize_emotion_id,
)


class TestExpressiveEmotionAdapter(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.adapter = ExpressiveEmotionAdapter(
            xtts_models_dir=root / "xtts",
            openvoice_models_dir=root / "openvoice",
        )

    def tearDown(self):
        self.tmp.cleanup()

    def test_core_11_emotions_present_and_aliases_resolve(self):
        expected = {
            "happy",
            "sad",
            "angry",
            "fear",
            "horror",
            "romantic",
            "emotional",
            "dramatic",
            "calm",
            "excited",
            "professional_broadcasting",
        }
        self.assertEqual(set(CORE_EMOTION_PROFILES.keys()), expected)
        self.assertEqual(normalize_emotion_id("fearful"), "fear")
        self.assertEqual(normalize_emotion_id("broadcast"), "professional_broadcasting")

    def test_rejects_piper_and_rvc_with_honest_422(self):
        for unsupported in ("piper", "rvc"):
            with self.assertRaises(EmotionEngineError) as ctx:
                self.adapter.process_request(
                    {
                        "engine": unsupported,
                        "text": "The corridor went completely silent.",
                        "emotion": {
                            "primaryEmotion": "horror",
                            "secondaryEmotion": "fear",
                            "primaryIntensity": 85,
                            "secondaryIntensity": 60,
                            "emotionBlend": 40,
                            "transitionCurve": "dramatic",
                        },
                    }
                )
            self.assertEqual(ctx.exception.status_code, 422)
            self.assertIsNotNone(ctx.exception.compatibility)
            self.assertFalse(ctx.exception.compatibility["compatible"])

    def test_reports_honest_503_when_xtts_or_openvoice_uninstalled(self):
        for expressive in ("xtts", "openvoice"):
            with self.assertRaises(EmotionEngineError) as ctx:
                self.adapter.process_request(
                    {
                        "engine": expressive,
                        "text": "Good evening, welcome to the studio broadcast.",
                        "emotion": {
                            "primaryEmotion": "professional_broadcasting",
                            "secondaryEmotion": "calm",
                            "primaryIntensity": 70,
                            "secondaryIntensity": 30,
                            "emotionBlend": 25,
                            "transitionCurve": "smooth",
                        },
                    }
                )
            self.assertEqual(ctx.exception.status_code, 503)

    def test_validates_emotion_ids_intensity_bounds_and_blending(self):
        with self.assertRaises(EmotionEngineError) as ctx:
            self.adapter.validate_payload(
                {
                    "engine": "xtts",
                    "text": "Hello",
                    "emotion": {
                        "primaryEmotion": "nonexistent_emotion",
                        "primaryIntensity": 70,
                    },
                }
            )
        self.assertEqual(ctx.exception.status_code, 400)

        with self.assertRaises(EmotionEngineError) as ctx2:
            self.adapter.validate_payload(
                {
                    "engine": "xtts",
                    "text": "Hello",
                    "emotion": {
                        "primaryEmotion": "happy",
                        "primaryIntensity": 140,
                    },
                }
            )
        self.assertEqual(ctx2.exception.status_code, 400)

        pure_excited = self.adapter.blend_prosody("excited", "sad", 100, 100, 0)
        blended = self.adapter.blend_prosody("excited", "sad", 80, 90, 80)
        self.assertGreater(pure_excited["speakingRate"], blended["speakingRate"])
        self.assertGreater(blended["pauseDensity"], pure_excited["pauseDensity"])


if __name__ == "__main__":
    unittest.main()
