"""
Unit tests for VoiceForge AI Python FastAPI DSP filter construction and safety clamping.
"""

from __future__ import annotations

import ast
import pathlib
import unittest


def _load_dsp_helpers():
    """Extract pure _clamp_float and _build_ffmpeg_dsp_filters without requiring FastAPI installed."""
    src_path = pathlib.Path(__file__).resolve().parent / "main.py"
    source = src_path.read_text(encoding="utf-8")
    tree = ast.parse(source)
    selected = []
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name in {"_clamp_float", "_build_ffmpeg_dsp_filters"}:
            selected.append(ast.get_source_segment(source, node))
    namespace = {"Any": object, "Dict": dict, "List": list}
    exec("\n\n".join(selected), namespace)
    return namespace["_clamp_float"], namespace["_build_ffmpeg_dsp_filters"]


class AudioDspFilterTests(unittest.TestCase):
    def setUp(self) -> None:
        self.clamp_float, self.build_filters = _load_dsp_helpers()

    def test_clamps_out_of_range_and_malformed_numbers(self) -> None:
        self.assertEqual(self.clamp_float(999, -12.0, 12.0, 0.0), 12.0)
        self.assertEqual(self.clamp_float(-999, -12.0, 12.0, 0.0), -12.0)
        self.assertEqual(self.clamp_float("not-a-number", -12.0, 12.0, 1.5), 1.5)
        self.assertEqual(self.clamp_float(float("nan"), -12.0, 12.0, 0.0), 0.0)

    def test_builds_safe_parameterized_filter_chain(self) -> None:
        filters = self.build_filters(
            {"bass": 4.5, "treble": -3.0},
            [
                {"id": "deesser", "enabled": True, "intensity": 60},
                {"id": "compression", "enabled": True, "intensity": 50},
                {"id": "telephone", "enabled": True, "intensity": 80},
                {"id": "limiter", "enabled": True, "intensity": 75},
                {"id": "echo", "enabled": False, "intensity": 90},
            ],
        )
        joined = ",".join(filters)
        self.assertIn("bass=g=4.50:f=180", joined)
        self.assertIn("treble=g=-3.00:f=7800", joined)
        self.assertIn("equalizer=f=6800", joined)
        self.assertIn("highpass=f=320,lowpass=f=3200", joined)
        self.assertIn("acompressor=", joined)
        self.assertIn("alimiter=limit=0.92", joined)
        self.assertNotIn("aecho=", joined)

    def test_ignores_untrusted_effect_ids(self) -> None:
        filters = self.build_filters(
            {"bass": "1;rm -rf /"},
            [{"id": "malicious;system(1)", "enabled": True, "intensity": "100;ls"}],
        )
        self.assertEqual(filters, [])

    def test_canonical_model_ids_present_in_main(self) -> None:
        src = (pathlib.Path(__file__).resolve().parent / "main.py").read_text(encoding="utf-8")
        self.assertIn('"id": "rvc-v2-rmvpe-core"', src)
        self.assertIn('"id": "dsp-mastering-ffmpeg-pedalboard"', src)


if __name__ == "__main__":
    unittest.main()
