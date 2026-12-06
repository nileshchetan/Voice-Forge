"""
VoiceForge AI — Companion Python FastAPI Voice Engine Service
Run this service separately on your local machine or dedicated GPU server,
then set VOICE_ENGINE_BASE_URL=http://<host>:8000 in your Node.js environment.

Adapters wired:
  - Piper TTS (ONNX Runtime — piper_adapter.py)
  - RVC v2 (PyTorch + RMVPE Audio-to-Audio Voice Conversion — rvc_adapter.py)
  - FFmpeg DSP & WAV / MP3 / FLAC export
"""

from __future__ import annotations

import hmac
import json
import os
import platform
import shutil
import subprocess
import threading
import urllib.request
import uuid
import wave
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from emotion_adapter import (
    EmotionEngineError,
    ExpressiveEmotionAdapter,
)
from piper_adapter import (
    PiperAdapter,
    PiperError,
    PiperSynthesisOptions,
    validate_safe_id,
)
from rvc_adapter import (
    RVCAdapter,
    RvcConversionOptions,
    RvcError,
)

app = FastAPI(title="VoiceForge AI — Python Processing Engine", version="1.3.0")

API_KEY = os.getenv("VOICE_ENGINE_API_KEY", "").strip()
piper_adapter = PiperAdapter()
rvc_adapter = RVCAdapter(output_dir=piper_adapter.output_dir)
emotion_adapter = ExpressiveEmotionAdapter()
executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="voiceforge-worker")

VERIFIED_PIPER_DOWNLOADS: Dict[str, Dict[str, Any]] = {
    "piper-en-us-ryan-high": {
        "stem": "en_US-ryan-high",
        "onnx_url": "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/ryan/high/en_US-ryan-high.onnx",
        "json_url": "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/ryan/high/en_US-ryan-high.onnx.json",
        "approx_mb": 121,
    },
    "piper-en-us-lessac-high": {
        "stem": "en_US-lessac-high",
        "onnx_url": "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/lessac/high/en_US-lessac-high.onnx",
        "json_url": "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/lessac/high/en_US-lessac-high.onnx.json",
        "approx_mb": 118,
    },
    "piper-hi-in-pratham-medium": {
        "stem": "hi_IN-pratham-medium",
        "onnx_url": "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/hi/hi_IN/pratham/medium/hi_IN-pratham-medium.onnx",
        "json_url": "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/hi/hi_IN/pratham/medium/hi_IN-pratham-medium.onnx.json",
        "approx_mb": 64,
    },
    "piper-es-es-davefx-medium": {
        "stem": "es_ES-davefx-medium",
        "onnx_url": "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/es/es_ES/davefx/medium/es_ES-davefx-medium.onnx",
        "json_url": "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/es/es_ES/davefx/medium/es_ES-davefx-medium.onnx.json",
        "approx_mb": 63,
    },
}

_download_lock = threading.RLock()
_model_downloads: Dict[str, Dict[str, Any]] = {}


def _download_file_atomic(url: str, dest: Path, progress_cb=None) -> int:
    part = Path(f"{dest}.part")
    req = urllib.request.Request(url, headers={"User-Agent": "VoiceForge-AI-FastAPI/1.3"})
    downloaded = 0
    try:
        with urllib.request.urlopen(req, timeout=60) as resp, open(part, "wb") as out:
            total = int(resp.headers.get("Content-Length") or 0)
            while True:
                chunk = resp.read(256 * 1024)
                if not chunk:
                    break
                out.write(chunk)
                downloaded += len(chunk)
                if progress_cb:
                    progress_cb(downloaded, total)
        if downloaded <= 0:
            raise RuntimeError("Downloaded file was empty.")
        part.replace(dest)
        return downloaded
    except Exception:
        part.unlink(missing_ok=True)
        raise


def _run_piper_download_worker(model_id: str, spec: Dict[str, Any]) -> None:
    stem = spec["stem"]
    base_dir = piper_adapter.models_dir.resolve()
    base_dir.mkdir(parents=True, exist_ok=True)
    json_path = (base_dir / f"{stem}.onnx.json").resolve()
    onnx_path = (base_dir / f"{stem}.onnx").resolve()
    if json_path.parent != base_dir or onnx_path.parent != base_dir:
        return

    try:
        _download_file_atomic(spec["json_url"], json_path)
        json.loads(json_path.read_text(encoding="utf-8"))

        def on_prog(done: int, total: int) -> None:
            eff_total = total if total > 0 else int(spec["approx_mb"] * 1024 * 1024)
            pct = max(3, min(99, int((done / eff_total) * 100)))
            with _download_lock:
                _model_downloads[model_id] = {
                    "installStatus": "downloading",
                    "downloadProgress": pct,
                    "downloadedMb": round(done / (1024 * 1024), 1),
                    "statusNote": f"Downloading {stem}.onnx ({round(done / (1024 * 1024), 1)} MB)...",
                }

        total_bytes = _download_file_atomic(spec["onnx_url"], onnx_path, progress_cb=on_prog)
        piper_adapter.discover_voices()
        mb = round(total_bytes / (1024 * 1024), 1)
        with _download_lock:
            _model_downloads[model_id] = {
                "installStatus": "installed",
                "downloadProgress": 100,
                "downloadedMb": mb,
                "statusNote": f"Installed {stem}.onnx ({mb} MB) on Python host.",
            }
    except Exception as exc:
        with _download_lock:
            _model_downloads[model_id] = {
                "installStatus": "error",
                "downloadProgress": 0,
                "statusNote": f"Download failed: {exc}",
            }


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def verify_auth(authorization: Optional[str]) -> None:
    if not API_KEY:
        return
    expected = f"Bearer {API_KEY}"
    if not authorization or not hmac.compare_digest(authorization, expected):
        raise HTTPException(status_code=401, detail="Unauthorized engine request.")


class JobManager:
    """Thread-safe tracker for real asynchronous synthesis & conversion jobs with cancellation."""

    def __init__(self, max_jobs: int = 200):
        self._lock = threading.RLock()
        self._jobs: Dict[str, Dict[str, Any]] = {}
        self._cancel_events: Dict[str, threading.Event] = {}
        self._max_jobs = max_jobs

    def create(self, job_id: str, kind: str, stage: str) -> tuple[Dict[str, Any], threading.Event]:
        now = _utc_now()
        job: Dict[str, Any] = {
            "id": job_id,
            "kind": kind,
            "status": "queued",
            "progress": 5,
            "stage": stage,
            "createdAt": now,
            "updatedAt": now,
        }
        cancel_event = threading.Event()
        with self._lock:
            self._jobs[job_id] = job
            self._cancel_events[job_id] = cancel_event
            while len(self._jobs) > self._max_jobs:
                oldest = next(iter(self._jobs))
                self._jobs.pop(oldest, None)
                self._cancel_events.pop(oldest, None)
        return dict(job), cancel_event

    def update(self, job_id: str, **fields: Any) -> Optional[Dict[str, Any]]:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return None
            job.update(fields)
            job["updatedAt"] = _utc_now()
            return dict(job)

    def get(self, job_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            job = self._jobs.get(job_id)
            return dict(job) if job else None

    def cancel(self, job_id: str) -> bool:
        with self._lock:
            ev = self._cancel_events.get(job_id)
            job = self._jobs.get(job_id)
            if not ev or not job:
                return False
            ev.set()
            if job.get("status") in {"queued", "processing"}:
                job["status"] = "cancelled"
                job["stage"] = "Cancelled by user"
                job["updatedAt"] = _utc_now()
            return True


job_manager = JobManager()


class TtsRequest(BaseModel):
    jobId: Optional[str] = None
    text: str = Field(..., min_length=1, max_length=20000)
    engine: str = "piper"
    language: str = "en"
    voiceId: str
    speakingSpeed: float = Field(default=1.0, ge=0.5, le=2.0)
    pitch: float = Field(default=0.0, ge=-12.0, le=12.0)
    speakerId: Optional[int] = None
    emotion: Optional[Dict[str, Any]] = None
    voiceControls: Optional[Dict[str, Any]] = None
    effects: Optional[List[Dict[str, Any]]] = None
    exportConfig: Optional[Dict[str, Any]] = None


class TtsPreviewRequest(BaseModel):
    text: str = Field(
        default="VoiceForge studio check. Verifying Piper neural articulation and clarity.",
        min_length=1,
        max_length=320,
    )
    engine: str = "piper"
    language: str = "en"
    voiceId: str
    speakingSpeed: float = Field(default=1.0, ge=0.5, le=2.0)
    pitch: float = Field(default=0.0, ge=-12.0, le=12.0)
    speakerId: Optional[int] = None


def _build_piper_options(payload: TtsRequest) -> PiperSynthesisOptions:
    export_cfg = payload.exportConfig or {}
    fmt = str(export_cfg.get("format") or "wav").lower().strip()
    sample_rate = export_cfg.get("sampleRate")
    channels = str(export_cfg.get("channels") or "mono").lower()
    bit_depth = int(export_cfg.get("bitDepth") or 16)

    return PiperSynthesisOptions(
        text=payload.text,
        voice_id=payload.voiceId,
        language=payload.language,
        speaking_speed=payload.speakingSpeed,
        pitch=payload.pitch,
        speaker_id=payload.speakerId,
        output_format=fmt,
        sample_rate=int(sample_rate) if sample_rate else None,
        channels="stereo" if channels == "stereo" else "mono",
        bit_depth=24 if bit_depth == 24 else 16,
    )


def _validate_piper_preflight(options: PiperSynthesisOptions) -> None:
    runtime = piper_adapter.detect_runtime()
    if not runtime["available"]:
        raise PiperError(
            503,
            "Piper TTS runtime is not installed on this Python host. Install 'piper-tts' "
            "(pip install piper-tts) or ensure the 'piper' CLI binary is on PATH.",
        )

    if options.output_format in {"mp3", "flac"} and not runtime["ffmpeg_available"]:
        raise PiperError(
            422,
            f"FFmpeg is required on the Python host to export {options.output_format.upper()} audio. "
            "Install FFmpeg or switch export format to WAV.",
        )

    voice = piper_adapter.get_voice(options.voice_id)
    if not voice:
        piper_adapter.discover_voices()
        voice = piper_adapter.get_voice(options.voice_id)
    if not voice:
        raise PiperError(
            404,
            f"Piper voice model '{options.voice_id}' is not installed in {piper_adapter.models_dir}. "
            "Download its .onnx and .onnx.json files into that folder and rescan voices.",
        )

    if options.language and options.language != "all" and voice.language != options.language.lower():
        raise PiperError(
            422,
            f"Voice '{voice.name}' supports {voice.language_name} ({voice.language}), not '{options.language}'.",
        )


def _run_piper_job_worker(job_id: str, options: PiperSynthesisOptions, cancel_event: threading.Event) -> None:
    def on_progress(pct: int, stage: str) -> None:
        if not cancel_event.is_set():
            job_manager.update(job_id, status="processing", progress=pct, stage=stage)

    try:
        result = piper_adapter.synthesize(options, progress_cb=on_progress, cancel_event=cancel_event)
        if cancel_event.is_set():
            job_manager.update(job_id, status="cancelled", stage="Cancelled by user")
            return
        job_manager.update(
            job_id,
            status="completed",
            progress=100,
            stage=f"Completed ({result.duration_sec}s · {result.sample_rate / 1000:.1f} kHz {result.output_format.upper()})",
            outputUrl=f"/audio/{result.audio_id}",
            outputFormat=result.output_format,
            durationSec=result.duration_sec,
            sampleRate=result.sample_rate,
            engineUsed="piper",
            voiceName=result.voice_name,
        )
    except PiperError as exc:
        if exc.status_code == 499:
            job_manager.update(job_id, status="cancelled", stage="Cancelled by user")
        else:
            job_manager.update(job_id, status="failed", progress=0, stage="Piper Synthesis Error", error=exc.message)
    except Exception as exc:
        job_manager.update(
            job_id,
            status="failed",
            progress=0,
            stage="Piper Runtime Error",
            error=f"Unexpected Piper synthesis error: {exc}",
        )


def _run_rvc_job_worker(job_id: str, options: RvcConversionOptions, cancel_event: threading.Event) -> None:
    def on_progress(pct: int, stage: str) -> None:
        if not cancel_event.is_set():
            job_manager.update(job_id, status="processing", progress=pct, stage=stage)

    try:
        result = rvc_adapter.convert(options, progress_cb=on_progress, cancel_event=cancel_event)
        if cancel_event.is_set():
            job_manager.update(job_id, status="cancelled", stage="Cancelled by user")
            return
        job_manager.update(
            job_id,
            status="completed",
            progress=100,
            stage=f"Converted ({result.duration_sec}s · {result.sample_rate / 1000:.1f} kHz {result.output_format.upper()} · {result.device_used})",
            outputUrl=f"/audio/{result.audio_id}",
            outputFormat=result.output_format,
            durationSec=result.duration_sec,
            sampleRate=result.sample_rate,
            engineUsed="rvc",
            voiceName=result.voice_name,
            deviceUsed=result.device_used,
        )
    except RvcError as exc:
        if exc.status_code == 499:
            job_manager.update(job_id, status="cancelled", stage="Cancelled by user")
        else:
            job_manager.update(job_id, status="failed", progress=0, stage="RVC Conversion Error", error=exc.message)
    except Exception as exc:
        job_manager.update(
            job_id,
            status="failed",
            progress=0,
            stage="RVC Runtime Error",
            error=f"Unexpected RVC conversion error: {exc}",
        )


@app.get("/health")
def health(authorization: Optional[str] = Header(default=None)):
    verify_auth(authorization)
    piper_rt = piper_adapter.detect_runtime()
    rvc_rt = rvc_adapter.detect_runtime()
    piper_voices = piper_adapter.list_voices()
    rvc_voices = rvc_adapter.list_voices()
    languages = piper_adapter.get_discovered_languages()

    return {
        "status": "online",
        "version": "VoiceForge-FastAPI 1.2.0",
        "platform": platform.platform(),
        "supported_export_formats": piper_rt["supported_export_formats"],
        "supported_sample_rates": [44100, 48000],
        "supported_bit_depths": [16, 24],
        "piper_runtime": {
            "available": piper_rt["available"],
            "backend": piper_rt["backend"],
            "ffmpegAvailable": piper_rt["ffmpeg_available"],
            "discoveredVoices": len(piper_voices),
            "discoveredLanguages": [l["code"] for l in languages],
            "modelsDir": piper_rt["models_dir"],
        },
        "rvc_runtime": {
            "available": rvc_rt["available"],
            "backend": rvc_rt["backend"],
            "discoveredModels": len(rvc_voices),
            "modelsDir": rvc_rt["models_dir"],
            "gpuAvailable": rvc_rt["gpu_available"],
            "gpuName": rvc_rt["gpu_name"],
            "vramUsedGb": rvc_rt["vram_used_gb"],
            "vramTotalGb": rvc_rt["vram_total_gb"],
            "device": rvc_rt["device"],
            "f0Methods": rvc_rt["f0_methods"],
            "ffmpegAvailable": rvc_rt["ffmpeg_available"],
        },
    }


@app.get("/hardware")
def hardware(authorization: Optional[str] = Header(default=None)):
    verify_auth(authorization)
    rvc_rt = rvc_adapter.detect_runtime()
    cpu_usage_percent = None
    ram_used_gb = None
    ram_total_gb = None

    try:
        import psutil  # type: ignore

        cpu_usage_percent = round(psutil.cpu_percent(interval=0.05), 1)
        vm = psutil.virtual_memory()
        ram_total_gb = round(vm.total / (1024**3), 2)
        ram_used_gb = round((vm.total - vm.available) / (1024**3), 2)
    except Exception:
        pass

    return {
        "gpu_available": rvc_rt["gpu_available"],
        "gpu_name": rvc_rt["gpu_name"],
        "gpu_usage_percent": None,
        "vram_used_gb": rvc_rt["vram_used_gb"],
        "vram_total_gb": rvc_rt["vram_total_gb"],
        "cpu_usage_percent": cpu_usage_percent,
        "ram_used_gb": ram_used_gb,
        "ram_total_gb": ram_total_gb,
    }


@app.get("/engines")
def engines(authorization: Optional[str] = Header(default=None)):
    verify_auth(authorization)
    piper_rt = piper_adapter.detect_runtime()
    rvc_rt = rvc_adapter.detect_runtime()
    piper_voices = piper_adapter.list_voices()
    rvc_voices = rvc_adapter.list_voices()
    langs = [l["code"] for l in piper_adapter.get_discovered_languages()]

    piper_ready = bool(piper_rt["available"] and len(piper_voices) > 0)
    rvc_ready = bool(rvc_rt["available"] and len(rvc_voices) > 0)

    return {
        "engines": [
            {
                "id": "piper",
                "status": "online" if piper_ready else "uninstalled",
                "supportedLanguages": langs if langs else ["en", "hi", "es", "fr", "de", "it", "pt", "zh"],
                "discoveredVoiceCount": len(piper_voices),
                "runtimeAvailable": piper_rt["available"],
            },
            {"id": "openvoice", "status": "uninstalled"},
            {"id": "xtts", "status": "uninstalled"},
            {
                "id": "rvc",
                "status": "online" if rvc_ready else "uninstalled",
                "discoveredVoiceCount": len(rvc_voices),
                "runtimeAvailable": rvc_rt["available"],
            },
        ]
    }


@app.get("/voices")
def voices(authorization: Optional[str] = Header(default=None)):
    verify_auth(authorization)
    return {
        "voices": [*piper_adapter.list_voices(), *rvc_adapter.list_voices()],
        "languages": piper_adapter.get_discovered_languages(),
        "modelsDir": str(piper_adapter.models_dir),
        "rvcModelsDir": str(rvc_adapter.models_dir),
    }


@app.get("/voices/languages")
def voice_languages(authorization: Optional[str] = Header(default=None)):
    verify_auth(authorization)
    return {
        "languages": piper_adapter.get_discovered_languages(),
        "modelsDir": str(piper_adapter.models_dir),
    }


@app.post("/voices/rescan")
def rescan_voices(authorization: Optional[str] = Header(default=None)):
    verify_auth(authorization)
    piper_adapter.discover_voices()
    rvc_adapter.discover_models()
    return {
        "voices": [*piper_adapter.list_voices(), *rvc_adapter.list_voices()],
        "languages": piper_adapter.get_discovered_languages(),
        "modelsDir": str(piper_adapter.models_dir),
        "rvcModelsDir": str(rvc_adapter.models_dir),
    }


@app.get("/models")
def models(authorization: Optional[str] = Header(default=None)):
    verify_auth(authorization)
    piper_rt = piper_adapter.detect_runtime()
    rvc_rt = rvc_adapter.detect_runtime()
    discovered_piper = piper_adapter.list_voices()
    discovered_rvc = rvc_adapter.list_voices()

    has_piper = piper_rt["available"] and len(discovered_piper) > 0
    any_piper_loaded = any(v.get("loaded") for v in discovered_piper)
    has_rvc = rvc_rt["available"] and len(discovered_rvc) > 0
    any_rvc_loaded = any(v.get("loaded") for v in discovered_rvc)

    model_entries: List[Dict[str, Any]] = [
        {
            "id": "piper-v1-onnx",
            "installStatus": "installed" if has_piper else "not_installed",
            "downloadProgress": 100 if has_piper else 0,
            "loadStatus": "loaded" if any_piper_loaded else "unloaded",
            "supportedLanguages": [l["code"] for l in piper_adapter.get_discovered_languages()]
            or ["en", "hi", "es", "fr", "de", "it", "pt", "zh"],
            "compatibility": {
                "os": ["Linux", "macOS", "Windows"],
                "minVramGb": 0,
                "minRamGb": 2,
                "compatibleWithHost": "compatible" if piper_rt["available"] else "warning_cpu_only",
            },
        },
        {
            "id": "rvc-v2-rmvpe-core",
            "installStatus": "installed" if has_rvc else "not_installed",
            "downloadProgress": 100 if has_rvc else 0,
            "loadStatus": "loaded" if any_rvc_loaded else "unloaded",
            "compatibility": {
                "os": ["Linux", "Windows", "macOS"],
                "minVramGb": 4,
                "minRamGb": 8,
                "compatibleWithHost": (
                    "compatible"
                    if (rvc_rt["available"] and rvc_rt["gpu_available"])
                    else ("warning_cpu_only" if rvc_rt["available"] else "incompatible")
                ),
            },
        },
        {
            "id": "dsp-mastering-ffmpeg-pedalboard",
            "installStatus": "installed" if piper_rt["ffmpeg_available"] else "not_installed",
            "downloadProgress": 100 if piper_rt["ffmpeg_available"] else 0,
            "loadStatus": "loaded" if piper_rt["ffmpeg_available"] else "unloaded",
            "compatibility": {
                "os": ["Linux", "macOS", "Windows"],
                "minVramGb": 0,
                "minRamGb": 1,
                "compatibleWithHost": "compatible" if piper_rt["ffmpeg_available"] else "incompatible",
            },
        },
    ]

    for v in discovered_piper:
        model_entries.append(
            {
                "id": v["id"],
                "name": v["name"],
                "engine": "piper",
                "category": "TTS",
                "supportedLanguages": [v["language"]],
                "supportedFeatures": ["Real-Time ONNX TTS", "WAV Export", "MP3/FLAC via FFmpeg"],
                "sizeMb": v.get("fileSizeMb", 60),
                "installStatus": "installed",
                "downloadProgress": 100,
                "loadStatus": "loaded" if v.get("loaded") else "unloaded",
                "compatibility": {
                    "os": ["Linux", "macOS", "Windows"],
                    "minVramGb": 0,
                    "minRamGb": 2,
                    "compatibleWithHost": "compatible" if piper_rt["available"] else "incompatible",
                },
                "license": {
                    "spdx": "MIT",
                    "commercialUseAllowed": True,
                    "sourceUrl": "https://github.com/rhasspy/piper",
                    "notes": f"Installed Piper ONNX checkpoint ({v.get('locale', v['language'])}).",
                },
            }
        )

    for rv in discovered_rvc:
        model_entries.append(
            {
                "id": rv["id"],
                "name": rv["name"],
                "engine": "rvc",
                "category": "Voice Conversion",
                "supportedLanguages": ["en", "hi", "es", "fr", "de", "it", "pt", "ja", "ko", "zh"],
                "supportedFeatures": [
                    "Audio-to-Audio Conversion",
                    "RMVPE Pitch Tracking",
                    "FAISS Timbre Index" if rv.get("hasIndex") else "Checkpoint Only",
                ],
                "sizeMb": rv.get("fileSizeMb", 55),
                "installStatus": "installed",
                "downloadProgress": 100,
                "loadStatus": "loaded" if rv.get("loaded") else "unloaded",
                "compatibility": {
                    "os": ["Linux", "Windows", "macOS"],
                    "minVramGb": 4,
                    "minRamGb": 8,
                    "compatibleWithHost": (
                        "compatible"
                        if (rvc_rt["available"] and rvc_rt["gpu_available"])
                        else ("warning_cpu_only" if rvc_rt["available"] else "incompatible")
                    ),
                },
                "license": {
                    "spdx": "MIT",
                    "commercialUseAllowed": True,
                    "sourceUrl": "https://github.com/RVC-Project/Retrieval-based-Voice-Conversion-WebUI",
                    "notes": "Installed local RVC v2 (.pth) voice checkpoint. Verify speaker rights before commercial use.",
                },
            }
        )

    # Overlay active Piper download progress or installed catalog IDs
    with _download_lock:
        for dl_id, dl_state in _model_downloads.items():
            if not any(m.get("id") == dl_id for m in model_entries):
                model_entries.append({"id": dl_id, **dl_state})

    return {"models": model_entries}


@app.post("/models/{model_id}/{action}")
def model_action(model_id: str, action: str, authorization: Optional[str] = Header(default=None)):
    verify_auth(authorization)
    try:
        validate_safe_id(model_id, "modelId")
    except PiperError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)

    if action == "check_compatibility":
        piper_rt = piper_adapter.detect_runtime()
        rvc_rt = rvc_adapter.detect_runtime()
        return {
            "modelId": model_id,
            "action": action,
            "piperAvailable": piper_rt["available"],
            "rvcAvailable": rvc_rt["available"],
            "gpuAvailable": rvc_rt["gpu_available"],
            "gpuName": rvc_rt["gpu_name"],
            "ffmpegAvailable": piper_rt["ffmpeg_available"],
        }

    if action == "load":
        try:
            is_rvc_core = model_id in {"rvc-v2-rmvpe", "rvc-v2-rmvpe-core"}
            if is_rvc_core or model_id.startswith("rvc-"):
                if is_rvc_core:
                    rvc_list = rvc_adapter.discover_models()
                    if not rvc_list:
                        raise RvcError(404, f"No RVC .pth checkpoints found in {rvc_adapter.models_dir}.")
                    loaded = rvc_adapter.load_model(rvc_list[0].id)
                    return {"modelId": model_id, "loadedModelId": loaded.id, "status": "loaded"}
                loaded = rvc_adapter.load_model(model_id)
                return {"modelId": loaded.id, "status": "loaded"}

            if model_id == "piper-v1-onnx":
                voices_list = piper_adapter.discover_voices()
                if not voices_list:
                    raise PiperError(404, f"No Piper .onnx voice models found in {piper_adapter.models_dir}.")
                loaded = piper_adapter.load_voice(voices_list[0].id)
                return {"modelId": model_id, "loadedVoiceId": loaded.id, "status": "loaded"}

            loaded = piper_adapter.load_voice(model_id)
            return {"modelId": loaded.id, "status": "loaded"}
        except PiperError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.message)

    if action == "unload":
        if model_id in {"rvc-v2-rmvpe", "rvc-v2-rmvpe-core"} or model_id.startswith("rvc-"):
            unloaded = rvc_adapter.unload_model(model_id)
            return {"modelId": model_id, "unloaded": unloaded, "status": "unloaded"}
        unloaded = piper_adapter.unload_voice(model_id)
        return {"modelId": model_id, "unloaded": unloaded, "status": "unloaded"}

    if action == "install":
        spec = VERIFIED_PIPER_DOWNLOADS.get(model_id)
        if spec:
            stem = spec["stem"]
            onnx_path = (piper_adapter.models_dir / f"{stem}.onnx").resolve()
            json_path = (piper_adapter.models_dir / f"{stem}.onnx.json").resolve()
            if onnx_path.exists() and json_path.exists():
                piper_adapter.discover_voices()
                return {
                    "modelId": model_id,
                    "status": "installed",
                    "downloadProgress": 100,
                    "message": f"{stem}.onnx is already installed on the Python host.",
                }
            with _download_lock:
                _model_downloads[model_id] = {
                    "installStatus": "downloading",
                    "downloadProgress": 1,
                    "downloadedMb": 0.0,
                    "statusNote": f"Starting download for {stem}.onnx...",
                }
            executor.submit(_run_piper_download_worker, model_id, spec)
            return {
                "modelId": model_id,
                "status": "downloading",
                "downloadProgress": 1,
                "message": f"Started downloading {stem}.onnx ({spec['approx_mb']} MB) into {piper_adapter.models_dir}.",
            }
        raise HTTPException(
            status_code=422,
            detail=(
                f"Automatic download is only enabled for verified MIT Piper voices. For '{model_id}', place its weights in "
                f"'{rvc_adapter.models_dir}' (RVC) or your engine checkpoint folder and click Refresh."
            ),
        )

    if action == "remove":
        spec = VERIFIED_PIPER_DOWNLOADS.get(model_id)
        if spec:
            stem = spec["stem"]
            base_dir = piper_adapter.models_dir.resolve()
            removed_any = False
            for fname in (f"{stem}.onnx", f"{stem}.onnx.json"):
                target = (base_dir / fname).resolve()
                if target.parent == base_dir and target.exists():
                    target.unlink()
                    removed_any = True
            piper_adapter.unload_voice(model_id)
            piper_adapter.discover_voices()
            with _download_lock:
                _model_downloads.pop(model_id, None)
            return {
                "modelId": model_id,
                "removed": removed_any,
                "status": "not_installed",
                "message": f"Removed {stem} from {piper_adapter.models_dir}.",
            }
        raise HTTPException(
            status_code=422,
            detail=f"Remove '{model_id}' directly from your Python host models directory and click Refresh.",
        )

    raise HTTPException(
        status_code=422,
        detail=(
            f"Unsupported model action '{action}'."
        ),
    )


@app.post("/tts/generate")
def tts_generate(payload: TtsRequest, authorization: Optional[str] = Header(default=None)):
    verify_auth(authorization)

    if payload.engine != "piper":
        raise HTTPException(
            status_code=501,
            detail=f"Engine '{payload.engine}' weights are not installed on this Python host. Use 'piper' for local ONNX synthesis.",
        )

    job_id = payload.jobId or f"job_piper_{uuid.uuid4().hex[:12]}"
    try:
        validate_safe_id(job_id, "jobId")
        options = _build_piper_options(payload)
        _validate_piper_preflight(options)
    except PiperError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)

    job, cancel_event = job_manager.create(job_id, kind="tts", stage="Queued for Piper ONNX synthesis")
    executor.submit(_run_piper_job_worker, job_id, options, cancel_event)
    return job


@app.post("/tts/preview")
def tts_preview(payload: TtsPreviewRequest, authorization: Optional[str] = Header(default=None)):
    verify_auth(authorization)

    if payload.engine != "piper":
        raise HTTPException(
            status_code=501,
            detail=f"Preview for engine '{payload.engine}' is not installed on this Python host.",
        )

    options = PiperSynthesisOptions(
        text=payload.text.strip()[:320],
        voice_id=payload.voiceId,
        language=payload.language,
        speaking_speed=payload.speakingSpeed,
        pitch=payload.pitch,
        speaker_id=payload.speakerId,
        output_format="wav",
    )

    try:
        _validate_piper_preflight(options)
        result = piper_adapter.synthesize(options)
    except PiperError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)

    now = _utc_now()
    return {
        "id": f"job_prev_{uuid.uuid4().hex[:10]}",
        "kind": "tts",
        "status": "completed",
        "progress": 100,
        "stage": f"Preview ready ({result.duration_sec}s · {result.sample_rate / 1000:.1f} kHz WAV)",
        "createdAt": now,
        "updatedAt": now,
        "outputUrl": f"/audio/{result.audio_id}",
        "outputFormat": result.output_format,
        "durationSec": result.duration_sec,
        "sampleRate": result.sample_rate,
        "engineUsed": "piper",
        "voiceName": result.voice_name,
    }


@app.post("/voice/convert")
async def voice_convert(
    audio: UploadFile = File(...),
    targetVoiceId: str = Form(...),
    jobId: Optional[str] = Form(default=None),
    engine: str = Form(default="rvc"),
    pitch: float = Form(default=0.0),
    f0Method: str = Form(default="rmvpe"),
    indexRate: float = Form(default=0.75),
    filterRadius: int = Form(default=3),
    rmsMixRate: float = Form(default=0.25),
    protect: float = Form(default=0.33),
    outputFormat: str = Form(default="wav"),
    sampleRate: int = Form(default=48000),
    resample48k: bool = Form(default=True),
    noiseReduction: bool = Form(default=False),
    normalizeOut: bool = Form(default=True),
    targetLufs: float = Form(default=-16.0),
    consentConfirmed: bool = Form(default=False),
    authorization: Optional[str] = Header(default=None),
):
    verify_auth(authorization)

    if engine != "rvc":
        raise HTTPException(
            status_code=501,
            detail=f"Conversion engine '{engine}' is not installed on this Python host. Select RVC v2 with installed .pth weights.",
        )

    resolved_job_id = jobId or f"job_rvc_{uuid.uuid4().hex[:12]}"
    try:
        validate_safe_id(resolved_job_id, "jobId")
        raw_bytes = await audio.read()
        source_path = rvc_adapter.save_uploaded_audio(audio.filename or "source.wav", raw_bytes)

        options = RvcConversionOptions(
            source_path=source_path,
            target_voice_id=targetVoiceId,
            pitch_shift=max(-12.0, min(12.0, float(pitch))),
            f0_method=f0Method.lower().strip(),
            index_rate=max(0.0, min(1.0, float(indexRate))),
            filter_radius=max(0, min(7, int(filterRadius))),
            rms_mix_rate=max(0.0, min(1.0, float(rmsMixRate))),
            protect=max(0.0, min(0.5, float(protect))),
            output_format=outputFormat.lower().strip(),
            sample_rate=48000 if int(sampleRate) >= 48000 else 44100,
            resample_48k=bool(resample48k),
            noise_reduction=bool(noiseReduction),
            normalize_output=bool(normalizeOut),
            target_lufs=max(-24.0, min(-10.0, float(targetLufs))),
            consent_confirmed=bool(consentConfirmed),
        )
        rvc_adapter.validate_preflight(options)
    except PiperError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)

    job, cancel_event = job_manager.create(resolved_job_id, kind="conversion", stage="Queued for RVC v2 voice conversion")
    executor.submit(_run_rvc_job_worker, resolved_job_id, options, cancel_event)
    return job


@app.get("/emotion/adapters")
def emotion_adapters(authorization: Optional[str] = Header(default=None)):
    verify_auth(authorization)
    return {"adapters": emotion_adapter.list_adapters()}


@app.post("/emotion/apply")
def emotion_apply(payload: Dict[str, Any], authorization: Optional[str] = Header(default=None)):
    verify_auth(authorization)
    try:
        return emotion_adapter.process_request(payload)
    except EmotionEngineError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)


def _clamp_float(val: Any, lo: float, hi: float, default: float) -> float:
    try:
        n = float(val)
        if n != n:
            return default
        return max(lo, min(hi, n))
    except (TypeError, ValueError):
        return default


def _build_ffmpeg_dsp_filters(voice_controls: Dict[str, Any], effects: List[Dict[str, Any]]) -> List[str]:
    """Builds a safe, strictly parameterized FFmpeg audio filter chain from studio controls & effects."""
    filters: List[str] = []
    fx_map = {
        str(e.get("id", "")): e
        for e in effects
        if isinstance(e, dict) and e.get("enabled") is True
    }

    bass = _clamp_float(voice_controls.get("bass"), -12.0, 12.0, 0.0)
    treble = _clamp_float(voice_controls.get("treble"), -12.0, 12.0, 0.0)
    if abs(bass) >= 0.25:
        filters.append(f"bass=g={bass:.2f}:f=180")
    if abs(treble) >= 0.25:
        filters.append(f"treble=g={treble:.2f}:f=7800")

    if "noise_reduction" in fx_map:
        nr = _clamp_float(fx_map["noise_reduction"].get("intensity"), 0.0, 100.0, 40.0)
        nf = -20.0 - (nr / 100.0) * 30.0
        filters.append(f"afftdn=nf={nf:.1f}")

    if "deesser" in fx_map:
        ds = _clamp_float(fx_map["deesser"].get("intensity"), 0.0, 100.0, 45.0)
        gain = -(ds / 100.0) * 7.5
        filters.append(f"equalizer=f=6800:t=q:w=2.4:g={gain:.2f}")

    if "telephone" in fx_map:
        filters.append("highpass=f=320,lowpass=f=3200")
    elif "walkie_talkie" in fx_map:
        filters.append("highpass=f=450,lowpass=f=2800")
    elif "radio" in fx_map:
        filters.append("highpass=f=180,lowpass=f=5200")

    if "compression" in fx_map:
        comp = _clamp_float(fx_map["compression"].get("intensity"), 0.0, 100.0, 50.0)
        ratio = 2.0 + (comp / 100.0) * 6.0
        filters.append(f"acompressor=threshold=-18dB:ratio={ratio:.2f}:attack=5:release=120")

    if "echo" in fx_map or "delay" in fx_map:
        fx = fx_map.get("echo") or fx_map.get("delay") or {}
        wet = _clamp_float(fx.get("intensity"), 0.0, 100.0, 35.0) / 100.0
        delay_ms = 220 if "echo" in fx_map else 130
        decay = round(max(0.1, min(0.6, wet * 0.55)), 2)
        filters.append(f"aecho=0.8:0.85:{delay_ms}:{decay}")

    if "limiter" in fx_map:
        filters.append("alimiter=limit=0.92")

    return filters


def _run_ffmpeg_audio_chain(
    source_path: Path,
    filters: List[str],
    output_format: str,
    sample_rate: int,
) -> tuple[str, float, int]:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise HTTPException(
            status_code=503,
            detail="FFmpeg is not installed on the Python host. Install FFmpeg to run server-side DSP and mastering.",
        )

    fmt = output_format.lower().strip()
    if fmt not in {"wav", "mp3", "flac"}:
        raise HTTPException(status_code=400, detail="Unsupported export format. Choose wav, mp3, or flac.")
    sr = 48000 if int(sample_rate) >= 48000 else 44100

    audio_id = f"dsp_{uuid.uuid4().hex[:14]}"
    out_path = (piper_adapter.output_dir / f"{audio_id}.{fmt}").resolve()
    if out_path.parent != piper_adapter.output_dir.resolve():
        raise HTTPException(status_code=400, detail="Invalid output path.")

    cmd: List[str] = [ffmpeg_bin, "-y", "-i", str(source_path)]
    if filters:
        cmd.extend(["-af", ",".join(filters)])
    cmd.extend(["-ar", str(sr)])
    if fmt == "mp3":
        cmd.extend(["-codec:a", "libmp3lame", "-b:a", "320k"])
    elif fmt == "flac":
        cmd.extend(["-codec:a", "flac"])
    else:
        cmd.extend(["-codec:a", "pcm_s16le"])
    cmd.append(str(out_path))

    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=60, check=False)
    if proc.returncode != 0 or not out_path.exists():
        raise HTTPException(status_code=500, detail="FFmpeg audio processing failed on Python host.")

    duration_sec = 0.0
    if fmt == "wav":
        try:
            with wave.open(str(out_path), "rb") as wf:
                frames = wf.getnframes()
                rate = wf.getframerate() or sr
                duration_sec = round(frames / float(rate), 2)
        except Exception:
            duration_sec = 0.0

    return audio_id, duration_sec, sr


@app.post("/audio/effects")
async def audio_effects(
    audio: UploadFile = File(...),
    jobId: Optional[str] = Form(default=None),
    voiceControlsJson: str = Form(default="{}"),
    effectsJson: str = Form(default="[]"),
    outputFormat: str = Form(default="wav"),
    sampleRate: int = Form(default=48000),
    authorization: Optional[str] = Header(default=None),
):
    verify_auth(authorization)
    resolved_job_id = jobId or f"job_fx_{uuid.uuid4().hex[:12]}"
    try:
        validate_safe_id(resolved_job_id, "jobId")
        raw_bytes = await audio.read()
        source_path = rvc_adapter.save_uploaded_audio(audio.filename or "source.wav", raw_bytes)
        voice_controls = json.loads(voiceControlsJson) if voiceControlsJson else {}
        effects = json.loads(effectsJson) if effectsJson else []
        if not isinstance(voice_controls, dict) or not isinstance(effects, list):
            raise HTTPException(status_code=400, detail="Invalid DSP parameter payload.")
    except PiperError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)
    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="Malformed DSP JSON configuration.")

    try:
        filters = _build_ffmpeg_dsp_filters(voice_controls, effects)
        audio_id, duration_sec, sr = _run_ffmpeg_audio_chain(source_path, filters, outputFormat, sampleRate)
    finally:
        try:
            source_path.unlink(missing_ok=True)
        except Exception:
            pass

    now = _utc_now()
    return {
        "id": resolved_job_id,
        "kind": "effects",
        "status": "completed",
        "progress": 100,
        "stage": f"FFmpeg DSP chain applied ({len(filters)} active filter(s))",
        "createdAt": now,
        "updatedAt": now,
        "outputUrl": f"/audio/{audio_id}",
        "outputFormat": outputFormat.lower().strip(),
        "durationSec": duration_sec,
        "sampleRate": sr,
        "engineUsed": "dsp",
    }


@app.post("/audio/master")
async def audio_master(
    audio: UploadFile = File(...),
    jobId: Optional[str] = Form(default=None),
    outputFormat: str = Form(default="wav"),
    sampleRate: int = Form(default=48000),
    loudnessNormalization: bool = Form(default=True),
    targetLufs: float = Form(default=-16.0),
    peakLimiting: bool = Form(default=True),
    ceilingDb: float = Form(default=-1.0),
    authorization: Optional[str] = Header(default=None),
):
    verify_auth(authorization)
    resolved_job_id = jobId or f"job_mst_{uuid.uuid4().hex[:12]}"
    try:
        validate_safe_id(resolved_job_id, "jobId")
        raw_bytes = await audio.read()
        source_path = rvc_adapter.save_uploaded_audio(audio.filename or "source.wav", raw_bytes)
    except PiperError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)

    lufs = _clamp_float(targetLufs, -24.0, -10.0, -16.0)
    ceiling = _clamp_float(ceilingDb, -6.0, 0.0, -1.0)
    filters: List[str] = []
    if loudnessNormalization:
        filters.append(f"loudnorm=I={lufs:.1f}:TP={ceiling:.1f}:LRA=11")
    if peakLimiting:
        linear_limit = max(0.5, min(1.0, 10 ** (ceiling / 20.0)))
        filters.append(f"alimiter=limit={linear_limit:.3f}")

    try:
        audio_id, duration_sec, sr = _run_ffmpeg_audio_chain(source_path, filters, outputFormat, sampleRate)
    finally:
        try:
            source_path.unlink(missing_ok=True)
        except Exception:
            pass

    now = _utc_now()
    return {
        "id": resolved_job_id,
        "kind": "master",
        "status": "completed",
        "progress": 100,
        "stage": f"Mastered to {lufs:.1f} LUFS ({outputFormat.upper()} · {sr / 1000:.1f} kHz)",
        "createdAt": now,
        "updatedAt": now,
        "outputUrl": f"/audio/{audio_id}",
        "outputFormat": outputFormat.lower().strip(),
        "durationSec": duration_sec,
        "sampleRate": sr,
        "engineUsed": "dsp",
    }


@app.get("/jobs/{job_id}")
def get_job(job_id: str, authorization: Optional[str] = Header(default=None)):
    verify_auth(authorization)
    try:
        validate_safe_id(job_id, "jobId")
    except PiperError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)

    job = job_manager.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found on Python engine.")
    return job


@app.post("/jobs/{job_id}/cancel")
def cancel_job(job_id: str, authorization: Optional[str] = Header(default=None)):
    verify_auth(authorization)
    try:
        validate_safe_id(job_id, "jobId")
    except PiperError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)

    cancelled = job_manager.cancel(job_id)
    return {"cancelled": cancelled, "jobId": job_id}


@app.get("/audio/{audio_id}")
def get_audio(audio_id: str, authorization: Optional[str] = Header(default=None)):
    verify_auth(authorization)
    try:
        resolved = piper_adapter.resolve_output_file(audio_id) or rvc_adapter.resolve_output_file(audio_id)
    except PiperError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)

    if not resolved:
        raise HTTPException(status_code=404, detail="Generated audio file not found or expired.")

    file_path, fmt, media_type = resolved
    return FileResponse(
        path=str(file_path),
        media_type=media_type,
        filename=f"{audio_id}.{fmt}",
    )
