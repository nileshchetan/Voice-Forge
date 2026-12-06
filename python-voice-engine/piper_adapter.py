"""
VoiceForge AI — Real Piper TTS Adapter
Handles ONNX model & language discovery, real Piper ONNX / CLI speech synthesis
with per-sentence progress & cancellation, and real FFmpeg WAV/MP3/FLAC export.

NEVER simulates audio or generates fake tones when Piper or a voice model is absent.
"""

from __future__ import annotations

import io
import json
import math
import os
import re
import shutil
import subprocess
import threading
import time
import uuid
import wave
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

SAFE_ID_RE = re.compile(r"^[a-zA-Z0-9._-]{1,128}$")
ALLOWED_EXPORT_FORMATS = {"wav", "mp3", "flac"}
AUDIO_MEDIA_TYPES = {
    "wav": "audio/wav",
    "mp3": "audio/mpeg",
    "flac": "audio/flac",
}
OUTPUT_TTL_SECONDS = 30 * 60  # 30 minutes

LANGUAGE_NAME_FALLBACKS: Dict[str, str] = {
    "en": "English",
    "hi": "Hindi",
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "it": "Italian",
    "pt": "Portuguese",
    "ja": "Japanese",
    "ko": "Korean",
    "zh": "Chinese",
    "nl": "Dutch",
    "ru": "Russian",
    "uk": "Ukrainian",
    "pl": "Polish",
    "tr": "Turkish",
    "ar": "Arabic",
    "vi": "Vietnamese",
    "sv": "Swedish",
    "da": "Danish",
    "no": "Norwegian",
    "fi": "Finnish",
    "cs": "Czech",
    "el": "Greek",
    "hu": "Hungarian",
    "ro": "Romanian",
}

FEMALE_VOICE_HINTS = {
    "amy",
    "alba",
    "jenny",
    "kathleen",
    "kristin",
    "lessac",
    "ljspeech",
    "siwis",
    "eva",
    "kerstin",
    "ramona",
    "paola",
    "daniela",
    "priyamvada",
    "meera",
    "huayan",
    "cori",
    "semaine",
}
MALE_VOICE_HINTS = {
    "ryan",
    "joe",
    "john",
    "danny",
    "bryce",
    "alan",
    "northern_english_male",
    "pratham",
    "rohan",
    "thorsten",
    "karlsson",
    "gilles",
    "tom",
    "carlfm",
    "davefx",
    "sharvard",
    "riccardo",
    "faber",
    "edresson",
}


class PiperError(Exception):
    """Structured error raised by the Piper adapter with an accurate HTTP status code."""

    def __init__(self, status_code: int, message: str):
        super().__init__(message)
        self.status_code = status_code
        self.message = message


def ensure_within_dir(base_dir: Path, target: Path) -> Path:
    """Strictly confine target path inside base_dir to prevent path traversal."""
    base_resolved = base_dir.resolve()
    target_resolved = target.resolve()
    if not target_resolved.is_relative_to(base_resolved):
        raise PiperError(400, "Path escapes configured storage directory.")
    return target_resolved


def validate_safe_id(identifier: str, label: str = "identifier") -> str:
    if not isinstance(identifier, str) or not SAFE_ID_RE.match(identifier):
        raise PiperError(400, f"Invalid {label}.")
    return identifier


def split_text_into_chunks(text: str, max_chars: int = 240) -> List[str]:
    """
    Splits narration text into natural sentence/paragraph chunks for real
    incremental Piper progress reporting and responsive cancellation.
    """
    cleaned = re.sub(r"\r\n?", "\n", text).strip()
    if not cleaned:
        return []

    paragraphs = [p.strip() for p in re.split(r"\n{2,}", cleaned) if p.strip()]
    chunks: List[str] = []

    sentence_split_re = re.compile(r"(?<=[.!?।。！？])\s+")

    for para in paragraphs:
        sentences = [s.strip() for s in sentence_split_re.split(para) if s.strip()]
        current = ""
        for sentence in sentences:
            if len(sentence) > max_chars:
                if current:
                    chunks.append(current)
                    current = ""
                # Split very long sentences by comma/clause or word boundary
                words = sentence.split()
                buf = ""
                for w in words:
                    candidate = f"{buf} {w}".strip() if buf else w
                    if len(candidate) > max_chars and buf:
                        chunks.append(buf)
                        buf = w
                    else:
                        buf = candidate
                if buf:
                    chunks.append(buf)
                continue

            candidate = f"{current} {sentence}".strip() if current else sentence
            if len(candidate) <= max_chars:
                current = candidate
            else:
                if current:
                    chunks.append(current)
                current = sentence
        if current:
            chunks.append(current)

    return chunks


@dataclass
class DiscoveredPiperVoice:
    id: str
    name: str
    onnx_path: Path
    config_path: Path
    language: str
    language_name: str
    locale: str
    accent: str
    gender: str
    quality: str
    sample_rate: int
    num_speakers: int
    speaker_id_map: Dict[str, int] = field(default_factory=dict)
    file_size_mb: float = 0.0

    def to_voice_model_info(self, loaded: bool) -> Dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "engine": "piper",
            "gender": self.gender,
            "ageGroup": "Adult",
            "language": self.language,
            "languageName": self.language_name,
            "accent": self.accent,
            "style": f"Piper ONNX · {self.quality.title()}",
            "sampleRate": self.sample_rate,
            "installed": True,
            "loaded": loaded,
            "locale": self.locale,
            "numSpeakers": self.num_speakers,
            "fileSizeMb": self.file_size_mb,
        }


@dataclass
class PiperSynthesisOptions:
    text: str
    voice_id: str
    language: Optional[str] = None
    speaking_speed: float = 1.0
    pitch: float = 0.0
    speaker_id: Optional[int] = None
    output_format: str = "wav"
    sample_rate: Optional[int] = None
    channels: str = "mono"
    bit_depth: int = 16
    noise_scale: Optional[float] = None
    noise_w: Optional[float] = None


@dataclass
class PiperSynthesisResult:
    audio_id: str
    output_path: Path
    output_format: str
    media_type: str
    sample_rate: int
    duration_sec: float
    voice_id: str
    voice_name: str
    language: str
    chunk_count: int


def _infer_gender(voice_stem: str) -> str:
    tokens = set(re.split(r"[^a-z0-9]+", voice_stem.lower()))
    if tokens & FEMALE_VOICE_HINTS:
        return "Female"
    if tokens & MALE_VOICE_HINTS:
        return "Male"
    return "Neutral"


def _parse_voice_filename(stem: str) -> Tuple[str, str, str, str]:
    """
    Parses standard Piper naming like `en_US-lessac-medium` or `hi_IN-pratham-medium`.
    Returns (lang_code, locale, speaker_label, quality).
    """
    parts = stem.split("-")
    locale = parts[0] if parts else "en_US"
    lang_code = locale.split("_")[0].lower() if locale else "en"
    quality = parts[-1].lower() if len(parts) >= 3 else "medium"
    speaker_raw = "-".join(parts[1:-1]) if len(parts) >= 3 else (parts[1] if len(parts) == 2 else stem)
    speaker_label = " ".join(w.capitalize() for w in re.split(r"[_\-]+", speaker_raw) if w) or stem
    return lang_code, locale, speaker_label, quality


def _find_config_path(onnx_path: Path) -> Optional[Path]:
    # Piper standard sidecar is `<model>.onnx.json`
    direct = Path(f"{onnx_path}.json")
    if direct.is_file():
        return direct
    # Secondary fallback `<model>.json`
    alt = onnx_path.with_suffix(".json")
    if alt.is_file():
        return alt
    return None


def _normalize_voice_id(onnx_path: Path, models_dir: Path) -> str:
    rel = onnx_path.relative_to(models_dir).with_suffix("")
    raw = "piper-" + re.sub(r"[^a-zA-Z0-9_-]+", "-", str(rel).replace(os.sep, "-")).strip("-").lower()
    return raw[:120]


class PiperAdapter:
    """
    Manages real Piper ONNX voice discovery, runtime probing, model caching,
    streaming chunk synthesis, cancellation, and WAV/MP3/FLAC export.
    """

    def __init__(
        self,
        models_dir: Optional[str | Path] = None,
        output_dir: Optional[str | Path] = None,
        use_cuda: Optional[bool] = None,
    ):
        default_root = Path(__file__).resolve().parent
        self.models_dir = Path(models_dir or os.getenv("PIPER_MODELS_DIR", default_root / "models" / "piper")).resolve()
        self.output_dir = Path(output_dir or os.getenv("PIPER_OUTPUT_DIR", default_root / "generated_audio")).resolve()
        self.models_dir.mkdir(parents=True, exist_ok=True)
        self.output_dir.mkdir(parents=True, exist_ok=True)

        env_cuda = os.getenv("PIPER_USE_CUDA", "false").strip().lower() in {"1", "true", "yes"}
        self.use_cuda = env_cuda if use_cuda is None else use_cuda

        self._lock = threading.RLock()
        self._voices: Dict[str, DiscoveredPiperVoice] = {}
        self._loaded_voices: Dict[str, Any] = {}
        self._output_registry: Dict[str, Tuple[Path, str, float]] = {}

        self.discover_voices()

    def detect_runtime(self) -> Dict[str, Any]:
        python_piper_available = False
        piper_version: Optional[str] = None
        try:
            import piper  # type: ignore
            from piper.voice import PiperVoice  # type: ignore  # noqa: F401

            python_piper_available = True
            piper_version = getattr(piper, "__version__", "installed")
        except Exception:
            python_piper_available = False

        env_bin = os.getenv("PIPER_BIN", "").strip()
        cli_path: Optional[str] = None
        if env_bin and Path(env_bin).is_file() and os.access(env_bin, os.X_OK):
            cli_path = env_bin
        else:
            cli_path = shutil.which("piper")

        ffmpeg_path = shutil.which("ffmpeg")

        onnx_cuda = False
        try:
            import onnxruntime as ort  # type: ignore

            onnx_cuda = "CUDAExecutionProvider" in ort.get_available_providers()
        except Exception:
            onnx_cuda = False

        available = python_piper_available or bool(cli_path)
        return {
            "available": available,
            "backend": "python_api" if python_piper_available else ("cli_binary" if cli_path else "unavailable"),
            "python_package_installed": python_piper_available,
            "piper_version": piper_version,
            "cli_binary_path": cli_path,
            "ffmpeg_available": bool(ffmpeg_path),
            "ffmpeg_path": ffmpeg_path,
            "onnx_cuda_available": onnx_cuda,
            "models_dir": str(self.models_dir),
            "supported_export_formats": ["wav", "mp3", "flac"] if ffmpeg_path else ["wav"],
        }

    def discover_voices(self) -> List[DiscoveredPiperVoice]:
        """Scans PIPER_MODELS_DIR recursively for valid Piper `.onnx` + `.onnx.json` model pairs."""
        discovered: Dict[str, DiscoveredPiperVoice] = {}

        if self.models_dir.exists():
            for onnx_path in sorted(self.models_dir.rglob("*.onnx")):
                if not onnx_path.is_file():
                    continue
                try:
                    ensure_within_dir(self.models_dir, onnx_path)
                except PiperError:
                    continue

                config_path = _find_config_path(onnx_path)
                if not config_path:
                    # A valid Piper voice requires its companion .onnx.json config
                    continue
                try:
                    ensure_within_dir(self.models_dir, config_path)
                    with config_path.open("r", encoding="utf-8") as fh:
                        cfg = json.load(fh)
                except Exception:
                    continue

                if not isinstance(cfg, dict):
                    continue

                stem = onnx_path.stem
                parsed_lang, parsed_locale, speaker_label, parsed_quality = _parse_voice_filename(stem)

                lang_meta = cfg.get("language") if isinstance(cfg.get("language"), dict) else {}
                raw_locale = str(lang_meta.get("code") or parsed_locale or "en_US")
                raw_family = str(lang_meta.get("family") or raw_locale.split("_")[0] or parsed_lang).lower()
                lang_code = re.sub(r"[^a-z]", "", raw_family)[:3] or parsed_lang
                lang_name = str(
                    lang_meta.get("name_english")
                    or LANGUAGE_NAME_FALLBACKS.get(lang_code)
                    or lang_code.upper()
                )
                country = str(lang_meta.get("country_english") or lang_meta.get("region") or "").strip()

                audio_meta = cfg.get("audio") if isinstance(cfg.get("audio"), dict) else {}
                sample_rate = int(audio_meta.get("sample_rate") or 22050)
                quality = str(audio_meta.get("quality") or parsed_quality or "medium").lower()

                dataset_name = str(cfg.get("dataset") or "").strip()
                display_speaker = (
                    " ".join(w.capitalize() for w in re.split(r"[_\-]+", dataset_name) if w)
                    if dataset_name
                    else speaker_label
                )
                accent = country or raw_locale
                display_name = f"{display_speaker} ({lang_name}{' · ' + country if country else ''} · {quality.title()})"

                num_speakers = int(cfg.get("num_speakers") or 1)
                raw_map = cfg.get("speaker_id_map")
                speaker_id_map: Dict[str, int] = {}
                if isinstance(raw_map, dict):
                    for k, v in raw_map.items():
                        try:
                            speaker_id_map[str(k)] = int(v)
                        except (TypeError, ValueError):
                            pass

                voice_id = _normalize_voice_id(onnx_path, self.models_dir)
                size_mb = round(onnx_path.stat().st_size / (1024 * 1024), 2)

                discovered[voice_id] = DiscoveredPiperVoice(
                    id=voice_id,
                    name=display_name,
                    onnx_path=onnx_path,
                    config_path=config_path,
                    language=lang_code,
                    language_name=lang_name,
                    locale=raw_locale,
                    accent=accent,
                    gender=_infer_gender(f"{stem}_{dataset_name}"),
                    quality=quality,
                    sample_rate=sample_rate,
                    num_speakers=num_speakers,
                    speaker_id_map=speaker_id_map,
                    file_size_mb=size_mb,
                )

        with self._lock:
            self._voices = discovered
            # Evict loaded cache entries for voices that no longer exist on disk
            for loaded_id in list(self._loaded_voices.keys()):
                if loaded_id not in discovered:
                    del self._loaded_voices[loaded_id]
            return list(self._voices.values())

    def list_voices(self) -> List[Dict[str, Any]]:
        with self._lock:
            return [v.to_voice_model_info(loaded=v.id in self._loaded_voices) for v in self._voices.values()]

    def get_voice(self, voice_id: str) -> Optional[DiscoveredPiperVoice]:
        validate_safe_id(voice_id, "voiceId")
        with self._lock:
            if voice_id in self._voices:
                return self._voices[voice_id]
            # Allow matching by stem (e.g. `en_US-lessac-medium` or `piper-en-us-lessac-medium`)
            normalized = voice_id.lower()
            for v in self._voices.values():
                if v.onnx_path.stem.lower() == normalized or v.id.lower() == normalized:
                    return v
            return None

    def get_discovered_languages(self) -> List[Dict[str, Any]]:
        with self._lock:
            grouped: Dict[str, Dict[str, Any]] = {}
            for voice in self._voices.values():
                entry = grouped.get(voice.language)
                if not entry:
                    entry = {
                        "code": voice.language,
                        "name": voice.language_name,
                        "voiceCount": 0,
                        "locales": set(),
                    }
                    grouped[voice.language] = entry
                entry["voiceCount"] += 1
                entry["locales"].add(voice.locale)

            result = []
            for code in sorted(grouped.keys()):
                item = grouped[code]
                result.append(
                    {
                        "code": item["code"],
                        "name": item["name"],
                        "voiceCount": item["voiceCount"],
                        "locales": sorted(item["locales"]),
                    }
                )
            return result

    def load_voice(self, voice_id: str) -> DiscoveredPiperVoice:
        voice = self.get_voice(voice_id)
        if not voice:
            raise PiperError(
                404,
                f"Piper voice model '{voice_id}' was not found in {self.models_dir}. "
                "Place the model's .onnx and .onnx.json files in that directory and rescan.",
            )
        runtime = self.detect_runtime()
        if not runtime["available"]:
            raise PiperError(
                503,
                "Piper TTS is not installed on this Python host. Install 'piper-tts' (pip install piper-tts) "
                "or install the 'piper' CLI executable on PATH.",
            )

        with self._lock:
            if voice.id in self._loaded_voices:
                return voice
            if runtime["python_package_installed"]:
                from piper.voice import PiperVoice  # type: ignore

                use_cuda = bool(self.use_cuda and runtime["onnx_cuda_available"])
                loaded = PiperVoice.load(
                    str(voice.onnx_path),
                    config_path=str(voice.config_path),
                    use_cuda=use_cuda,
                )
                self._loaded_voices[voice.id] = loaded
            else:
                # CLI-only mode validates paths without retaining an ONNX session object
                self._loaded_voices[voice.id] = {"mode": "cli", "cli_path": runtime["cli_binary_path"]}
            return voice

    def unload_voice(self, voice_id: str) -> bool:
        voice = self.get_voice(voice_id)
        target_id = voice.id if voice else voice_id
        with self._lock:
            return self._loaded_voices.pop(target_id, None) is not None

    def _synthesize_chunk_python_api(
        self,
        piper_voice: Any,
        chunk: str,
        length_scale: float,
        speaker_id: Optional[int],
        noise_scale: Optional[float],
        noise_w: Optional[float],
    ) -> Tuple[bytes, int]:
        """Supports both piper-tts 1.3+ (SynthesisConfig / AudioChunk) and 1.2.x APIs."""
        sample_rate = int(getattr(getattr(piper_voice, "config", None), "sample_rate", 22050))

        # Modern piper-tts >= 1.3.0 uses SynthesisConfig + synthesize() yielding AudioChunk objects
        try:
            from piper.config import SynthesisConfig  # type: ignore

            syn_cfg = SynthesisConfig(
                speaker_id=speaker_id,
                length_scale=length_scale,
                noise_scale=noise_scale,
                noise_w_scale=noise_w,
            )
            pcm_parts: List[bytes] = []
            for audio_chunk in piper_voice.synthesize(chunk, syn_config=syn_cfg):
                if hasattr(audio_chunk, "audio_int16_bytes"):
                    pcm_parts.append(audio_chunk.audio_int16_bytes)
                    if hasattr(audio_chunk, "sample_rate") and audio_chunk.sample_rate:
                        sample_rate = int(audio_chunk.sample_rate)
                elif isinstance(audio_chunk, (bytes, bytearray)):
                    pcm_parts.append(bytes(audio_chunk))
            if pcm_parts:
                return b"".join(pcm_parts), sample_rate
        except ImportError:
            pass

        # Fallback for piper-tts 1.2.x (`synthesize_raw` or `synthesize(text, wav_file, ...)`)
        if hasattr(piper_voice, "synthesize_raw"):
            kwargs: Dict[str, Any] = {"length_scale": length_scale}
            if speaker_id is not None:
                kwargs["speaker_id"] = speaker_id
            if noise_scale is not None:
                kwargs["noise_scale"] = noise_scale
            if noise_w is not None:
                kwargs["noise_w"] = noise_w
            pcm_bytes = b"".join(piper_voice.synthesize_raw(chunk, **kwargs))
            return pcm_bytes, sample_rate

        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            kwargs = {"length_scale": length_scale}
            if speaker_id is not None:
                kwargs["speaker_id"] = speaker_id
            if noise_scale is not None:
                kwargs["noise_scale"] = noise_scale
            if noise_w is not None:
                kwargs["noise_w"] = noise_w
            piper_voice.synthesize(chunk, wf, **kwargs)
        buf.seek(0)
        with wave.open(buf, "rb") as rf:
            sample_rate = rf.getframerate()
            return rf.readframes(rf.getnframes()), sample_rate

    def _synthesize_chunk_cli(
        self,
        cli_path: str,
        voice: DiscoveredPiperVoice,
        chunk: str,
        length_scale: float,
        speaker_id: Optional[int],
        cancel_event: Optional[threading.Event],
    ) -> Tuple[bytes, int]:
        """Invokes real `piper` CLI binary safely (shell=False, arg list only)."""
        cmd = [
            cli_path,
            "--model",
            str(voice.onnx_path),
            "--config",
            str(voice.config_path),
            "--output_raw",
            "--length_scale",
            f"{length_scale:.4f}",
        ]
        if speaker_id is not None and voice.num_speakers > 1:
            cmd.extend(["--speaker", str(int(speaker_id))])

        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            shell=False,
        )
        try:
            assert proc.stdin is not None
            proc.stdin.write((chunk + "\n").encode("utf-8"))
            proc.stdin.close()

            stdout_chunks: List[bytes] = []
            assert proc.stdout is not None
            while True:
                if cancel_event is not None and cancel_event.is_set():
                    proc.terminate()
                    proc.wait(timeout=3)
                    raise PiperError(499, "Piper synthesis cancelled by user.")
                data = proc.stdout.read(16384)
                if not data:
                    break
                stdout_chunks.append(data)

            stderr_data = proc.stderr.read().decode("utf-8", errors="replace") if proc.stderr else ""
            ret = proc.wait(timeout=30)
            if ret != 0:
                raise PiperError(502, f"Piper CLI exited with code {ret}: {stderr_data.strip() or 'inference failed'}")
            return b"".join(stdout_chunks), voice.sample_rate
        finally:
            if proc.poll() is None:
                proc.kill()

    def transcode_audio_with_ffmpeg(
        self,
        input_wav: Path,
        output_path: Path,
        output_format: str,
        target_sample_rate: Optional[int] = None,
        channels: str = "mono",
        bit_depth: int = 16,
        pitch_semitones: float = 0.0,
        source_sample_rate: int = 22050,
    ) -> Tuple[Path, int]:
        """
        Uses real FFmpeg (shell=False, strict validated arguments) to export WAV, MP3, or FLAC
        and apply optional resampling, channel conversion, or pitch DSP.
        """
        ffmpeg_path = shutil.which("ffmpeg")
        if not ffmpeg_path:
            raise PiperError(
                422,
                f"FFmpeg is not installed on this Python host, so {output_format.upper()} export / DSP resampling is unavailable. "
                "Install FFmpeg on PATH or select WAV export.",
            )

        ensure_within_dir(self.output_dir, input_wav)
        ensure_within_dir(self.output_dir, output_path)

        fmt = output_format.lower()
        if fmt not in ALLOWED_EXPORT_FORMATS:
            raise PiperError(400, f"Unsupported export format '{output_format}'. Allowed: WAV, MP3, FLAC.")

        sr = int(target_sample_rate or source_sample_rate)
        if sr not in {16000, 22050, 24000, 44100, 48000}:
            sr = source_sample_rate

        ch = 2 if channels == "stereo" else 1
        cmd: List[str] = [ffmpeg_path, "-y", "-hide_banner", "-loglevel", "error", "-i", str(input_wav)]

        filters: List[str] = []
        clamped_pitch = max(-12.0, min(12.0, float(pitch_semitones)))
        if abs(clamped_pitch) >= 0.25:
            # Shift pitch by resampling rate & restoring duration with atempo
            ratio = math.pow(2.0, clamped_pitch / 12.0)
            shifted_sr = max(8000, min(96000, int(round(source_sample_rate * ratio))))
            inv_tempo = 1.0 / ratio
            filters.append(f"asetrate={shifted_sr}")
            filters.append(f"aresample={sr}")
            # FFmpeg atempo supports 0.5..2.0 per stage; chain safely if needed
            while inv_tempo < 0.5:
                filters.append("atempo=0.5")
                inv_tempo /= 0.5
            while inv_tempo > 2.0:
                filters.append("atempo=2.0")
                inv_tempo /= 2.0
            filters.append(f"atempo={inv_tempo:.4f}")

        if filters:
            cmd.extend(["-af", ",".join(filters)])

        cmd.extend(["-ar", str(sr), "-ac", str(ch)])

        if fmt == "mp3":
            cmd.extend(["-c:a", "libmp3lame", "-b:a", "192k", str(output_path)])
        elif fmt == "flac":
            cmd.extend(["-c:a", "flac", "-compression_level", "5", str(output_path)])
        else:
            codec = "pcm_s24le" if int(bit_depth) == 24 else "pcm_s16le"
            cmd.extend(["-c:a", codec, str(output_path)])

        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=90, shell=False)
        if proc.returncode != 0 or not output_path.is_file():
            err_msg = (proc.stderr or "").strip() or f"FFmpeg exited with status {proc.returncode}"
            raise PiperError(502, f"Audio export ({fmt.upper()}) failed: {err_msg}")

        return output_path, sr

    def synthesize(
        self,
        options: PiperSynthesisOptions,
        progress_cb: Optional[Callable[[int, str], None]] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> PiperSynthesisResult:
        """
        Executes real Piper TTS inference on disk-installed `.onnx` models.
        Reports live progress across sentence chunks and supports WAV / MP3 / FLAC export.
        """
        self.cleanup_expired_outputs()

        text = (options.text or "").strip()
        if not text:
            raise PiperError(400, "Script text is required for Piper TTS synthesis.")
        if len(text) > 20000:
            raise PiperError(400, "Script text exceeds the 20,000 character limit.")

        fmt = (options.output_format or "wav").lower().strip()
        if fmt not in ALLOWED_EXPORT_FORMATS:
            raise PiperError(400, f"Unsupported export format '{fmt}'. Choose WAV, MP3, or FLAC.")

        runtime = self.detect_runtime()
        if not runtime["available"]:
            raise PiperError(
                503,
                "Piper TTS runtime is not installed on this Python host. Install 'piper-tts' "
                "(pip install piper-tts) or install the 'piper' CLI executable on PATH.",
            )

        if fmt in {"mp3", "flac"} and not runtime["ffmpeg_available"]:
            raise PiperError(
                422,
                f"FFmpeg is required on the Python host to export {fmt.upper()} audio. "
                "Install FFmpeg or switch export format to WAV.",
            )

        voice = self.get_voice(options.voice_id)
        if not voice:
            # Rescan once in case models were copied after startup
            self.discover_voices()
            voice = self.get_voice(options.voice_id)
        if not voice:
            raise PiperError(
                404,
                f"Piper voice model '{options.voice_id}' is not installed in {self.models_dir}. "
                "Add its .onnx and .onnx.json files and rescan voices.",
            )

        if options.language and options.language != "all" and voice.language != options.language.lower():
            raise PiperError(
                422,
                f"Voice '{voice.name}' is a {voice.language_name} ({voice.language}) model and does not match "
                f"selected language '{options.language}'.",
            )

        speed = max(0.5, min(2.0, float(options.speaking_speed or 1.0)))
        # Piper length_scale is inverse of speaking speed (>1.0 slower, <1.0 faster)
        length_scale = round(1.0 / speed, 4)

        chunks = split_text_into_chunks(text)
        if not chunks:
            raise PiperError(400, "No synthesizable sentences found in input script.")

        if progress_cb:
            progress_cb(10, f"Loading Piper ONNX model ({voice.name})")

        self.load_voice(voice.id)
        with self._lock:
            loaded_entry = self._loaded_voices.get(voice.id)

        pcm_segments: List[bytes] = []
        native_sr = voice.sample_rate
        # Insert 180ms silence between chunks for natural pacing
        inter_chunk_silence_sec = 0.18

        for idx, chunk in enumerate(chunks, start=1):
            if cancel_event is not None and cancel_event.is_set():
                raise PiperError(499, "Piper synthesis cancelled by user.")

            pct = 15 + int(((idx - 1) / len(chunks)) * 65)
            if progress_cb:
                progress_cb(pct, f"Synthesizing segment {idx}/{len(chunks)} via Piper ONNX")

            if runtime["python_package_installed"] and not isinstance(loaded_entry, dict):
                pcm_bytes, sr = self._synthesize_chunk_python_api(
                    loaded_entry,
                    chunk,
                    length_scale=length_scale,
                    speaker_id=options.speaker_id,
                    noise_scale=options.noise_scale,
                    noise_w=options.noise_w,
                )
            else:
                cli_path = runtime["cli_binary_path"]
                if not cli_path:
                    raise PiperError(503, "Piper CLI executable is unavailable.")
                pcm_bytes, sr = self._synthesize_chunk_cli(
                    cli_path,
                    voice,
                    chunk,
                    length_scale=length_scale,
                    speaker_id=options.speaker_id,
                    cancel_event=cancel_event,
                )

            if sr:
                native_sr = sr
            if pcm_bytes:
                pcm_segments.append(pcm_bytes)
                if idx < len(chunks):
                    silence_samples = int(native_sr * inter_chunk_silence_sec)
                    pcm_segments.append(b"\x00\x00" * silence_samples)

        if cancel_event is not None and cancel_event.is_set():
            raise PiperError(499, "Piper synthesis cancelled by user.")

        full_pcm = b"".join(pcm_segments)
        if not full_pcm:
            raise PiperError(502, "Piper returned empty PCM audio. Verify the .onnx model and config file.")

        duration_sec = round(len(full_pcm) / (native_sr * 2), 2)
        audio_id = f"piper_{uuid.uuid4().hex[:16]}"
        raw_wav_path = ensure_within_dir(self.output_dir, self.output_dir / f"{audio_id}_raw.wav")

        if progress_cb:
            progress_cb(85, "Writing PCM WAV master buffer")

        with wave.open(str(raw_wav_path), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(native_sr)
            wf.writeframes(full_pcm)

        needs_ffmpeg = (
            fmt != "wav"
            or abs(float(options.pitch or 0.0)) >= 0.25
            or options.channels == "stereo"
            or (options.sample_rate is not None and int(options.sample_rate) != native_sr)
            or int(options.bit_depth or 16) == 24
        )

        final_path = ensure_within_dir(self.output_dir, self.output_dir / f"{audio_id}.{fmt}")
        final_sr = native_sr

        if needs_ffmpeg and runtime["ffmpeg_available"]:
            if progress_cb:
                progress_cb(92, f"Encoding {fmt.upper()} export via FFmpeg")
            final_path, final_sr = self.transcode_audio_with_ffmpeg(
                input_wav=raw_wav_path,
                output_path=final_path,
                output_format=fmt,
                target_sample_rate=options.sample_rate,
                channels=options.channels,
                bit_depth=options.bit_depth,
                pitch_semitones=options.pitch,
                source_sample_rate=native_sr,
            )
            try:
                raw_wav_path.unlink(missing_ok=True)
            except OSError:
                pass
        else:
            raw_wav_path.replace(final_path)

        with self._lock:
            self._output_registry[audio_id] = (final_path, fmt, time.time())

        if progress_cb:
            progress_cb(100, f"Completed ({duration_sec}s · {final_sr / 1000:.1f} kHz {fmt.upper()})")

        return PiperSynthesisResult(
            audio_id=audio_id,
            output_path=final_path,
            output_format=fmt,
            media_type=AUDIO_MEDIA_TYPES[fmt],
            sample_rate=final_sr,
            duration_sec=duration_sec,
            voice_id=voice.id,
            voice_name=voice.name,
            language=voice.language,
            chunk_count=len(chunks),
        )

    def resolve_output_file(self, audio_id: str) -> Optional[Tuple[Path, str, str]]:
        """Safely resolves an audio_id to (path, format, media_type) inside OUTPUT_DIR."""
        validate_safe_id(audio_id, "audioId")
        self.cleanup_expired_outputs()
        with self._lock:
            entry = self._output_registry.get(audio_id)
            if entry:
                path, fmt, _created = entry
                if path.is_file():
                    ensure_within_dir(self.output_dir, path)
                    return path, fmt, AUDIO_MEDIA_TYPES.get(fmt, "application/octet-stream")

        # Fallback lookup on disk strictly inside output_dir
        for fmt in ("wav", "mp3", "flac"):
            candidate = self.output_dir / f"{audio_id}.{fmt}"
            if candidate.is_file():
                resolved = ensure_within_dir(self.output_dir, candidate)
                return resolved, fmt, AUDIO_MEDIA_TYPES[fmt]
        return None

    def cleanup_expired_outputs(self) -> int:
        cutoff = time.time() - OUTPUT_TTL_SECONDS
        removed = 0
        with self._lock:
            for audio_id in list(self._output_registry.keys()):
                path, _fmt, created = self._output_registry[audio_id]
                if created < cutoff:
                    self._output_registry.pop(audio_id, None)
                    try:
                        if path.is_file():
                            path.unlink()
                            removed += 1
                    except OSError:
                        pass
        return removed
