import { ENGINE_CATALOG } from './catalog';
import { buildExpressiveStyleDirective, computeBlendedEmotionProsody } from './emotionEngine';
import type {
  AudioFormat,
  EmotionConfig,
  EngineId,
  GenderTransformMode,
  VoiceModelInfo,
  VoicePreset,
} from './types';

export const MAX_SCRIPT_LENGTH = 20000;
export const MAX_UPLOAD_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB
export const ALLOWED_AUDIO_EXTENSIONS = new Set(['.wav', '.mp3', '.flac', '.m4a']);
export const ALLOWED_AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/flac',
  'audio/x-flac',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
]);

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export function countWordsAndChars(text: string): { characters: number; words: number; estimatedDurationSec: number } {
  const characters = text.length;
  const trimmed = text.trim();
  const words = trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
  // Average studio narration ~145 WPM
  const estimatedDurationSec = words === 0 ? 0 : Math.round((words / 145) * 60 * 10) / 10;
  return { characters, words, estimatedDurationSec };
}

export function clampNumber(value: number, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || Number.isNaN(value) || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

export function isValidDocumentId(id: string): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_\-]+$/.test(id);
}

export function isValidLanguageCode(code: string): boolean {
  return typeof code === 'string' && /^[a-z]{2,3}(-[A-Z]{2})?$/.test(code.trim());
}

/**
 * Rewrites Python FastAPI relative audio URLs (`/audio/<id>`) into the Node.js
 * server streaming proxy path (`/api/engine/audio/<id>`) while rejecting unsafe IDs.
 */
export function rewriteEngineAudioUrl(url: string | undefined): string | undefined {
  if (!url || typeof url !== 'string') return url;
  const match = url.match(/^\/audio\/([a-zA-Z0-9_\-]+)$/);
  if (match && isValidDocumentId(match[1])) {
    return `/api/engine/audio/${match[1]}`;
  }
  return url;
}

export function getEngineById(engineId: EngineId) {
  return ENGINE_CATALOG.find((e) => e.id === engineId) ?? ENGINE_CATALOG[0];
}

export function filterCompatibleVoices(
  voices: VoiceModelInfo[],
  engineId: EngineId,
  languageCode?: string,
  genderFilter?: string
): VoiceModelInfo[] {
  return voices.filter((voice) => {
    if (voice.engine !== engineId) return false;
    if (
      languageCode &&
      languageCode !== 'all' &&
      voice.language !== 'multilingual' &&
      voice.language !== languageCode
    ) {
      return false;
    }
    if (genderFilter && genderFilter !== 'all' && voice.gender.toLowerCase() !== genderFilter.toLowerCase()) {
      return false;
    }
    return true;
  });
}

export function isGenderModeCompatibleWithEngine(
  mode: GenderTransformMode,
  engineId: EngineId
): { compatible: boolean; reason?: string } {
  if (mode === 'none' || mode === 'natural_voice' || mode === 'adult_voice') {
    return { compatible: true };
  }
  const engine = getEngineById(engineId);
  if (!engine.supportsGenderConversion) {
    return {
      compatible: false,
      reason: `${engine.name} does not perform full vocal-tract gender conversion. Pair with RVC v2 or OpenVoice v2 on the backend rather than relying on pitch shift alone.`,
    };
  }
  return { compatible: true };
}

export function blendEmotionProsody(config: EmotionConfig): EmotionConfig['prosody'] {
  return computeBlendedEmotionProsody(config);
}

export function validateTtsRequest(payload: {
  text?: unknown;
  engine?: unknown;
  language?: unknown;
  voiceId?: unknown;
  speakingSpeed?: unknown;
  pitch?: unknown;
}): ValidationResult {
  const errors: string[] = [];
  if (typeof payload.text !== 'string' || payload.text.trim().length === 0) {
    errors.push('Script text is required.');
  } else if (payload.text.length > MAX_SCRIPT_LENGTH) {
    errors.push(`Script text exceeds ${MAX_SCRIPT_LENGTH.toLocaleString()} character limit.`);
  }

  const validEngines: EngineId[] = ['cloud_neural', 'piper', 'openvoice', 'xtts', 'rvc'];
  if (typeof payload.engine !== 'string' || !validEngines.includes(payload.engine as EngineId)) {
    errors.push('Select a valid TTS engine.');
  } else {
    const engine = getEngineById(payload.engine as EngineId);
    const langStr = typeof payload.language === 'string' ? payload.language.trim() : '';
    const langSupported =
      engine.id === 'piper'
        ? engine.supportedLanguages.includes(langStr) || isValidLanguageCode(langStr)
        : engine.supportedLanguages.includes(langStr);
    if (!langStr || !langSupported) {
      errors.push(`${engine.name} does not support language "${String(payload.language ?? '')}".`);
    }
  }

  if (typeof payload.voiceId !== 'string' || payload.voiceId.trim().length === 0) {
    errors.push('Select a compatible voice model.');
  }

  if (payload.speakingSpeed !== undefined) {
    if (typeof payload.speakingSpeed !== 'number' || payload.speakingSpeed < 0.5 || payload.speakingSpeed > 2.0) {
      errors.push('Speaking speed must be between 0.5x and 2.0x.');
    }
  }

  if (payload.pitch !== undefined) {
    if (typeof payload.pitch !== 'number' || payload.pitch < -12 || payload.pitch > 12) {
      errors.push('Pitch must be between -12 and +12 semitones.');
    }
  }

  return { valid: errors.length === 0, errors };
}

export function validateAudioUploadMeta(fileName: string, mimeType: string, sizeBytes: number): ValidationResult {
  const errors: string[] = [];
  const lower = fileName.toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  const ext = dotIdx >= 0 ? lower.slice(dotIdx) : '';

  if (!ALLOWED_AUDIO_EXTENSIONS.has(ext)) {
    errors.push('Unsupported file extension. Allowed formats: WAV, MP3, FLAC, M4A.');
  }
  if (mimeType && mimeType !== 'application/octet-stream' && !ALLOWED_AUDIO_MIMES.has(mimeType.toLowerCase())) {
    errors.push(`Unsupported audio MIME type (${mimeType}).`);
  }
  if (sizeBytes <= 0) {
    errors.push('Uploaded audio file is empty.');
  } else if (sizeBytes > MAX_UPLOAD_SIZE_BYTES) {
    errors.push('Audio file exceeds the 50 MB size limit.');
  }
  return { valid: errors.length === 0, errors };
}

export function validateVoiceConvertRequest(payload: {
  sourceUploadId?: unknown;
  targetVoiceId?: unknown;
  consentConfirmed?: unknown;
  outputFormat?: unknown;
  pitch?: unknown;
  f0Method?: unknown;
  indexRate?: unknown;
  filterRadius?: unknown;
  rmsMixRate?: unknown;
  protect?: unknown;
}): ValidationResult {
  const errors: string[] = [];
  if (typeof payload.sourceUploadId !== 'string' || !isValidDocumentId(payload.sourceUploadId)) {
    errors.push('Upload a valid source audio file before converting.');
  }
  if (typeof payload.targetVoiceId !== 'string' || payload.targetVoiceId.trim().length === 0) {
    errors.push('Select a target voice conversion model.');
  }
  if (payload.consentConfirmed !== true) {
    errors.push('Explicit voice cloning & conversion consent confirmation is required before processing.');
  }
  const validFormats: AudioFormat[] = ['wav', 'mp3', 'flac'];
  if (payload.outputFormat !== undefined && !validFormats.includes(payload.outputFormat as AudioFormat)) {
    errors.push('Output format must be WAV, MP3, or FLAC.');
  }
  if (payload.pitch !== undefined) {
    if (typeof payload.pitch !== 'number' || Number.isNaN(payload.pitch) || payload.pitch < -12 || payload.pitch > 12) {
      errors.push('Pitch shift must be between -12 and +12 semitones.');
    }
  }
  const validF0 = new Set(['rmvpe', 'fcpe', 'harvest', 'crepe', 'pm']);
  if (payload.f0Method !== undefined && (typeof payload.f0Method !== 'string' || !validF0.has(payload.f0Method))) {
    errors.push('Select a valid F0 pitch extraction method (RMVPE, FCPE, Harvest, CREPE, or PM).');
  }
  if (payload.indexRate !== undefined) {
    if (typeof payload.indexRate !== 'number' || payload.indexRate < 0 || payload.indexRate > 1) {
      errors.push('Feature index rate must be between 0.0 and 1.0.');
    }
  }
  if (payload.filterRadius !== undefined) {
    if (typeof payload.filterRadius !== 'number' || payload.filterRadius < 0 || payload.filterRadius > 7) {
      errors.push('Median filter radius must be between 0 and 7.');
    }
  }
  if (payload.rmsMixRate !== undefined) {
    if (typeof payload.rmsMixRate !== 'number' || payload.rmsMixRate < 0 || payload.rmsMixRate > 1) {
      errors.push('Volume envelope mix rate must be between 0.0 and 1.0.');
    }
  }
  if (payload.protect !== undefined) {
    if (typeof payload.protect !== 'number' || payload.protect < 0 || payload.protect > 0.5) {
      errors.push('Consonant protection must be between 0.0 and 0.5.');
    }
  }
  return { valid: errors.length === 0, errors };
}

export function sanitizePresetPayload(raw: Partial<VoicePreset>): { valid: boolean; errors: string[]; preset?: Omit<VoicePreset, 'id' | 'builtIn'> } {
  const errors: string[] = [];
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 100) : '';
  if (!name) errors.push('Preset name is required.');

  const category = typeof raw.category === 'string' && raw.category.trim() ? raw.category.trim().slice(0, 60) : 'Custom';
  const description = typeof raw.description === 'string' ? raw.description.trim().slice(0, 400) : '';
  const validEngines: EngineId[] = ['cloud_neural', 'piper', 'openvoice', 'xtts', 'rvc'];
  const engine: EngineId = validEngines.includes(raw.engine as EngineId) ? (raw.engine as EngineId) : 'cloud_neural';
  const voiceModel = typeof raw.voiceModel === 'string' && raw.voiceModel.trim() ? raw.voiceModel.trim().slice(0, 120) : 'vf-cloud-kore';

  const tags = Array.isArray(raw.tags)
    ? raw.tags
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, 32))
        .slice(0, 10)
    : [];

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    preset: {
      name,
      category,
      description,
      engine,
      voiceModel,
      genderTransform: (raw.genderTransform ?? 'none') as GenderTransformMode,
      pitch: clampNumber(Number(raw.pitch ?? 0), -12, 12, 0),
      formant: clampNumber(Number(raw.formant ?? 0), -10, 10, 0),
      speakingSpeed: clampNumber(Number(raw.speakingSpeed ?? 1), 0.5, 2.0, 1),
      primaryEmotion: typeof raw.primaryEmotion === 'string' ? raw.primaryEmotion.slice(0, 60) : 'professional_narration',
      emotionIntensity: clampNumber(Number(raw.emotionIntensity ?? 65), 0, 100, 65),
      effects: Array.isArray(raw.effects) ? raw.effects : [],
      mastering: {
        loudnessNormalization: raw.mastering?.loudnessNormalization ?? true,
        targetLufs: clampNumber(Number(raw.mastering?.targetLufs ?? -16), -24, -10, -16),
        peakLimiting: raw.mastering?.peakLimiting ?? true,
      },
      tags,
    },
  };
}

export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.0';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const tenths = Math.floor((seconds % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

/**
 * Translates VoiceForge workstation emotion, prosody, and vocal shaping controls
 * into a concise studio direction string for neural speech synthesis.
 */
export function buildVoiceStyleDirective(opts: {
  language?: string;
  primaryEmotion?: string;
  secondaryEmotion?: string;
  primaryIntensity?: number;
  secondaryIntensity?: number;
  emotionBlend?: number;
  transitionCurve?: EmotionConfig['transitionCurve'];
  consistency?: number;
  prosody?: Partial<EmotionConfig['prosody']>;
  speakingSpeed?: number;
  pitchShift?: number;
  genderTransform?: GenderTransformMode;
  warmth?: number;
  breathiness?: number;
  vocalRoughness?: number;
}): string {
  return buildExpressiveStyleDirective({
    ...opts,
    secondaryIntensity: opts.secondaryIntensity ?? (opts.emotionBlend && opts.emotionBlend >= 20 ? 60 : 0),
  });
}

