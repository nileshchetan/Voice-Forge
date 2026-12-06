import { CORE_EMOTION_IDS, EMOTION_CATALOG, ENGINE_CATALOG } from './catalog';
import type {
  BackendHealth,
  EmotionAdapterCapability,
  EmotionCompatibilityResult,
  EmotionConfig,
  EmotionDefinition,
  EngineId,
  EngineInfo,
  GenderTransformMode,
} from './types';

export const EMOTION_ALIASES: Record<string, string> = {
  fearful: 'fear',
  scared: 'fear',
  broadcast: 'professional_broadcasting',
  broadcasting: 'professional_broadcasting',
  professional_broadcast: 'professional_broadcasting',
};

export const VALID_TRANSITION_CURVES = new Set<EmotionConfig['transitionCurve']>([
  'smooth',
  'linear',
  'dramatic',
  'stepped',
]);

export const EXPRESSIVE_ENGINE_IDS: EngineId[] = ['cloud_neural', 'xtts', 'openvoice'];

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || Number.isNaN(value) || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

export function normalizeEmotionId(id: string | undefined | null): string {
  if (!id || typeof id !== 'string') return '';
  const cleaned = id.trim().toLowerCase();
  return EMOTION_ALIASES[cleaned] ?? cleaned;
}

export function getEmotionDefinition(id: string | undefined | null): EmotionDefinition | undefined {
  const normalized = normalizeEmotionId(id);
  if (!normalized) return undefined;
  return EMOTION_CATALOG.find((e) => e.id === normalized);
}

export function getCoreEmotions(): EmotionDefinition[] {
  const byId = new Map(EMOTION_CATALOG.map((e) => [e.id, e]));
  return CORE_EMOTION_IDS.map((id) => byId.get(id)).filter((e): e is EmotionDefinition => Boolean(e));
}

/**
 * Returns the expressive emotion adapter capabilities for a given TTS/VC engine.
 * Strictly distinguishes native expressive models from models that CANNOT
 * generate natural human emotions (such as Piper ONNX or RVC v2).
 */
export function getEngineEmotionCapability(
  engineId: EngineId,
  opts?: { health?: BackendHealth | null; engines?: EngineInfo[] }
): EmotionAdapterCapability {
  const engineDef =
    opts?.engines?.find((e) => e.id === engineId) ??
    ENGINE_CATALOG.find((e) => e.id === engineId) ??
    ENGINE_CATALOG[0];

  const cloudOnline = opts?.health ? opts.health.cloudEngine === 'online' : engineDef.status === 'online';
  const pythonOnline = opts?.health ? opts.health.pythonEngine === 'online' : false;
  const runtimeStatus =
    engineId === 'cloud_neural'
      ? cloudOnline
        ? 'online'
        : 'offline'
      : pythonOnline
        ? engineDef.status
        : 'offline';

  switch (engineId) {
    case 'cloud_neural':
      return {
        engineId,
        engineName: engineDef.name,
        adapterName: 'VoiceForge Neural Cloud Expressive Adapter',
        supportLevel: 'native_expressive',
        supportsNaturalEmotion: true,
        supportsEmotionBlending: true,
        supportsProsodyControls: true,
        supportsTransitionCurves: true,
        available: cloudOnline,
        runtimeStatus,
        summary:
          'Native neural expressive conditioning supporting primary/secondary emotion blending, intensity scaling, transition curves, and full prosody direction.',
      };

    case 'xtts':
      return {
        engineId,
        engineName: engineDef.name,
        adapterName: 'XTTS v2 Multilingual Expressive Adapter',
        supportLevel: 'native_expressive',
        supportsNaturalEmotion: true,
        supportsEmotionBlending: true,
        supportsProsodyControls: true,
        supportsTransitionCurves: true,
        available: runtimeStatus === 'online',
        runtimeStatus,
        summary:
          'Expressive multilingual neural TTS supporting nuanced vocal emotion conditioning and reference style embeddings on a local Python GPU host.',
      };

    case 'openvoice':
      return {
        engineId,
        engineName: engineDef.name,
        adapterName: 'OpenVoice v2 Style & Tone Color Adapter',
        supportLevel: 'native_expressive',
        supportsNaturalEmotion: true,
        supportsEmotionBlending: true,
        supportsProsodyControls: true,
        supportsTransitionCurves: true,
        available: runtimeStatus === 'online',
        runtimeStatus,
        summary:
          'Expressive style conditioning + tone color transfer supporting emotional style vectors on a local Python GPU host.',
      };

    case 'piper':
      return {
        engineId,
        engineName: engineDef.name,
        adapterName: 'Piper ONNX (Neutral VITS — No Natural Emotion)',
        supportLevel: 'unsupported_natural_emotion',
        supportsNaturalEmotion: false,
        supportsEmotionBlending: false,
        supportsProsodyControls: false,
        supportsTransitionCurves: false,
        available: runtimeStatus === 'online',
        runtimeStatus,
        summary:
          'Fast local VITS ONNX speech synthesis trained for neutral diction. Does NOT natively generate natural human emotions.',
        honestyWarning:
          'Piper TTS (ONNX) cannot generate natural emotional acting (e.g., Horror, Fear, Romantic, Angry, or Emotional). Applying speed or pitch offsets does not create real emotion — switch to VoiceForge Neural Cloud, XTTS v2, or OpenVoice v2 for authentic expressive speech.',
      };

    case 'rvc':
      return {
        engineId,
        engineName: engineDef.name,
        adapterName: 'RVC v2 Voice Converter (Source Emotion Only)',
        supportLevel: 'source_preserved_only',
        supportsNaturalEmotion: false,
        supportsEmotionBlending: false,
        supportsProsodyControls: false,
        supportsTransitionCurves: false,
        available: runtimeStatus === 'online',
        runtimeStatus,
        summary:
          'Audio-to-Audio speaker identity converter. Preserves the emotional acting already present in your source recording rather than synthesizing new emotions from text.',
        honestyWarning:
          'RVC v2 does not generate emotions from text. Record or synthesize an expressive source take first (using VoiceForge Neural Cloud, XTTS v2, or OpenVoice v2), then run RVC v2 to transfer speaker identity while preserving that performance.',
      };
  }
}

export function listAllEmotionAdapters(opts?: {
  health?: BackendHealth | null;
  engines?: EngineInfo[];
}): EmotionAdapterCapability[] {
  const order: EngineId[] = ['cloud_neural', 'xtts', 'openvoice', 'piper', 'rvc'];
  return order.map((id) => getEngineEmotionCapability(id, opts));
}

/**
 * Validates whether the chosen engine genuinely supports natural emotional
 * synthesis for the given emotion configuration. Never pretends unsupported
 * engines (like Piper ONNX or RVC) produce natural emotion.
 */
export function validateEmotionCompatibility(
  engineId: EngineId,
  config?: Partial<EmotionConfig>
): EmotionCompatibilityResult {
  const cap = getEngineEmotionCapability(engineId);
  if (cap.supportsNaturalEmotion) {
    return {
      compatible: true,
      supportLevel: cap.supportLevel,
      engineId: cap.engineId,
      engineName: cap.engineName,
      adapterName: cap.adapterName,
      recommendedEngines: EXPRESSIVE_ENGINE_IDS,
    };
  }

  const primaryLabel =
    getEmotionDefinition(config?.primaryEmotion)?.label ?? (config?.primaryEmotion || 'expressive emotions');

  return {
    compatible: false,
    supportLevel: cap.supportLevel,
    engineId: cap.engineId,
    engineName: cap.engineName,
    adapterName: cap.adapterName,
    reason:
      cap.honestyWarning ||
      `${cap.engineName} does not support natural emotional synthesis for "${primaryLabel}". Use an expressive model (VoiceForge Neural Cloud, XTTS v2, or OpenVoice v2).`,
    recommendedEngines: EXPRESSIVE_ENGINE_IDS,
  };
}

/**
 * Computes blended prosody parameters from primary + secondary emotion profiles,
 * primary intensity, secondary intensity, and blend ratio.
 */
export function computeBlendedEmotionProsody(config: EmotionConfig): EmotionConfig['prosody'] {
  const primary = getEmotionDefinition(config.primaryEmotion) ?? EMOTION_CATALOG[0];
  const secondary = getEmotionDefinition(config.secondaryEmotion) ?? primary;

  const pWeight = clamp(config.primaryIntensity, 0, 100, 65) / 100;
  const sWeight =
    (clamp(config.emotionBlend, 0, 100, 0) / 100) * (clamp(config.secondaryIntensity, 0, 100, 0) / 100);
  const totalWeight = Math.max(0.01, pWeight + sWeight);

  // Subtle consistency damping keeps long-form variance steady when consistency is high
  const consistencyFactor = clamp(config.consistency ?? 80, 0, 100, 80) / 100;

  const mix = (pVal: number, sVal: number, neutral: number) => {
    const weighted = (pVal * pWeight + sVal * sWeight) / totalWeight;
    const strength = Math.min(1, pWeight + sWeight * 0.5);
    return Math.round((neutral + (weighted - neutral) * strength) * 100) / 100;
  };

  const rawVariance = Math.round(
    mix(primary.prosodyDefaults.intonationVariance, secondary.prosodyDefaults.intonationVariance, 50)
  );
  // High consistency gently tightens wild variance toward a controlled performance band
  const stabilizedVariance = Math.round(
    clamp(rawVariance * (1 - (consistencyFactor - 0.5) * 0.12), 10, 100, rawVariance)
  );

  return {
    pitchContour: Math.round(
      clamp(mix(primary.prosodyDefaults.pitchContour, secondary.prosodyDefaults.pitchContour, 0), -50, 50, 0)
    ),
    speakingRate: clamp(
      mix(primary.prosodyDefaults.speakingRate, secondary.prosodyDefaults.speakingRate, 1.0),
      0.5,
      1.8,
      1.0
    ),
    vocalEnergy: Math.round(
      clamp(mix(primary.prosodyDefaults.vocalEnergy, secondary.prosodyDefaults.vocalEnergy, 55), 0, 100, 55)
    ),
    pauseDensity: Math.round(
      clamp(mix(primary.prosodyDefaults.pauseDensity, secondary.prosodyDefaults.pauseDensity, 40), 0, 100, 40)
    ),
    intonationVariance: stabilizedVariance,
    wordEmphasis: Math.round(
      clamp(mix(primary.prosodyDefaults.wordEmphasis, secondary.prosodyDefaults.wordEmphasis, 55), 0, 100, 55)
    ),
  };
}

export interface TransitionEnvelopePoint {
  t: number; // 0..1 normalized phrase timeline
  primaryLevel: number; // 0..100
  secondaryLevel: number; // 0..100
  combinedEnergy: number; // 0..100
}

/**
 * Generates normalized timeline points for the emotion transition curve preview
 * and multi-sentence expressive envelope guidance.
 */
export function computeTransitionEnvelope(
  config: Pick<EmotionConfig, 'transitionCurve' | 'primaryIntensity' | 'secondaryIntensity' | 'emotionBlend'>,
  steps = 9
): TransitionEnvelopePoint[] {
  const count = Math.max(2, Math.min(32, Math.round(steps)));
  const pMax = clamp(config.primaryIntensity, 0, 100, 65);
  const sMax = Math.round(
    clamp(config.secondaryIntensity, 0, 100, 20) * (clamp(config.emotionBlend, 0, 100, 25) / 100)
  );
  const curve = VALID_TRANSITION_CURVES.has(config.transitionCurve) ? config.transitionCurve : 'smooth';

  const points: TransitionEnvelopePoint[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    let shapeS: number;
    let shapeP: number;

    if (curve === 'linear') {
      shapeS = t;
      shapeP = 1 - t * 0.25;
    } else if (curve === 'dramatic') {
      shapeS = Math.pow(t, 2.2);
      shapeP = 0.7 + 0.3 * Math.sin(t * Math.PI * 0.85);
    } else if (curve === 'stepped') {
      const bucket = Math.floor(t * 3.999) / 3;
      shapeS = bucket;
      shapeP = bucket >= 0.66 ? 0.85 : 1.0;
    } else {
      // smooth S-curve (Hermite smoothstep)
      shapeS = t * t * (3 - 2 * t);
      shapeP = 0.92 + 0.08 * Math.sin(t * Math.PI);
    }

    const primaryLevel = Math.round(clamp(pMax * shapeP, 0, 100, pMax));
    const secondaryLevel = Math.round(clamp(sMax * shapeS, 0, 100, 0));
    const combinedEnergy = Math.round(clamp(primaryLevel * 0.72 + secondaryLevel * 0.45, 0, 100, primaryLevel));
    points.push({
      t: Math.round(t * 1000) / 1000,
      primaryLevel,
      secondaryLevel,
      combinedEnergy,
    });
  }
  return points;
}

export interface EmotionValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateEmotionRequest(payload: {
  engine?: unknown;
  text?: unknown;
  emotion?: unknown;
}): EmotionValidationResult {
  const errors: string[] = [];
  const validEngines: EngineId[] = ['cloud_neural', 'piper', 'openvoice', 'xtts', 'rvc'];

  if (typeof payload.engine !== 'string' || !validEngines.includes(payload.engine as EngineId)) {
    errors.push('Select a valid engine for emotion processing.');
  }

  if (payload.text !== undefined && payload.text !== null) {
    if (typeof payload.text !== 'string' || payload.text.trim().length === 0) {
      errors.push('Provide non-empty audition script text.');
    } else if (payload.text.length > 2000) {
      errors.push('Emotion audition script text must be 2,000 characters or fewer.');
    }
  }

  const emo = payload.emotion as Partial<EmotionConfig> | undefined;
  if (!emo || typeof emo !== 'object') {
    errors.push('Emotion configuration object is required.');
    return { valid: false, errors };
  }

  if (typeof emo.primaryEmotion !== 'string' || !getEmotionDefinition(emo.primaryEmotion)) {
    errors.push(`Unknown primary emotion "${String(emo.primaryEmotion ?? '')}".`);
  }

  if (
    emo.secondaryEmotion !== undefined &&
    emo.secondaryEmotion !== '' &&
    (typeof emo.secondaryEmotion !== 'string' || !getEmotionDefinition(emo.secondaryEmotion))
  ) {
    errors.push(`Unknown secondary emotion "${String(emo.secondaryEmotion)}".`);
  }

  const checkRange = (val: unknown, min: number, max: number, label: string) => {
    if (val === undefined) return;
    if (typeof val !== 'number' || Number.isNaN(val) || !Number.isFinite(val) || val < min || val > max) {
      errors.push(`${label} must be between ${min} and ${max}.`);
    }
  };

  checkRange(emo.primaryIntensity, 0, 100, 'Primary emotion intensity');
  checkRange(emo.secondaryIntensity, 0, 100, 'Secondary emotion intensity');
  checkRange(emo.emotionBlend, 0, 100, 'Emotion blend ratio');
  checkRange(emo.consistency, 0, 100, 'Emotion consistency');

  if (
    emo.transitionCurve !== undefined &&
    (typeof emo.transitionCurve !== 'string' ||
      !VALID_TRANSITION_CURVES.has(emo.transitionCurve as EmotionConfig['transitionCurve']))
  ) {
    errors.push('Transition curve must be smooth, linear, dramatic, or stepped.');
  }

  if (emo.prosody && typeof emo.prosody === 'object') {
    checkRange(emo.prosody.pitchContour, -50, 50, 'Pitch contour');
    checkRange(emo.prosody.speakingRate, 0.5, 2.0, 'Prosody speaking rate');
    checkRange(emo.prosody.vocalEnergy, 0, 100, 'Vocal energy');
    checkRange(emo.prosody.pauseDensity, 0, 100, 'Pause density');
    checkRange(emo.prosody.intonationVariance, 0, 100, 'Intonation variance');
    checkRange(emo.prosody.wordEmphasis, 0, 100, 'Word emphasis');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Expressive style & prosody directive translator for native expressive neural TTS adapters
 * (VoiceForge Neural Cloud / XTTS v2 / OpenVoice v2).
 */
export function buildExpressiveStyleDirective(opts: {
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
  const parts: string[] = [];

  const primaryDef = getEmotionDefinition(opts.primaryEmotion);
  const secondaryDef = getEmotionDefinition(opts.secondaryEmotion);

  if (primaryDef) {
    const intensity = clamp(opts.primaryIntensity ?? 65, 0, 100, 65);
    const level =
      intensity >= 78
        ? 'strongly'
        : intensity >= 55
          ? 'clearly'
          : intensity >= 30
            ? 'moderately'
            : 'subtly';
    const cueSuffix = primaryDef.vocalCues ? ` (${primaryDef.vocalCues})` : '';
    parts.push(`${level} ${primaryDef.label.toLowerCase()} delivery${cueSuffix}`);
  }

  const blend = clamp(opts.emotionBlend ?? 0, 0, 100, 0);
  const secondaryInt = clamp(opts.secondaryIntensity ?? 0, 0, 100, 0);
  const effectiveSecondary = Math.round((blend * secondaryInt) / 100);
  if (secondaryDef && secondaryDef.id !== primaryDef?.id && effectiveSecondary >= 10) {
    const secLevel =
      effectiveSecondary >= 55 ? 'strongly blended' : effectiveSecondary >= 20 ? 'blended' : 'subtly tinted';
    parts.push(`${secLevel} with ${secondaryDef.label.toLowerCase()} undertones`);

    if (opts.transitionCurve === 'dramatic') {
      parts.push('building in a dramatic emotional swell toward the climax');
    } else if (opts.transitionCurve === 'stepped') {
      parts.push('shifting distinctly phrase by phrase');
    } else if (opts.transitionCurve === 'linear') {
      parts.push('gradually crossfading tone across the sentence');
    }
  }

  const prosody = opts.prosody;
  if (prosody) {
    if (typeof prosody.pitchContour === 'number') {
      if (prosody.pitchContour >= 15) parts.push('elevated expressive pitch contour');
      else if (prosody.pitchContour <= -15) parts.push('deepened low pitch contour');
    }
    if (typeof prosody.vocalEnergy === 'number') {
      if (prosody.vocalEnergy >= 80) parts.push('high energetic vocal projection');
      else if (prosody.vocalEnergy <= 35) parts.push('soft low-energy restrained volume');
    }
    if (typeof prosody.pauseDensity === 'number') {
      if (prosody.pauseDensity >= 65) parts.push('deliberate dramatic pauses between phrases');
      else if (prosody.pauseDensity <= 22) parts.push('tight continuous flow with minimal pauses');
    }
    if (typeof prosody.intonationVariance === 'number') {
      if (prosody.intonationVariance >= 75) parts.push('wide expressive intonation swings');
      else if (prosody.intonationVariance <= 35) parts.push('steady controlled intonation');
    }
    if (typeof prosody.wordEmphasis === 'number' && prosody.wordEmphasis >= 75) {
      parts.push('strong emphatic stress on key words');
    }
  }

  const modeMap: Partial<Record<GenderTransformMode, string>> = {
    male_to_female: 'feminine vocal timbre and resonance',
    female_to_male: 'masculine chest-resonant timbre',
    male_to_male_character: 'distinctive male character voice',
    female_to_female_character: 'distinctive female character voice',
    deep_voice: 'deep, rich baritone chest voice',
    thin_voice: 'light, crisp higher vocal register',
    child_like: 'youthful, bright child-like voice',
    elderly_voice: 'weathered, wise elderly voice',
    character_voice: 'theatrical stylized character voice',
  };
  if (opts.genderTransform && modeMap[opts.genderTransform]) {
    parts.push(modeMap[opts.genderTransform]!);
  }

  const effectiveSpeed = clamp(opts.prosody?.speakingRate ?? opts.speakingSpeed ?? 1.0, 0.5, 2.0, 1.0);
  if (effectiveSpeed <= 0.85) parts.push('slow, deliberate pacing');
  else if (effectiveSpeed >= 1.15) parts.push('brisk, animated speaking pace');

  const pitch = clamp(opts.pitchShift ?? 0, -12, 12, 0);
  if (pitch <= -2.5) parts.push('lower pitch register');
  else if (pitch >= 2.5) parts.push('higher pitch register');

  if ((opts.breathiness ?? 0) >= 45) parts.push('soft, breathy vocal texture');
  if ((opts.vocalRoughness ?? 0) >= 40) parts.push('gravelly, textured vocal grit');
  if ((opts.warmth ?? 0) >= 70) parts.push('warm close-mic studio presence');

  if ((opts.consistency ?? 80) >= 85) {
    parts.push('consistent tonal stability throughout');
  }

  if (parts.length === 0) {
    return 'Clear, natural professional studio narration';
  }
  return parts.join(', ');
}
