"""
VoiceForge AI — Expressive Emotion Engine Adapter & Compatibility Validator

Provides honest model compatibility validation, primary/secondary emotion
prosody blending, expressive conditioning translation, and local runtime
detection for XTTS v2 and OpenVoice v2.

CRITICAL HONESTY RULE:
Unsupported models (such as Piper ONNX neutral VITS models or RVC v2 audio
identity converters) NEVER pretend to generate natural human emotions.
"""

from __future__ import annotations

import importlib.util
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional


class EmotionEngineError(Exception):
    def __init__(self, status_code: int, message: str, *, compatibility: Optional[Dict[str, Any]] = None):
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.compatibility = compatibility


VALID_CURVES = {"smooth", "linear", "dramatic", "stepped"}

EMOTION_ALIASES: Dict[str, str] = {
    "fearful": "fear",
    "scared": "fear",
    "broadcast": "professional_broadcasting",
    "broadcasting": "professional_broadcasting",
    "professional_broadcast": "professional_broadcasting",
}

CORE_EMOTION_PROFILES: Dict[str, Dict[str, Any]] = {
    "happy": {
        "label": "Happy",
        "category": "Positive",
        "openvoice_style": "cheerful",
        "prosody": {"pitchContour": 18, "speakingRate": 1.08, "vocalEnergy": 76, "pauseDensity": 25, "intonationVariance": 74, "wordEmphasis": 65},
    },
    "sad": {
        "label": "Sad",
        "category": "Negative",
        "openvoice_style": "sad",
        "prosody": {"pitchContour": -18, "speakingRate": 0.84, "vocalEnergy": 34, "pauseDensity": 68, "intonationVariance": 36, "wordEmphasis": 40},
    },
    "angry": {
        "label": "Angry",
        "category": "Negative",
        "openvoice_style": "angry",
        "prosody": {"pitchContour": 14, "speakingRate": 1.12, "vocalEnergy": 94, "pauseDensity": 22, "intonationVariance": 78, "wordEmphasis": 92},
    },
    "fear": {
        "label": "Fear",
        "category": "Negative",
        "openvoice_style": "terrified",
        "prosody": {"pitchContour": 20, "speakingRate": 1.14, "vocalEnergy": 62, "pauseDensity": 52, "intonationVariance": 82, "wordEmphasis": 66},
    },
    "horror": {
        "label": "Horror",
        "category": "Cinematic",
        "openvoice_style": "whispering",
        "prosody": {"pitchContour": -24, "speakingRate": 0.80, "vocalEnergy": 42, "pauseDensity": 80, "intonationVariance": 54, "wordEmphasis": 72},
    },
    "romantic": {
        "label": "Romantic",
        "category": "Positive",
        "openvoice_style": "friendly",
        "prosody": {"pitchContour": -6, "speakingRate": 0.88, "vocalEnergy": 46, "pauseDensity": 54, "intonationVariance": 62, "wordEmphasis": 48},
    },
    "emotional": {
        "label": "Emotional",
        "category": "Cinematic",
        "openvoice_style": "sad",
        "prosody": {"pitchContour": -4, "speakingRate": 0.88, "vocalEnergy": 64, "pauseDensity": 60, "intonationVariance": 74, "wordEmphasis": 76},
    },
    "dramatic": {
        "label": "Dramatic",
        "category": "Cinematic",
        "openvoice_style": "excited",
        "prosody": {"pitchContour": -6, "speakingRate": 0.90, "vocalEnergy": 80, "pauseDensity": 58, "intonationVariance": 76, "wordEmphasis": 86},
    },
    "calm": {
        "label": "Calm",
        "category": "Other",
        "openvoice_style": "default",
        "prosody": {"pitchContour": -6, "speakingRate": 0.88, "vocalEnergy": 42, "pauseDensity": 58, "intonationVariance": 36, "wordEmphasis": 38},
    },
    "excited": {
        "label": "Excited",
        "category": "Positive",
        "openvoice_style": "excited",
        "prosody": {"pitchContour": 28, "speakingRate": 1.18, "vocalEnergy": 92, "pauseDensity": 18, "intonationVariance": 88, "wordEmphasis": 84},
    },
    "professional_broadcasting": {
        "label": "Professional Broadcasting",
        "category": "Professional",
        "openvoice_style": "default",
        "prosody": {"pitchContour": 2, "speakingRate": 1.02, "vocalEnergy": 74, "pauseDensity": 36, "intonationVariance": 54, "wordEmphasis": 70},
    },
}

EXTENDED_EMOTION_IDS = {
    "joyful",
    "confident",
    "playful",
    "hopeful",
    "enthusiastic",
    "frustrated",
    "disappointed",
    "crying",
    "nervous",
    "lonely",
    "suspense",
    "mysterious",
    "villain",
    "heroic",
    "shocking",
    "news_broadcasting",
    "professional_narration",
    "documentary",
    "radio_jockey",
    "podcast",
    "audiobook",
    "advertisement",
    "educational",
    "motivational_speech",
    "relaxed",
    "whispering",
    "sleepy",
    "sarcastic",
    "serious",
    "surprised",
}


def normalize_emotion_id(raw_id: Optional[str]) -> str:
    if not raw_id or not isinstance(raw_id, str):
        return ""
    cleaned = raw_id.strip().lower()
    return EMOTION_ALIASES.get(cleaned, cleaned)


def is_known_emotion(raw_id: Optional[str]) -> bool:
    norm = normalize_emotion_id(raw_id)
    return norm in CORE_EMOTION_PROFILES or norm in EXTENDED_EMOTION_IDS


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


@dataclass
class ValidatedEmotionPayload:
    engine: str
    text: str
    primary_emotion: str
    secondary_emotion: str
    primary_intensity: float
    secondary_intensity: float
    emotion_blend: float
    transition_curve: str
    consistency: float
    prosody: Dict[str, float]


class ExpressiveEmotionAdapter:
    def __init__(
        self,
        xtts_models_dir: Optional[Path] = None,
        openvoice_models_dir: Optional[Path] = None,
    ):
        base_dir = Path(__file__).resolve().parent
        self.xtts_models_dir = (
            xtts_models_dir
            or Path(os.environ.get("XTTS_MODELS_DIR", str(base_dir / "models" / "xtts"))).resolve()
        )
        self.openvoice_models_dir = (
            openvoice_models_dir
            or Path(os.environ.get("OPENVOICE_MODELS_DIR", str(base_dir / "models" / "openvoice"))).resolve()
        )

    def detect_runtimes(self) -> Dict[str, Dict[str, Any]]:
        xtts_pkg = importlib.util.find_spec("TTS") is not None
        xtts_weights = self.xtts_models_dir.exists() and any(self.xtts_models_dir.rglob("*.pth"))

        openvoice_pkg = importlib.util.find_spec("openvoice") is not None
        openvoice_weights = self.openvoice_models_dir.exists() and any(
            self.openvoice_models_dir.rglob("*.pth")
        )

        return {
            "xtts": {
                "packageInstalled": xtts_pkg,
                "weightsInstalled": xtts_weights,
                "available": bool(xtts_pkg and xtts_weights),
                "modelsDir": str(self.xtts_models_dir),
            },
            "openvoice": {
                "packageInstalled": openvoice_pkg,
                "weightsInstalled": openvoice_weights,
                "available": bool(openvoice_pkg and openvoice_weights),
                "modelsDir": str(self.openvoice_models_dir),
            },
        }

    def list_adapters(self) -> List[Dict[str, Any]]:
        runtimes = self.detect_runtimes()
        return [
            {
                "engineId": "xtts",
                "adapterName": "XTTS v2 Multilingual Expressive Adapter",
                "supportLevel": "native_expressive",
                "supportsNaturalEmotion": True,
                "supportsEmotionBlending": True,
                "supportsProsodyControls": True,
                "available": runtimes["xtts"]["available"],
                "runtimeStatus": "online" if runtimes["xtts"]["available"] else "uninstalled",
                "modelsDir": runtimes["xtts"]["modelsDir"],
            },
            {
                "engineId": "openvoice",
                "adapterName": "OpenVoice v2 Style & Tone Color Adapter",
                "supportLevel": "native_expressive",
                "supportsNaturalEmotion": True,
                "supportsEmotionBlending": True,
                "supportsProsodyControls": True,
                "available": runtimes["openvoice"]["available"],
                "runtimeStatus": "online" if runtimes["openvoice"]["available"] else "uninstalled",
                "modelsDir": runtimes["openvoice"]["modelsDir"],
            },
            {
                "engineId": "piper",
                "adapterName": "Piper ONNX (Neutral VITS — No Natural Emotion)",
                "supportLevel": "unsupported_natural_emotion",
                "supportsNaturalEmotion": False,
                "supportsEmotionBlending": False,
                "supportsProsodyControls": False,
                "available": False,
                "runtimeStatus": "offline",
                "honestyWarning": (
                    "Piper TTS (ONNX) cannot generate natural emotional acting. "
                    "Use an expressive model (VoiceForge Neural Cloud, XTTS v2, or OpenVoice v2)."
                ),
            },
            {
                "engineId": "rvc",
                "adapterName": "RVC v2 Voice Converter (Source Emotion Only)",
                "supportLevel": "source_preserved_only",
                "supportsNaturalEmotion": False,
                "supportsEmotionBlending": False,
                "supportsProsodyControls": False,
                "available": False,
                "runtimeStatus": "offline",
                "honestyWarning": (
                    "RVC v2 preserves emotion from source recordings rather than synthesizing emotions from text."
                ),
            },
        ]

    def check_compatibility(self, engine: str) -> Dict[str, Any]:
        eng = (engine or "").strip().lower()
        if eng in {"xtts", "openvoice"}:
            runtimes = self.detect_runtimes()
            return {
                "compatible": True,
                "supportLevel": "native_expressive",
                "engineId": eng,
                "available": runtimes[eng]["available"],
                "recommendedEngines": ["cloud_neural", "xtts", "openvoice"],
            }
        if eng == "piper":
            return {
                "compatible": False,
                "supportLevel": "unsupported_natural_emotion",
                "engineId": "piper",
                "available": False,
                "reason": (
                    "Piper TTS (ONNX) does not support natural emotion synthesis. "
                    "VoiceForge refuses to pretend neutral Piper ONNX models generate natural emotions; "
                    "switch to VoiceForge Neural Cloud, XTTS v2, or OpenVoice v2."
                ),
                "recommendedEngines": ["cloud_neural", "xtts", "openvoice"],
            }
        if eng == "rvc":
            return {
                "compatible": False,
                "supportLevel": "source_preserved_only",
                "engineId": "rvc",
                "available": False,
                "reason": (
                    "RVC v2 is an Audio-to-Audio voice converter that preserves source recording emotion "
                    "and does not synthesize new emotions from text."
                ),
                "recommendedEngines": ["cloud_neural", "xtts", "openvoice"],
            }
        raise EmotionEngineError(400, f"Unsupported or unknown engine '{engine}'.")

    def validate_payload(self, body: Dict[str, Any]) -> ValidatedEmotionPayload:
        engine = str(body.get("engine") or "").strip().lower()
        if engine not in {"piper", "xtts", "openvoice", "rvc"}:
            raise EmotionEngineError(400, f"Invalid Python engine '{engine}'.")

        text = str(body.get("text") or "").strip()
        if not text:
            raise EmotionEngineError(400, "Audition text is required for emotion processing.")
        if len(text) > 2000:
            raise EmotionEngineError(400, "Audition text exceeds 2,000 character limit.")

        emo = body.get("emotion")
        if not isinstance(emo, dict):
            raise EmotionEngineError(400, "Emotion configuration payload is required.")

        primary = normalize_emotion_id(emo.get("primaryEmotion"))
        if not is_known_emotion(primary):
            raise EmotionEngineError(400, f"Unknown primary emotion '{emo.get('primaryEmotion')}'.")

        raw_secondary = emo.get("secondaryEmotion")
        secondary = normalize_emotion_id(raw_secondary) if raw_secondary else primary
        if not is_known_emotion(secondary):
            raise EmotionEngineError(400, f"Unknown secondary emotion '{raw_secondary}'.")

        def parse_bound(val: Any, lo: float, hi: float, label: str, default: float) -> float:
            if val is None:
                return default
            try:
                num = float(val)
            except (TypeError, ValueError):
                raise EmotionEngineError(400, f"{label} must be a valid number.")
            if num < lo or num > hi:
                raise EmotionEngineError(400, f"{label} must be between {lo} and {hi}.")
            return num

        p_int = parse_bound(emo.get("primaryIntensity"), 0, 100, "primaryIntensity", 65.0)
        s_int = parse_bound(emo.get("secondaryIntensity"), 0, 100, "secondaryIntensity", 20.0)
        blend = parse_bound(emo.get("emotionBlend"), 0, 100, "emotionBlend", 25.0)
        consistency = parse_bound(emo.get("consistency"), 0, 100, "consistency", 80.0)

        curve = str(emo.get("transitionCurve") or "smooth").strip().lower()
        if curve not in VALID_CURVES:
            raise EmotionEngineError(400, "transitionCurve must be one of: smooth, linear, dramatic, stepped.")

        raw_prosody = emo.get("prosody") or {}
        if not isinstance(raw_prosody, dict):
            raise EmotionEngineError(400, "prosody must be an object.")

        blended = self.blend_prosody(primary, secondary, p_int, s_int, blend)
        prosody = {
            "pitchContour": parse_bound(raw_prosody.get("pitchContour"), -50, 50, "pitchContour", blended["pitchContour"]),
            "speakingRate": parse_bound(raw_prosody.get("speakingRate"), 0.5, 2.0, "speakingRate", blended["speakingRate"]),
            "vocalEnergy": parse_bound(raw_prosody.get("vocalEnergy"), 0, 100, "vocalEnergy", blended["vocalEnergy"]),
            "pauseDensity": parse_bound(raw_prosody.get("pauseDensity"), 0, 100, "pauseDensity", blended["pauseDensity"]),
            "intonationVariance": parse_bound(raw_prosody.get("intonationVariance"), 0, 100, "intonationVariance", blended["intonationVariance"]),
            "wordEmphasis": parse_bound(raw_prosody.get("wordEmphasis"), 0, 100, "wordEmphasis", blended["wordEmphasis"]),
        }

        return ValidatedEmotionPayload(
            engine=engine,
            text=text,
            primary_emotion=primary,
            secondary_emotion=secondary,
            primary_intensity=p_int,
            secondary_intensity=s_int,
            emotion_blend=blend,
            transition_curve=curve,
            consistency=consistency,
            prosody=prosody,
        )

    def blend_prosody(
        self,
        primary_id: str,
        secondary_id: str,
        primary_intensity: float,
        secondary_intensity: float,
        emotion_blend: float,
    ) -> Dict[str, float]:
        neutral = {
            "pitchContour": 0.0,
            "speakingRate": 1.0,
            "vocalEnergy": 55.0,
            "pauseDensity": 40.0,
            "intonationVariance": 50.0,
            "wordEmphasis": 55.0,
        }
        p_def = CORE_EMOTION_PROFILES.get(normalize_emotion_id(primary_id), {}).get("prosody", neutral)
        s_def = CORE_EMOTION_PROFILES.get(normalize_emotion_id(secondary_id), {}).get("prosody", p_def)

        p_weight = _clamp(primary_intensity, 0.0, 100.0) / 100.0
        s_weight = (_clamp(emotion_blend, 0.0, 100.0) / 100.0) * (_clamp(secondary_intensity, 0.0, 100.0) / 100.0)
        total = max(0.01, p_weight + s_weight)
        strength = min(1.0, p_weight + s_weight * 0.5)

        out: Dict[str, float] = {}
        for key, n_val in neutral.items():
            weighted = (p_def[key] * p_weight + s_def[key] * s_weight) / total
            mixed = n_val + (weighted - n_val) * strength
            if key == "speakingRate":
                out[key] = round(_clamp(mixed, 0.5, 1.8), 2)
            elif key == "pitchContour":
                out[key] = round(_clamp(mixed, -50.0, 50.0))
            else:
                out[key] = round(_clamp(mixed, 0.0, 100.0))
        return out

    def process_request(self, body: Dict[str, Any]) -> Dict[str, Any]:
        validated = self.validate_payload(body)
        compat = self.check_compatibility(validated.engine)
        if not compat["compatible"]:
            raise EmotionEngineError(422, compat["reason"], compatibility=compat)

        runtimes = self.detect_runtimes()
        rt = runtimes[validated.engine]
        if not rt["available"]:
            if validated.engine == "xtts":
                raise EmotionEngineError(
                    503,
                    (
                        f"XTTS v2 expressive runtime or checkpoint weights are not installed on this Python host "
                        f"(checked TTS package={rt['packageInstalled']}, weights in {rt['modelsDir']}). "
                        f"Install Coqui TTS + XTTS v2 weights or use VoiceForge Neural Cloud."
                    ),
                    compatibility=compat,
                )
            raise EmotionEngineError(
                503,
                (
                    f"OpenVoice v2 expressive runtime or checkpoints are not installed on this Python host "
                    f"(checked openvoice package={rt['packageInstalled']}, weights in {rt['modelsDir']}). "
                    f"Install OpenVoice v2 weights or use VoiceForge Neural Cloud."
                ),
                compatibility=compat,
            )

        raise EmotionEngineError(
            501,
            f"Expressive adapter '{validated.engine}' runtime detected; wire your checkpoint inference weights inside emotion_adapter.py.",
            compatibility=compat,
        )
