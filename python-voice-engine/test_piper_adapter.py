"""
Unit tests for VoiceForge AI Piper TTS adapter:
  - ONNX + JSON voice & language discovery
  - Path confinement & safe identifier validation
  - Sentence/paragraph chunking (including Devanagari & CJK)
  - Honest error handling when Piper runtime or models are absent (never simulated)
  - Real FFmpeg WAV -> MP3 / FLAC transcoding (when ffmpeg is available on host)
  - Chunk progress reporting & cancellation behavior
"""

from __future__ import annotations

import json
import shutil
import tempfile
import threading
import unittest
import wave
from pathlib import Path
from unittest import mock

from piper_adapter import (
    PiperAdapter,
    PiperError,
    PiperSynthesisOptions,
    ensure_within_dir,
    split_text_into_chunks,
    validate_safe_id,
)


def _create_dummy_piper_model_files(
    models_dir: Path,
    filename_stem: str,
    config_payload: dict,
    include_json: bool = True,
) -> Path:
    onnx_path = models_dir / f"{filename_stem}.onnx"
    onnx_path.write_bytes(b"ONNX_HEADER_PLACEHOLDER" * 16)
    if include_json:
        cfg_path = Path(f"{onnx_path}.json")
        cfg_path.write_text(json.dumps(config_payload), encoding="utf-8")
    return onnx_path


def _write_test_pcm_wav(path: Path, sample_rate: int = 22050, duration_sec: float = 0.25) -> None:
    num_samples = int(sample_rate * duration_sec)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(b"\x10\x00" * num_samples)


class TestPiperAdapter(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.models_dir = self.root / "models"
        self.output_dir = self.root / "outputs"
        self.models_dir.mkdir(parents=True, exist_ok=True)
        self.output_dir.mkdir(parents=True, exist_ok=True)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_discovers_voices_and_languages_from_onnx_and_json_pairs(self) -> None:
        _create_dummy_piper_model_files(
            self.models_dir,
            "en_US-lessac-medium",
            {
                "audio": {"sample_rate": 22050, "quality": "medium"},
                "language": {
                    "code": "en_US",
                    "family": "en",
                    "name_english": "English",
                    "country_english": "United States",
                },
                "dataset": "lessac",
                "num_speakers": 1,
                "speaker_id_map": {},
            },
        )
        _create_dummy_piper_model_files(
            self.models_dir,
            "hi_IN-pratham-medium",
            {
                "audio": {"sample_rate": 22050, "quality": "medium"},
                "language": {
                    "code": "hi_IN",
                    "family": "hi",
                    "name_english": "Hindi",
                    "country_english": "India",
                },
                "dataset": "pratham",
                "num_speakers": 1,
            },
        )
        # Orphan .onnx without .onnx.json must be ignored
        _create_dummy_piper_model_files(
            self.models_dir,
            "de_DE-orphan-low",
            {},
            include_json=False,
        )

        adapter = PiperAdapter(models_dir=self.models_dir, output_dir=self.output_dir)
        voices = adapter.list_voices()
        langs = adapter.get_discovered_languages()

        self.assertEqual(len(voices), 2)
        lang_codes = [l["code"] for l in langs]
        self.assertEqual(lang_codes, ["en", "hi"])

        en_voice = next(v for v in voices if v["language"] == "en")
        self.assertEqual(en_voice["gender"], "Female")
        self.assertEqual(en_voice["sampleRate"], 22050)
        self.assertTrue(en_voice["installed"])
        self.assertFalse(en_voice["loaded"])

        hi_voice = next(v for v in voices if v["language"] == "hi")
        self.assertEqual(hi_voice["gender"], "Male")
        self.assertEqual(hi_voice["languageName"], "Hindi")

    def test_path_confinement_and_safe_id_reject_traversal(self) -> None:
        with self.assertRaises(PiperError) as ctx:
            ensure_within_dir(self.output_dir, self.output_dir / ".." / "escape.wav")
        self.assertEqual(ctx.exception.status_code, 400)

        with self.assertRaises(PiperError):
            validate_safe_id("../etc/passwd", "audioId")
        with self.assertRaises(PiperError):
            validate_safe_id("voice;rm -rf /", "voiceId")

        self.assertEqual(validate_safe_id("piper_123abc", "audioId"), "piper_123abc")

    def test_split_text_into_chunks_handles_multilingual_punctuation(self) -> None:
        text = "First sentence here. Second sentence follows!\n\nनमस्ते भारत। यह एक परीक्षण है।"
        chunks = split_text_into_chunks(text, max_chars=40)
        self.assertGreaterEqual(len(chunks), 3)
        self.assertTrue(any("नमस्ते" in c for c in chunks))

    def test_synthesize_fails_honestly_when_piper_runtime_is_unavailable(self) -> None:
        _create_dummy_piper_model_files(
            self.models_dir,
            "en_US-lessac-medium",
            {
                "audio": {"sample_rate": 22050, "quality": "medium"},
                "language": {"code": "en_US", "family": "en", "name_english": "English"},
                "dataset": "lessac",
            },
        )
        adapter = PiperAdapter(models_dir=self.models_dir, output_dir=self.output_dir)

        with mock.patch.object(
            adapter,
            "detect_runtime",
            return_value={
                "available": False,
                "backend": "unavailable",
                "python_package_installed": False,
                "piper_version": None,
                "cli_binary_path": None,
                "ffmpeg_available": False,
                "ffmpeg_path": None,
                "onnx_cuda_available": False,
                "models_dir": str(self.models_dir),
                "supported_export_formats": ["wav"],
            },
        ):
            with self.assertRaises(PiperError) as ctx:
                adapter.synthesize(
                    PiperSynthesisOptions(
                        text="Hello world",
                        voice_id="piper-en_us-lessac-medium",
                        language="en",
                    )
                )
            self.assertEqual(ctx.exception.status_code, 503)
            self.assertIn("not installed", ctx.exception.message.lower())

        # Confirm zero output files were generated
        self.assertEqual(list(self.output_dir.iterdir()), [])

    def test_synthesize_rejects_missing_voice_and_language_mismatch(self) -> None:
        _create_dummy_piper_model_files(
            self.models_dir,
            "en_US-lessac-medium",
            {
                "audio": {"sample_rate": 22050, "quality": "medium"},
                "language": {"code": "en_US", "family": "en", "name_english": "English"},
                "dataset": "lessac",
            },
        )
        adapter = PiperAdapter(models_dir=self.models_dir, output_dir=self.output_dir)

        fake_runtime = {
            "available": True,
            "backend": "python_api",
            "python_package_installed": True,
            "piper_version": "1.3.0",
            "cli_binary_path": None,
            "ffmpeg_available": bool(shutil.which("ffmpeg")),
            "ffmpeg_path": shutil.which("ffmpeg"),
            "onnx_cuda_available": False,
            "models_dir": str(self.models_dir),
            "supported_export_formats": ["wav", "mp3", "flac"],
        }

        with mock.patch.object(adapter, "detect_runtime", return_value=fake_runtime):
            with self.assertRaises(PiperError) as missing_ctx:
                adapter.synthesize(PiperSynthesisOptions(text="Hi", voice_id="nonexistent-voice", language="en"))
            self.assertEqual(missing_ctx.exception.status_code, 404)

            voice_id = adapter.list_voices()[0]["id"]
            with self.assertRaises(PiperError) as mismatch_ctx:
                adapter.synthesize(PiperSynthesisOptions(text="Namaste", voice_id=voice_id, language="hi"))
            self.assertEqual(mismatch_ctx.exception.status_code, 422)

    @unittest.skipUnless(shutil.which("ffmpeg"), "FFmpeg binary required for real MP3/FLAC transcode test")
    def test_real_ffmpeg_wav_to_mp3_and_flac_export(self) -> None:
        adapter = PiperAdapter(models_dir=self.models_dir, output_dir=self.output_dir)
        src_wav = self.output_dir / "source_fixture.wav"
        _write_test_pcm_wav(src_wav, sample_rate=22050, duration_sec=0.3)

        mp3_out = self.output_dir / "exported.mp3"
        out_path, out_sr = adapter.transcode_audio_with_ffmpeg(
            input_wav=src_wav,
            output_path=mp3_out,
            output_format="mp3",
            target_sample_rate=44100,
            channels="mono",
        )
        self.assertEqual(out_sr, 44100)
        self.assertTrue(out_path.is_file())
        mp3_bytes = out_path.read_bytes()
        self.assertGreater(len(mp3_bytes), 500)
        # Valid MP3 starts with ID3 header or MPEG sync frame (0xFF 0xFB/0xF3/0xF2)
        self.assertTrue(mp3_bytes[:3] == b"ID3" or (mp3_bytes[0] == 0xFF and (mp3_bytes[1] & 0xE0) == 0xE0))

        flac_out = self.output_dir / "exported.flac"
        flac_path, _ = adapter.transcode_audio_with_ffmpeg(
            input_wav=src_wav,
            output_path=flac_out,
            output_format="flac",
            target_sample_rate=48000,
        )
        self.assertTrue(flac_path.is_file())
        self.assertEqual(flac_path.read_bytes()[:4], b"fLaC")

    def test_progress_callbacks_and_cancellation_in_pipeline(self) -> None:
        _create_dummy_piper_model_files(
            self.models_dir,
            "en_US-lessac-medium",
            {
                "audio": {"sample_rate": 22050, "quality": "medium"},
                "language": {"code": "en_US", "family": "en", "name_english": "English"},
                "dataset": "lessac",
            },
        )
        adapter = PiperAdapter(models_dir=self.models_dir, output_dir=self.output_dir)
        voice_id = adapter.list_voices()[0]["id"]
        fake_runtime = {
            "available": True,
            "backend": "python_api",
            "python_package_installed": True,
            "piper_version": "1.3.0",
            "cli_binary_path": None,
            "ffmpeg_available": bool(shutil.which("ffmpeg")),
            "ffmpeg_path": shutil.which("ffmpeg"),
            "onnx_cuda_available": False,
            "models_dir": str(self.models_dir),
            "supported_export_formats": ["wav", "mp3", "flac"] if shutil.which("ffmpeg") else ["wav"],
        }

        progress_events: list[tuple[int, str]] = []
        sample_pcm = b"\x05\x00" * 4410  # 0.2s @ 22050Hz

        with (
            mock.patch.object(adapter, "detect_runtime", return_value=fake_runtime),
            mock.patch.object(adapter, "load_voice", side_effect=lambda vid: adapter.get_voice(vid)),
            mock.patch.object(adapter, "_synthesize_chunk_python_api", return_value=(sample_pcm, 22050)),
        ):
            adapter._loaded_voices[voice_id] = object()
            res = adapter.synthesize(
                PiperSynthesisOptions(
                    text="Sentence one. Sentence two.",
                    voice_id=voice_id,
                    language="en",
                    output_format="wav",
                ),
                progress_cb=lambda pct, stage: progress_events.append((pct, stage)),
            )
            self.assertEqual(res.output_format, "wav")
            self.assertTrue(res.output_path.is_file())
            self.assertEqual(progress_events[-1][0], 100)
            resolved = adapter.resolve_output_file(res.audio_id)
            self.assertIsNotNone(resolved)

            # Verify cancellation halts before synthesis completes
            cancel_ev = threading.Event()
            cancel_ev.set()
            with self.assertRaises(PiperError) as cancel_ctx:
                adapter.synthesize(
                    PiperSynthesisOptions(text="Cancel me.", voice_id=voice_id, language="en"),
                    cancel_event=cancel_ev,
                )
            self.assertEqual(cancel_ctx.exception.status_code, 499)


if __name__ == "__main__":
    unittest.main()
