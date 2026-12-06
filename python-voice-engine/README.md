# VoiceForge AI — Companion Python FastAPI Voice Engine (Piper TTS + RVC v2)

Run this service on your local machine or dedicated GPU server to power:
- **Piper TTS** (ONNX Runtime) with automatic `.onnx` + `.onnx.json` voice & language discovery
- **RVC v2 Voice Conversion** (Audio-to-Audio) with automatic `.pth` + `.index` checkpoint discovery, RMVPE/FCPE/Harvest pitch tracking, GPU/VRAM telemetry, live progress, and WAV/MP3/FLAC export

## 1. Install Dependencies

```bash
cd python-voice-engine
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
# For RVC v2 GPU voice conversion:
pip install torch rvc-python faiss-cpu
```

Install **FFmpeg** on your system `PATH` for MP3/FLAC export, non-WAV source ingestion, noise reduction, and LUFS loudness normalization.

## 2. Place Voice Models on Disk

- **Piper TTS**: place `.onnx` + `.onnx.json` pairs in `python-voice-engine/models/piper/` (or set `PIPER_MODELS_DIR`).
- **RVC v2**: place `.pth` checkpoints (and optional companion `.index` FAISS files) in `python-voice-engine/models/rvc/` (or set `RVC_MODELS_DIR`).

## 3. Start the FastAPI Server

```bash
export PIPER_MODELS_DIR="$(pwd)/models/piper"
export RVC_MODELS_DIR="$(pwd)/models/rvc"
export VOICE_ENGINE_API_KEY="optional-shared-secret"
uvicorn main:app --host 0.0.0.0 --port 8000
```

Then set `VOICE_ENGINE_BASE_URL="http://127.0.0.1:8000"` (and matching `VOICE_ENGINE_API_KEY` if enabled) on your Node.js VoiceForge server.
