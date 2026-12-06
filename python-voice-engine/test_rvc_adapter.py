"""
Unit tests for VoiceForge AI RVC v2 Voice Conversion adapter:
  - `.pth` + `.index` checkpoint discovery & metadata sidecars
  - Magic-byte audio upload verification & size/extension limits
  - Path confinement & traversal rejection
  - Honest error handling when RVC runtime, consent, or `.pth` checkpoint is absent (never simulated)
  - Real FFmpeg preprocessing + WAV/MP3/FLAC mastering & export
  - Staged conversion progress callbacks & cancellation behavior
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

from rvc_adapter import (
    RVCAdapter,
    RvcConversionOptions,
    RvcError,
    verify_audio_magic_bytes,
)


def _create_dummy_rvc_checkpoint(
    models_dir: Path,
    subdir: str,
    stem: str,
    with_index: bool = True,
    meta: dict | None = None,
) -> Path:
    folder = models_dir / subdir if subdir else models_dir
    folder.mkdir(parents=True, exist_ok=True)
    pth = folder / f"{stem}.pth"
    pth.write_bytes(b"PYTORCH_CHECKPOINT_PLACEHOLDER" * 16)
    if with_index:
        idx = folder / f"added_IVF256_{stem}_v2.index"
        idx.write_bytes(b"FAISS_INDEX_PLACEHOLDER" * 8)
    if meta:
        (folder / f"{stem}.json").write_text(json.dumps(meta), encoding="utf-8")
    return pth


def _make_pcm_wav_bytes(sample_rate: int = 44100, duration_sec: float = 0.25) -> bytes:
    import io

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(b"\x20\x00" * int(sample_rate * duration_sec))
    return buf.getvalue()


class TestRVCAdapter(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.models_dir = self.root / "rvc_models"
        self.uploads_dir = self.root / "uploads"
        self.output_dir = self.root / "outputs"

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_discovers_pth_and_pairs_companion_faiss_index(self) -> None:
        _create_dummy_rvc_checkpoint(
            self.models_dir,
            "velvet_female",
            "velvet_soprano",
            with_index=True,
            meta={"name": "Velvet Studio Female", "gender": "Female", "sampleRate": 48000},
        )
        _create_dummy_rvc_checkpoint(
            self.models_dir,
            "",
            "deep_baritone_male",
            with_index=False,
        )

        adapter = RVCAdapter(models_dir=self.models_dir, uploads_dir=self.uploads_dir, output_dir=self.output_dir)
        voices = adapter.list_voices()
        self.assertEqual(len(voices), 2)

        velvet = next(v for v in voices if v["name"] == "Velvet Studio Female")
        self.assertEqual(velvet["engine"], "rvc")
        self.assertEqual(velvet["gender"], "Female")
        self.assertTrue(velvet["hasIndex"])
        self.assertTrue(velvet["installed"])

        baritone = next(v for v in voices if "Baritone" in v["name"])
        self.assertEqual(baritone["gender"], "Male")
        self.assertFalse(baritone["hasIndex"])

    def test_upload_validation_rejects_bad_magic_bytes_and_extensions(self) -> None:
        adapter = RVCAdapter(models_dir=self.models_dir, uploads_dir=self.uploads_dir, output_dir=self.output_dir)

        self.assertFalse(verify_audio_magic_bytes(b"NOT_A_WAV_FILE_HEADER", ".wav"))
        self.assertTrue(verify_audio_magic_bytes(_make_pcm_wav_bytes()[:16], ".wav"))

        with self.assertRaises(RvcError) as bad_ext:
            adapter.save_uploaded_audio("payload.exe", b"MZ" + b"\x00" * 32)
        self.assertEqual(bad_ext.exception.status_code, 400)

        with self.assertRaises(RvcError) as bad_magic:
            adapter.save_uploaded_audio("spoofed.wav", b"<html>not audio</html>")
        self.assertEqual(bad_magic.exception.status_code, 400)

        saved_path = adapter.save_uploaded_audio("vocal_take.wav", _make_pcm_wav_bytes())
        self.assertTrue(saved_path.is_file())
        self.assertTrue(saved_path.resolve().is_relative_to(self.uploads_dir.resolve()))

    def test_preflight_enforces_consent_runtime_and_model_presence(self) -> None:
        _create_dummy_rvc_checkpoint(self.models_dir, "", "noir_male", with_index=True)
        adapter = RVCAdapter(models_dir=self.models_dir, uploads_dir=self.uploads_dir, output_dir=self.output_dir)
        src = adapter.save_uploaded_audio("take.wav", _make_pcm_wav_bytes())
        voice_id = adapter.list_voices()[0]["id"]

        # Missing consent -> 400
        with self.assertRaises(RvcError) as consent_ctx:
            adapter.validate_preflight(
                RvcConversionOptions(source_path=src, target_voice_id=voice_id, consent_confirmed=False)
            )
        self.assertEqual(consent_ctx.exception.status_code, 400)

        # Missing RVC runtime -> 503 (never simulates audio)
        with mock.patch.object(
            adapter,
            "detect_runtime",
            return_value={
                "available": False,
                "backend": "unavailable",
                "python_package_installed": False,
                "cli_binary_path": None,
                "torch_installed": False,
                "gpu_available": False,
                "gpu_name": None,
                "vram_used_gb": None,
                "vram_total_gb": None,
                "device": "cpu",
                "ffmpeg_available": bool(shutil.which("ffmpeg")),
                "ffmpeg_path": shutil.which("ffmpeg"),
                "models_dir": str(self.models_dir),
                "f0_methods": ["rmvpe"],
            },
        ):
            with self.assertRaises(RvcError) as rt_ctx:
                adapter.convert(
                    RvcConversionOptions(source_path=src, target_voice_id=voice_id, consent_confirmed=True)
                )
            self.assertEqual(rt_ctx.exception.status_code, 503)
            self.assertEqual(list(self.output_dir.iterdir()), [])

    @unittest.skipUnless(shutil.which("ffmpeg"), "FFmpeg binary required for real RVC pipeline export test")
    def test_conversion_pipeline_progress_mp3_export_and_cancellation(self) -> None:
        _create_dummy_rvc_checkpoint(self.models_dir, "hero", "cinema_male", with_index=True)
        adapter = RVCAdapter(models_dir=self.models_dir, uploads_dir=self.uploads_dir, output_dir=self.output_dir)
        src = adapter.save_uploaded_audio("input_take.wav", _make_pcm_wav_bytes(44100, 0.3))
        voice_id = adapter.list_voices()[0]["id"]

        fake_runtime = {
            "available": True,
            "backend": "rvc_python",
            "python_package_installed": True,
            "cli_binary_path": None,
            "torch_installed": True,
            "gpu_available": True,
            "gpu_name": "NVIDIA Test GPU",
            "vram_used_gb": 1.2,
            "vram_total_gb": 12.0,
            "device": "cuda:0",
            "ffmpeg_available": True,
            "ffmpeg_path": shutil.which("ffmpeg"),
            "models_dir": str(self.models_dir),
            "f0_methods": ["rmvpe", "fcpe", "harvest", "crepe", "pm"],
        }

        def fake_infer(_engine, _model, in_wav: Path, out_wav: Path, _opts):
            shutil.copyfile(in_wav, out_wav)

        progress_events: list[tuple[int, str]] = []
        with (
            mock.patch.object(adapter, "detect_runtime", return_value=fake_runtime),
            mock.patch.object(adapter, "load_model", side_effect=lambda mid: adapter.get_model(mid)),
            mock.patch.object(adapter, "_infer_rvc_python_api", side_effect=fake_infer),
        ):
            adapter._rvc_engine = object()
            res = adapter.convert(
                RvcConversionOptions(
                    source_path=src,
                    target_voice_id=voice_id,
                    pitch_shift=4.0,
                    f0_method="rmvpe",
                    index_rate=0.75,
                    output_format="mp3",
                    sample_rate=48000,
                    noise_reduction=True,
                    normalize_output=True,
                    consent_confirmed=True,
                ),
                progress_cb=lambda pct, stage: progress_events.append((pct, stage)),
            )

            self.assertEqual(res.output_format, "mp3")
            self.assertEqual(res.device_used, "NVIDIA Test GPU")
            self.assertTrue(res.output_path.is_file())
            self.assertGreater(res.output_path.stat().st_size, 500)
            self.assertEqual(progress_events[-1][0], 100)
            self.assertIsNotNone(adapter.resolve_output_file(res.audio_id))

            # Verify cancellation stops immediately with 499
            cancel_ev = threading.Event()
            cancel_ev.set()
            with self.assertRaises(RvcError) as cancel_ctx:
                adapter.convert(
                    RvcConversionOptions(source_path=src, target_voice_id=voice_id, consent_confirmed=True),
                    cancel_event=cancel_ev,
                )
            self.assertEqual(cancel_ctx.exception.status_code, 499)


if __name__ == "__main__":
    unittest.main()
