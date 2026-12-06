"""
VoiceForge AI — Real RVC v2 Voice Conversion Adapter
Handles `.pth` + `.index` model discovery, real PyTorch CUDA/MPS/CPU GPU status reporting,
magic-byte validated source audio ingestion, real RVC v2 neural inference (via `rvc-python`
library or `rvc` CLI executable), staged progress & cancellation, and FFmpeg WAV/MP3/FLAC export.

NEVER simulates voice conversion or produces fake audio when RVC or a `.pth` checkpoint is absent.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import threading
import time
import uuid
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from piper_adapter import (
    ALLOWED_EXPORT_FORMATS,
    AUDIO_MEDIA_TYPES,
    OUTPUT_TTL_SECONDS,
    PiperError,
    ensure_within_dir,
    validate_safe_id,
)

MAX_UPLOAD_BYTES = 50 * 1024 * 1024  # 50 MB
ALLOWED_UPLOAD_EXTS = {".wav", ".mp3", ".flac", ".m4a"}
ALLOWED_F0_METHODS = {"rmvpe", "harvest", "crepe", "pm", "fcpe"}


class RvcError(PiperError):
    """Structured error raised by the RVC adapter with an accurate HTTP status code."""


def verify_audio_magic_bytes(header: bytes, ext: str) -> bool:
    """Rejects renamed non-audio files before storing or processing."""
    if len(header) < 12:
        return False
    ext_l = ext.lower()
    if ext_l == ".wav":
        return header[0:4] == b"RIFF" and header[8:12] == b"WAVE"
    if ext_l == ".flac":
        return header[0:4] == b"fLaC"
    if ext_l == ".mp3":
        is_id3 = header[0:3] == b"ID3"
        is_sync = header[0] == 0xFF and (header[1] & 0xE0) == 0xE0
        return is_id3 or is_sync
    if ext_l == ".m4a":
        return b"ftyp" in header[4:12]
    return False


def _probe_wav_duration(wav_path: Path) -> Tuple[float, int]:
    try:
        with wave.open(str(wav_path), "rb") as wf:
            frames = wf.getnframes()
            sr = wf.getframerate() or 48000
            return round(frames / float(sr), 2), int(sr)
    except Exception:
        return 0.0, 48000


def _infer_rvc_gender(stem: str) -> str:
    tokens = set(re.split(r"[^a-z0-9]+", stem.lower()))
    if tokens & {"female", "woman", "girl", "soprano", "alto", "velvet", "aria", "nova", "sophia", "meera"}:
        return "Female"
    if tokens & {"male", "man", "baritone", "bass", "tenor", "deep", "titan", "noir", "arjun", "marcus"}:
        return "Male"
    if tokens & {"character", "anime", "villain", "robot", "narrator", "monster", "hero"}:
        return "Character"
    return "Neutral"


def _normalize_rvc_model_id(pth_path: Path, models_dir: Path) -> str:
    rel = pth_path.relative_to(models_dir).with_suffix("")
    raw = "rvc-" + re.sub(r"[^a-zA-Z0-9_-]+", "-", str(rel).replace(os.sep, "-")).strip("-").lower()
    return raw[:120]


def _find_matching_index(pth_path: Path) -> Optional[Path]:
    """Looks for a companion FAISS `.index` file matching `<stem>.index` or inside the same model directory."""
    direct = pth_path.with_suffix(".index")
    if direct.is_file():
        return direct
    parent = pth_path.parent
    candidates = sorted(parent.glob("*.index"))
    if not candidates:
        return None
    stem_lower = pth_path.stem.lower()
    for c in candidates:
        if stem_lower in c.stem.lower():
            return c
    # If the model sits inside its own subdirectory (standard RVC layout: models/rvc/<voice>/voice.pth + added_IVF*.index)
    if len(list(parent.glob("*.pth"))) == 1:
        return candidates[0]
    return None


@dataclass
class DiscoveredRvcModel:
    id: str
    name: str
    pth_path: Path
    index_path: Optional[Path]
    gender: str
    language: str
    language_name: str
    style: str
    sample_rate: int
    file_size_mb: float

    def to_voice_model_info(self, loaded: bool) -> Dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "engine": "rvc",
            "gender": self.gender,
            "ageGroup": "Adult",
            "language": self.language,
            "languageName": self.language_name,
            "accent": "Neural Timbre",
            "style": f"{self.style}{' · FAISS Index' if self.index_path else ''}",
            "sampleRate": self.sample_rate,
            "installed": True,
            "loaded": loaded,
            "hasIndex": self.index_path is not None,
            "fileSizeMb": self.file_size_mb,
        }


@dataclass
class RvcConversionOptions:
    source_path: Path
    target_voice_id: str
    pitch_shift: float = 0.0
    f0_method: str = "rmvpe"
    index_rate: float = 0.75
    filter_radius: int = 3
    rms_mix_rate: float = 0.25
    protect: float = 0.33
    output_format: str = "wav"
    sample_rate: int = 48000
    resample_48k: bool = True
    noise_reduction: bool = False
    normalize_output: bool = True
    target_lufs: float = -16.0
    consent_confirmed: bool = False


@dataclass
class RvcConversionResult:
    audio_id: str
    output_path: Path
    output_format: str
    media_type: str
    sample_rate: int
    duration_sec: float
    voice_id: str
    voice_name: str
    device_used: str


class RVCAdapter:
    """
    Manages real RVC v2 checkpoint discovery (`.pth` + `.index`), GPU/CUDA runtime probing,
    model caching, multi-stage Audio-to-Audio conversion with progress & cancellation,
    and real FFmpeg WAV/MP3/FLAC export.
    """

    def __init__(
        self,
        models_dir: Optional[str | Path] = None,
        uploads_dir: Optional[str | Path] = None,
        output_dir: Optional[str | Path] = None,
    ):
        default_root = Path(__file__).resolve().parent
        self.models_dir = Path(models_dir or os.getenv("RVC_MODELS_DIR", default_root / "models" / "rvc")).resolve()
        self.uploads_dir = Path(uploads_dir or os.getenv("RVC_UPLOADS_DIR", default_root / "tmp_uploads")).resolve()
        self.output_dir = Path(output_dir or os.getenv("PIPER_OUTPUT_DIR", default_root / "generated_audio")).resolve()

        self.models_dir.mkdir(parents=True, exist_ok=True)
        self.uploads_dir.mkdir(parents=True, exist_ok=True)
        self.output_dir.mkdir(parents=True, exist_ok=True)

        self._lock = threading.RLock()
        self._models: Dict[str, DiscoveredRvcModel] = {}
        self._loaded_model_id: Optional[str] = None
        self._rvc_engine: Any = None
        self._output_registry: Dict[str, Tuple[Path, str, float]] = {}
        self._upload_registry: Dict[str, Tuple[Path, float]] = {}

        self.discover_models()

    def detect_runtime(self) -> Dict[str, Any]:
        python_rvc_available = False
        rvc_backend = "unavailable"

        try:
            from rvc_python.infer import RVCInference  # type: ignore  # noqa: F401

            python_rvc_available = True
            rvc_backend = "rvc_python"
        except Exception:
            python_rvc_available = False

        env_bin = os.getenv("RVC_CLI_BIN", "").strip()
        cli_path: Optional[str] = None
        if env_bin and Path(env_bin).is_file() and os.access(env_bin, os.X_OK):
            cli_path = env_bin
        else:
            cli_path = shutil.which("rvc-cli") or shutil.which("rvc")

        if not python_rvc_available and cli_path:
            rvc_backend = "cli_binary"

        gpu_available = False
        gpu_name: Optional[str] = None
        vram_used_gb: Optional[float] = None
        vram_total_gb: Optional[float] = None
        device = "cpu"
        torch_installed = False

        try:
            import torch  # type: ignore

            torch_installed = True
            if torch.cuda.is_available():
                gpu_available = True
                gpu_name = torch.cuda.get_device_name(0)
                device = "cuda:0"
                free_b, total_b = torch.cuda.mem_get_info(0)
                vram_total_gb = round(total_b / (1024**3), 2)
                vram_used_gb = round((total_b - free_b) / (1024**3), 2)
            elif hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
                gpu_available = True
                gpu_name = "Apple Silicon MPS"
                device = "mps"
        except Exception:
            pass

        ffmpeg_path = shutil.which("ffmpeg")
        available = python_rvc_available or bool(cli_path)

        return {
            "available": available,
            "backend": rvc_backend,
            "python_package_installed": python_rvc_available,
            "cli_binary_path": cli_path,
            "torch_installed": torch_installed,
            "gpu_available": gpu_available,
            "gpu_name": gpu_name,
            "vram_used_gb": vram_used_gb,
            "vram_total_gb": vram_total_gb,
            "device": device,
            "ffmpeg_available": bool(ffmpeg_path),
            "ffmpeg_path": ffmpeg_path,
            "models_dir": str(self.models_dir),
            "f0_methods": ["rmvpe", "fcpe", "harvest", "crepe", "pm"],
        }

    def discover_models(self) -> List[DiscoveredRvcModel]:
        """Recursively scans RVC_MODELS_DIR for `.pth` checkpoints and pairs optional `.index` files."""
        discovered: Dict[str, DiscoveredRvcModel] = {}

        if self.models_dir.exists():
            for pth_path in sorted(self.models_dir.rglob("*.pth")):
                if not pth_path.is_file():
                    continue
                try:
                    ensure_within_dir(self.models_dir, pth_path)
                except PiperError:
                    continue

                index_path = _find_matching_index(pth_path)
                if index_path:
                    try:
                        ensure_within_dir(self.models_dir, index_path)
                    except PiperError:
                        index_path = None

                # Optional metadata sidecar `<stem>.json`
                meta: Dict[str, Any] = {}
                sidecar = pth_path.with_suffix(".json")
                if sidecar.is_file():
                    try:
                        ensure_within_dir(self.models_dir, sidecar)
                        loaded_meta = json.loads(sidecar.read_text(encoding="utf-8"))
                        if isinstance(loaded_meta, dict):
                            meta = loaded_meta
                    except Exception:
                        meta = {}

                stem = pth_path.stem
                pretty = " ".join(w.capitalize() for w in re.split(r"[_\-\s]+", stem) if w) or stem
                model_id = _normalize_rvc_model_id(pth_path, self.models_dir)
                size_mb = round(pth_path.stat().st_size / (1024 * 1024), 2)

                discovered[model_id] = DiscoveredRvcModel(
                    id=model_id,
                    name=str(meta.get("name") or f"{pretty} (RVC v2)"),
                    pth_path=pth_path,
                    index_path=index_path,
                    gender=str(meta.get("gender") or _infer_rvc_gender(stem)),
                    language=str(meta.get("language") or "multilingual"),
                    language_name=str(meta.get("languageName") or "Multilingual"),
                    style=str(meta.get("style") or "RVC v2 Timbre Model"),
                    sample_rate=int(meta.get("sampleRate") or 48000),
                    file_size_mb=size_mb,
                )

        with self._lock:
            self._models = discovered
            if self._loaded_model_id and self._loaded_model_id not in discovered:
                self._loaded_model_id = None
                self._rvc_engine = None
            return list(self._models.values())

    def list_voices(self) -> List[Dict[str, Any]]:
        with self._lock:
            return [m.to_voice_model_info(loaded=(m.id == self._loaded_model_id)) for m in self._models.values()]

    def get_model(self, model_id: str) -> Optional[DiscoveredRvcModel]:
        validate_safe_id(model_id, "targetVoiceId")
        with self._lock:
            if model_id in self._models:
                return self._models[model_id]
            lowered = model_id.lower()
            for m in self._models.values():
                if m.id.lower() == lowered or m.pth_path.stem.lower() == lowered:
                    return m
            return None

    def load_model(self, model_id: str) -> DiscoveredRvcModel:
        model = self.get_model(model_id)
        if not model:
            raise RvcError(
                404,
                f"RVC voice checkpoint '{model_id}' is not installed in {self.models_dir}. "
                "Place its .pth file (and optional .index file) in that directory and rescan.",
            )
        runtime = self.detect_runtime()
        if not runtime["available"]:
            raise RvcError(
                503,
                "RVC v2 runtime is not installed on this Python host. Install 'rvc-python' "
                "(pip install rvc-python) or configure RVC_CLI_BIN on PATH.",
            )

        with self._lock:
            if self._loaded_model_id == model.id and self._rvc_engine is not None:
                return model

            if runtime["python_package_installed"]:
                from rvc_python.infer import RVCInference  # type: ignore

                engine = RVCInference(device=runtime["device"])
                engine.load_model(str(model.pth_path))
                self._rvc_engine = engine
            else:
                self._rvc_engine = {"mode": "cli", "cli_path": runtime["cli_binary_path"]}

            self._loaded_model_id = model.id
            return model

    def unload_model(self, model_id: Optional[str] = None) -> bool:
        with self._lock:
            if model_id and self._loaded_model_id != model_id and model_id != "rvc-v2-rmvpe":
                return False
            was_loaded = self._loaded_model_id is not None
            self._loaded_model_id = None
            self._rvc_engine = None
            try:
                import torch  # type: ignore

                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
            except Exception:
                pass
            return was_loaded

    def save_uploaded_audio(self, filename: str, raw_bytes: bytes) -> Path:
        """Validates audio size, extension, and magic bytes before saving inside UPLOADS_DIR."""
        self.cleanup_expired_files()
        if not raw_bytes:
            raise RvcError(400, "Uploaded source audio file is empty.")
        if len(raw_bytes) > MAX_UPLOAD_BYTES:
            raise RvcError(400, "Uploaded source audio exceeds the 50 MB size limit.")

        ext = Path(filename or "source.wav").suffix.lower()
        if ext not in ALLOWED_UPLOAD_EXTS:
            raise RvcError(400, "Unsupported source audio format. Allowed: WAV, MP3, FLAC, M4A.")

        if not verify_audio_magic_bytes(raw_bytes[:16], ext):
            raise RvcError(400, f"Source file signature does not match a valid {ext.upper()} audio header.")

        upload_id = f"src_{uuid.uuid4().hex[:16]}"
        target = ensure_within_dir(self.uploads_dir, self.uploads_dir / f"{upload_id}{ext}")
        target.write_bytes(raw_bytes)

        with self._lock:
            self._upload_registry[upload_id] = (target, time.time())
        return target

    def preprocess_source_with_ffmpeg(
        self,
        source_path: Path,
        prepared_wav_path: Path,
        sample_rate: int = 48000,
        noise_reduction: bool = False,
    ) -> Path:
        ffmpeg_path = shutil.which("ffmpeg")
        if not ffmpeg_path:
            if source_path.suffix.lower() == ".wav" and not noise_reduction:
                shutil.copyfile(source_path, prepared_wav_path)
                return prepared_wav_path
            raise RvcError(
                422,
                "FFmpeg is required on the Python host to decode non-WAV audio or run pre-inference noise reduction.",
            )

        ensure_within_dir(self.uploads_dir, source_path)
        ensure_within_dir(self.uploads_dir, prepared_wav_path)

        sr = 48000 if sample_rate >= 48000 else 44100
        cmd: List[str] = [ffmpeg_path, "-y", "-hide_banner", "-loglevel", "error", "-i", str(source_path)]
        filters: List[str] = []
        if noise_reduction:
            filters.append("highpass=f=65")
            filters.append("afftdn=nf=-25")
        if filters:
            cmd.extend(["-af", ",".join(filters)])
        cmd.extend(["-ar", str(sr), "-ac", "1", "-c:a", "pcm_s16le", str(prepared_wav_path)])

        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=90, shell=False)
        if proc.returncode != 0 or not prepared_wav_path.is_file():
            err = (proc.stderr or "").strip() or f"FFmpeg exited with code {proc.returncode}"
            raise RvcError(502, f"Source audio preprocessing failed: {err}")
        return prepared_wav_path

    def postprocess_output_with_ffmpeg(
        self,
        converted_wav: Path,
        final_output: Path,
        output_format: str,
        sample_rate: int = 48000,
        normalize_output: bool = True,
        target_lufs: float = -16.0,
    ) -> Tuple[Path, int]:
        fmt = output_format.lower().strip()
        if fmt not in ALLOWED_EXPORT_FORMATS:
            raise RvcError(400, f"Unsupported export format '{output_format}'. Allowed: WAV, MP3, FLAC.")

        ffmpeg_path = shutil.which("ffmpeg")
        if not ffmpeg_path:
            if fmt != "wav":
                raise RvcError(
                    422,
                    f"FFmpeg is required on the Python host to export {fmt.upper()} audio. Install FFmpeg or choose WAV.",
                )
            shutil.copyfile(converted_wav, final_output)
            _, native_sr = _probe_wav_duration(final_output)
            return final_output, native_sr

        ensure_within_dir(self.output_dir, converted_wav)
        ensure_within_dir(self.output_dir, final_output)

        sr = 48000 if int(sample_rate) >= 48000 else 44100
        lufs = max(-24.0, min(-10.0, float(target_lufs)))

        cmd: List[str] = [ffmpeg_path, "-y", "-hide_banner", "-loglevel", "error", "-i", str(converted_wav)]
        if normalize_output:
            cmd.extend(["-af", f"loudnorm=I={lufs:.1f}:TP=-1.0:LRA=11"])
        cmd.extend(["-ar", str(sr)])

        if fmt == "mp3":
            cmd.extend(["-c:a", "libmp3lame", "-b:a", "320k", str(final_output)])
        elif fmt == "flac":
            cmd.extend(["-c:a", "flac", "-compression_level", "5", str(final_output)])
        else:
            cmd.extend(["-c:a", "pcm_s16le", str(final_output)])

        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120, shell=False)
        if proc.returncode != 0 or not final_output.is_file():
            err = (proc.stderr or "").strip() or f"FFmpeg exited with code {proc.returncode}"
            raise RvcError(502, f"Output encoding ({fmt.upper()}) failed: {err}")
        return final_output, sr

    def _infer_rvc_python_api(
        self,
        engine: Any,
        model: DiscoveredRvcModel,
        input_wav: Path,
        output_wav: Path,
        options: RvcConversionOptions,
    ) -> None:
        pitch_int = int(round(max(-12.0, min(12.0, float(options.pitch_shift)))))
        f0 = options.f0_method if options.f0_method in ALLOWED_F0_METHODS else "rmvpe"
        index_rate = max(0.0, min(1.0, float(options.index_rate))) if model.index_path else 0.0
        filter_radius = max(0, min(7, int(options.filter_radius)))
        rms_mix_rate = max(0.0, min(1.0, float(options.rms_mix_rate)))
        protect = max(0.0, min(0.5, float(options.protect)))

        if hasattr(engine, "set_params"):
            engine.set_params(
                f0method=f0,
                f0up_key=pitch_int,
                index_rate=index_rate,
                filter_radius=filter_radius,
                rms_mix_rate=rms_mix_rate,
                protect=protect,
            )

        if hasattr(engine, "infer_file"):
            engine.infer_file(str(input_wav), str(output_wav))
        elif callable(engine):
            engine(str(input_wav), str(output_wav))
        else:
            raise RvcError(502, "Loaded RVC engine object does not expose infer_file().")

    def _infer_rvc_cli(
        self,
        cli_path: str,
        model: DiscoveredRvcModel,
        input_wav: Path,
        output_wav: Path,
        options: RvcConversionOptions,
        cancel_event: Optional[threading.Event],
    ) -> None:
        pitch_int = int(round(max(-12.0, min(12.0, float(options.pitch_shift)))))
        f0 = options.f0_method if options.f0_method in ALLOWED_F0_METHODS else "rmvpe"
        index_rate = max(0.0, min(1.0, float(options.index_rate))) if model.index_path else 0.0
        filter_radius = max(0, min(7, int(options.filter_radius)))
        rms_mix_rate = max(0.0, min(1.0, float(options.rms_mix_rate)))
        protect = max(0.0, min(0.5, float(options.protect)))

        cmd = [
            cli_path,
            "--model_path",
            str(model.pth_path),
            "--input_path",
            str(input_wav),
            "--output_path",
            str(output_wav),
            "--f0_method",
            f0,
            "--pitch",
            str(pitch_int),
            "--index_rate",
            f"{index_rate:.3f}",
            "--filter_radius",
            str(filter_radius),
            "--rms_mix_rate",
            f"{rms_mix_rate:.3f}",
            "--protect",
            f"{protect:.3f}",
        ]
        if model.index_path:
            cmd.extend(["--index_path", str(model.index_path)])

        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, shell=False)
        try:
            while proc.poll() is None:
                if cancel_event is not None and cancel_event.is_set():
                    proc.terminate()
                    proc.wait(timeout=3)
                    raise RvcError(499, "RVC conversion cancelled by user.")
                time.sleep(0.15)
            stderr_txt = proc.stderr.read().decode("utf-8", errors="replace") if proc.stderr else ""
            if proc.returncode != 0 or not output_wav.is_file():
                raise RvcError(502, f"RVC CLI failed (code {proc.returncode}): {stderr_txt.strip() or 'inference error'}")
        finally:
            if proc.poll() is None:
                proc.kill()

    def validate_preflight(self, options: RvcConversionOptions) -> Tuple[DiscoveredRvcModel, Dict[str, Any]]:
        if not options.consent_confirmed:
            raise RvcError(400, "Explicit voice rights & speaker consent confirmation is required before conversion.")

        fmt = (options.output_format or "wav").lower().strip()
        if fmt not in ALLOWED_EXPORT_FORMATS:
            raise RvcError(400, f"Unsupported output format '{fmt}'. Choose WAV, MP3, or FLAC.")

        if options.f0_method not in ALLOWED_F0_METHODS:
            raise RvcError(400, f"Unsupported F0 pitch extractor '{options.f0_method}'.")

        runtime = self.detect_runtime()
        if not runtime["available"]:
            raise RvcError(
                503,
                "RVC v2 runtime is not installed on this Python host. Install 'rvc-python' "
                "(pip install rvc-python) or place 'rvc-cli' on PATH to run real neural voice conversion.",
            )

        if fmt in {"mp3", "flac"} and not runtime["ffmpeg_available"]:
            raise RvcError(
                422,
                f"FFmpeg is required on the Python host to export {fmt.upper()} audio. Install FFmpeg or switch to WAV.",
            )

        model = self.get_model(options.target_voice_id)
        if not model:
            self.discover_models()
            model = self.get_model(options.target_voice_id)
        if not model:
            raise RvcError(
                404,
                f"RVC voice checkpoint '{options.target_voice_id}' is not installed in {self.models_dir}. "
                "Add its .pth (and optional .index) files there and click Rescan RVC Models.",
            )

        return model, runtime

    def convert(
        self,
        options: RvcConversionOptions,
        progress_cb: Optional[Callable[[int, str], None]] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> RvcConversionResult:
        """Executes real multi-stage RVC v2 voice conversion with live progress & cancellation."""
        self.cleanup_expired_files()
        model, runtime = self.validate_preflight(options)
        ensure_within_dir(self.uploads_dir, options.source_path)

        if cancel_event and cancel_event.is_set():
            raise RvcError(499, "RVC conversion cancelled by user.")

        audio_id = f"rvc_{uuid.uuid4().hex[:16]}"
        prepared_wav = ensure_within_dir(self.uploads_dir, self.uploads_dir / f"{audio_id}_prep.wav")
        raw_out_wav = ensure_within_dir(self.output_dir, self.output_dir / f"{audio_id}_raw.wav")
        fmt = options.output_format.lower().strip()
        final_out = ensure_within_dir(self.output_dir, self.output_dir / f"{audio_id}.{fmt}")

        try:
            if progress_cb:
                progress_cb(12, "Preprocessing source audio (sample-rate & cleanup)")
            self.preprocess_source_with_ffmpeg(
                source_path=options.source_path,
                prepared_wav_path=prepared_wav,
                sample_rate=48000 if options.resample_48k else options.sample_rate,
                noise_reduction=options.noise_reduction,
            )

            if cancel_event and cancel_event.is_set():
                raise RvcError(499, "RVC conversion cancelled by user.")

            device_label = runtime["gpu_name"] or runtime["device"].upper()
            if progress_cb:
                progress_cb(30, f"Loading RVC v2 checkpoint ({model.name}) on {device_label}")
            self.load_model(model.id)

            if cancel_event and cancel_event.is_set():
                raise RvcError(499, "RVC conversion cancelled by user.")

            if progress_cb:
                pitch_tag = f"{options.pitch_shift:+.0f} st" if options.pitch_shift else "0 st"
                progress_cb(
                    52,
                    f"Converting voice via RVC v2 ({options.f0_method.upper()} F0 · {pitch_tag}) on {device_label}",
                )

            with self._lock:
                engine = self._rvc_engine

            if runtime["python_package_installed"] and not isinstance(engine, dict):
                self._infer_rvc_python_api(engine, model, prepared_wav, raw_out_wav, options)
            else:
                cli_path = runtime["cli_binary_path"]
                if not cli_path:
                    raise RvcError(503, "RVC CLI executable is unavailable.")
                self._infer_rvc_cli(cli_path, model, prepared_wav, raw_out_wav, options, cancel_event)

            if cancel_event and cancel_event.is_set():
                raise RvcError(499, "RVC conversion cancelled by user.")

            if not raw_out_wav.is_file() or raw_out_wav.stat().st_size == 0:
                raise RvcError(502, "RVC conversion produced empty output audio. Verify checkpoint integrity.")

            duration_sec, raw_sr = _probe_wav_duration(raw_out_wav)

            if progress_cb:
                progress_cb(86, f"Mastering & encoding {fmt.upper()} output")

            final_path, final_sr = self.postprocess_output_with_ffmpeg(
                converted_wav=raw_out_wav,
                final_output=final_out,
                output_format=fmt,
                sample_rate=options.sample_rate or raw_sr,
                normalize_output=options.normalize_output,
                target_lufs=options.target_lufs,
            )

            with self._lock:
                self._output_registry[audio_id] = (final_path, fmt, time.time())

            if progress_cb:
                progress_cb(100, f"Converted ({duration_sec}s · {final_sr / 1000:.1f} kHz {fmt.upper()} · {device_label})")

            return RvcConversionResult(
                audio_id=audio_id,
                output_path=final_path,
                output_format=fmt,
                media_type=AUDIO_MEDIA_TYPES[fmt],
                sample_rate=final_sr,
                duration_sec=duration_sec,
                voice_id=model.id,
                voice_name=model.name,
                device_used=device_label,
            )
        finally:
            for temp_file in (prepared_wav, raw_out_wav):
                try:
                    if temp_file.is_file() and temp_file != final_out:
                        temp_file.unlink(missing_ok=True)
                except OSError:
                    pass

    def resolve_output_file(self, audio_id: str) -> Optional[Tuple[Path, str, str]]:
        validate_safe_id(audio_id, "audioId")
        self.cleanup_expired_files()
        with self._lock:
            entry = self._output_registry.get(audio_id)
            if entry:
                path, fmt, _created = entry
                if path.is_file():
                    ensure_within_dir(self.output_dir, path)
                    return path, fmt, AUDIO_MEDIA_TYPES.get(fmt, "application/octet-stream")

        for fmt in ("wav", "mp3", "flac"):
            candidate = self.output_dir / f"{audio_id}.{fmt}"
            if candidate.is_file():
                resolved = ensure_within_dir(self.output_dir, candidate)
                return resolved, fmt, AUDIO_MEDIA_TYPES[fmt]
        return None

    def cleanup_expired_files(self) -> int:
        cutoff = time.time() - OUTPUT_TTL_SECONDS
        removed = 0
        with self._lock:
            for reg in (self._output_registry,):
                for aid in list(reg.keys()):
                    path, _fmt, created = reg[aid]
                    if created < cutoff:
                        reg.pop(aid, None)
                        try:
                            if path.is_file():
                                path.unlink()
                                removed += 1
                        except OSError:
                            pass
            for uid in list(self._upload_registry.keys()):
                path, created = self._upload_registry[uid]
                if created < cutoff:
                    self._upload_registry.pop(uid, None)
                    try:
                        if path.is_file():
                            path.unlink()
                            removed += 1
                    except OSError:
                        pass
        return removed
