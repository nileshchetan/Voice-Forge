export type NavSection =
  | 'dashboard'
  | 'voice-studio'
  | 'voice-transformer'
  | 'emotion-studio'
  | 'audio-editor'
  | 'voice-library'
  | 'character-voices'
  | 'preset-library'
  | 'audio-history'
  | 'model-manager'
  | 'settings';

export type EngineId = 'cloud_neural' | 'piper' | 'openvoice' | 'xtts' | 'rvc';

export type AudioFormat = 'wav' | 'mp3' | 'flac';
export type RvcF0Method = 'rmvpe' | 'fcpe' | 'harvest' | 'crepe' | 'pm';
export type SampleRate = 22050 | 24000 | 44100 | 48000;
export type BitDepth = 16 | 24;
export type AudioChannels = 'mono' | 'stereo';

export type GenderTransformMode =
  | 'none'
  | 'male_to_female'
  | 'female_to_male'
  | 'male_to_male_character'
  | 'female_to_female_character'
  | 'deep_voice'
  | 'thin_voice'
  | 'child_like'
  | 'adult_voice'
  | 'elderly_voice'
  | 'natural_voice'
  | 'character_voice';

export type EmotionCategory = 'Positive' | 'Negative' | 'Cinematic' | 'Professional' | 'Other';

export type EmotionSupportLevel =
  | 'native_expressive'
  | 'source_preserved_only'
  | 'unsupported_natural_emotion';

export interface EmotionDefinition {
  id: string;
  label: string;
  category: EmotionCategory;
  isCore?: boolean;
  description?: string;
  vocalCues?: string;
  prosodyDefaults: {
    pitchContour: number; // -50 to +50
    speakingRate: number; // 0.6 to 1.5
    vocalEnergy: number; // 0 to 100
    pauseDensity: number; // 0 to 100
    intonationVariance: number; // 0 to 100
    wordEmphasis: number; // 0 to 100
  };
}

export interface EmotionConfig {
  primaryEmotion: string;
  secondaryEmotion: string;
  primaryIntensity: number; // 0-100
  secondaryIntensity: number; // 0-100
  emotionBlend: number; // 0-100 (0 = primary only, 100 = equal blend)
  transitionCurve: 'smooth' | 'linear' | 'dramatic' | 'stepped';
  consistency: number; // 0-100
  prosody: {
    pitchContour: number;
    speakingRate: number;
    vocalEnergy: number;
    pauseDensity: number;
    intonationVariance: number;
    wordEmphasis: number;
  };
}

export interface EmotionAdapterCapability {
  engineId: EngineId;
  engineName: string;
  adapterName: string;
  supportLevel: EmotionSupportLevel;
  supportsNaturalEmotion: boolean;
  supportsEmotionBlending: boolean;
  supportsProsodyControls: boolean;
  supportsTransitionCurves: boolean;
  available: boolean;
  runtimeStatus: 'online' | 'offline' | 'uninstalled';
  summary: string;
  honestyWarning?: string;
}

export interface EmotionCompatibilityResult {
  compatible: boolean;
  supportLevel: EmotionSupportLevel;
  engineId: EngineId;
  engineName: string;
  adapterName: string;
  reason?: string;
  recommendedEngines: EngineId[];
}

export interface VoiceTransformControls {
  mode: GenderTransformMode;
  pitchShift: number; // -12 to +12 semitones
  formantShift: number; // -10 to +10
  voiceThickness: number; // -100 to +100
  vocalBrightness: number; // -100 to +100
  bass: number; // -12 to +12 dB
  treble: number; // -12 to +12 dB
  warmth: number; // 0 to 100
  breathiness: number; // 0 to 100
  vocalRoughness: number; // 0 to 100
  vocalSmoothness: number; // 0 to 100
  nasalTone: number; // 0 to 100
  voiceClarity: number; // 0 to 100
  naturalness: number; // 0 to 100
  speed: number; // 0.5 to 2.0
  tempo: number; // 0.5 to 2.0
}

export type AudioEffectId =
  | 'equalizer'
  | 'reverb'
  | 'echo'
  | 'delay'
  | 'compression'
  | 'limiter'
  | 'deesser'
  | 'noise_reduction'
  | 'distortion'
  | 'saturation'
  | 'stereo_enhancement'
  | 'radio'
  | 'telephone'
  | 'walkie_talkie';

export interface AudioEffectState {
  id: AudioEffectId;
  label: string;
  category: 'Dynamics' | 'Spatial' | 'EQ & Cleanup' | 'Color & Lo-Fi';
  enabled: boolean;
  intensity: number; // 0-100
  description: string;
  backendLibrary: string;
}

export interface EffectChainPreset {
  id: string;
  name: string;
  effects: Array<{ id: AudioEffectId; enabled: boolean; intensity: number }>;
}

export interface ExportMasteringConfig {
  format: AudioFormat;
  bitDepth: BitDepth;
  sampleRate: 44100 | 48000;
  channels: AudioChannels;
  loudnessNormalization: boolean;
  targetLufs: number; // -24 to -10
  peakLimiting: boolean;
  ceilingDb: number; // -3 to -0.1
  masteringEnabled: boolean;
  metadataTitle: string;
  metadataArtist: string;
  metadataNotes: string;
}

export interface EngineInfo {
  id: EngineId;
  name: string;
  category: 'TTS' | 'Voice Conversion' | 'Voice Cloning' | 'Expressive Speech';
  description: string;
  supportedLanguages: string[];
  supportsNativeEmotion: boolean;
  supportsProsodyAdapter: boolean;
  supportsGenderConversion: boolean;
  supportsVoiceCloning: boolean;
  supportsAudioToAudio: boolean;
  requiresGpu: boolean;
  license: string;
  status: 'online' | 'offline' | 'uninstalled';
  limitationsNote: string;
  discoveredVoiceCount?: number;
  runtimeAvailable?: boolean;
}

export interface DiscoveredLanguageInfo {
  code: string;
  name: string;
  voiceCount: number;
  locales?: string[];
}

export interface VoiceModelInfo {
  id: string;
  name: string;
  engine: EngineId;
  gender: 'Male' | 'Female' | 'Neutral' | 'Character';
  ageGroup: 'Child' | 'Adult' | 'Elderly';
  language: string;
  languageName: string;
  accent: string;
  style: string;
  sampleRate: SampleRate;
  installed: boolean;
  loaded: boolean;
  isDemoFixture?: boolean;
  hasIndex?: boolean;
  fileSizeMb?: number;
}

export type ModelCategory =
  | 'TTS'
  | 'Voice Conversion'
  | 'Voice Cloning'
  | 'Expressive Speech'
  | 'Audio Processing';

export interface ManagedModel {
  id: string;
  name: string;
  engine: EngineId | 'dsp';
  category: ModelCategory;
  supportedLanguages: string[];
  supportedFeatures: string[];
  sizeMb: number;
  installStatus: 'not_installed' | 'downloading' | 'installed' | 'error';
  downloadProgress: number;
  downloadedMb?: number;
  statusNote?: string;
  installPath?: string;
  loadStatus: 'unloaded' | 'loading' | 'loaded';
  compatibility: {
    os: string[];
    minVramGb: number;
    minRamGb: number;
    compatibleWithHost: 'unknown_offline' | 'compatible' | 'warning_cpu_only' | 'incompatible';
  };
  license: {
    spdx: string;
    commercialUseAllowed: boolean;
    sourceUrl: string;
    notes: string;
  };
}

export interface VoicePreset {
  id: string;
  name: string;
  category: string;
  description: string;
  builtIn: boolean;
  ownerId?: string;
  engine: EngineId;
  voiceModel: string;
  genderTransform: GenderTransformMode;
  pitch: number;
  formant: number;
  speakingSpeed: number;
  primaryEmotion: string;
  emotionIntensity: number;
  effects: Array<{ id: AudioEffectId; enabled: boolean; intensity: number }>;
  mastering: {
    loudnessNormalization: boolean;
    targetLufs: number;
    peakLimiting: boolean;
  };
  tags: string[];
  updatedAt?: string;
}

export interface DialogueCharacter {
  id: string;
  name: string;
  role: string;
  engine: EngineId;
  voiceId: string;
  genderTransform: GenderTransformMode;
  defaultEmotion: string;
  speakingSpeed: number;
  pitch: number;
  color: string;
}

export interface DialogueLine {
  id: string;
  scene: string;
  characterId: string;
  text: string;
  emotion: string;
  emotionIntensity: number;
  speakingSpeed: number;
  pauseAfterMs: number;
}

export interface StudioProject {
  id: string;
  ownerId?: string;
  name: string;
  description: string;
  engine: EngineId;
  language: string;
  scriptText: string;
  status: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
}

export interface AudioHistoryItem {
  id: string;
  ownerId?: string;
  projectId: string;
  title: string;
  kind: 'tts' | 'conversion' | 'effects' | 'master' | 'dialogue';
  engine: string;
  voiceName: string;
  format: AudioFormat;
  durationSec: number;
  sampleRate: SampleRate;
  storageRef: string;
  createdAt: string;
  isDemoFixture?: boolean;
}

export interface ProcessingJob {
  id: string;
  kind: 'tts' | 'conversion' | 'emotion' | 'effects' | 'master' | 'dialogue';
  status: 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  stage: string;
  createdAt: string;
  updatedAt: string;
  outputUrl?: string;
  outputFormat?: AudioFormat;
  durationSec?: number;
  sampleRate?: SampleRate;
  transcript?: string;
  engineUsed?: string;
  voiceName?: string;
  deviceUsed?: string;
  error?: string;
}

export interface BackendHealth {
  nodeServer: 'online' | 'offline';
  cloudEngine: 'online' | 'offline';
  pythonEngine: 'online' | 'offline';
  pythonEngineConfigured: boolean;
  activeBackend: 'hybrid' | 'cloud_neural' | 'python_gpu' | 'offline';
  latencyMs: number | null;
  engineVersion: string | null;
  lastCheckedAt: string;
  error: string | null;
  supportedExportFormats: AudioFormat[];
  supportedSampleRates: Array<44100 | 48000>;
  supportedBitDepths: BitDepth[];
  piperRuntime?: {
    available: boolean;
    backend: string;
    ffmpegAvailable: boolean;
    discoveredVoices: number;
    discoveredLanguages: string[];
    modelsDir?: string;
  };
  rvcRuntime?: {
    available: boolean;
    backend: string;
    discoveredModels: number;
    modelsDir?: string;
    gpuAvailable: boolean;
    gpuName: string | null;
    vramUsedGb: number | null;
    vramTotalGb: number | null;
    device: string;
    f0Methods: RvcF0Method[];
    ffmpegAvailable: boolean;
  };
}

export interface HardwareTelemetry {
  hostSource: 'node_host' | 'python_gpu_server';
  cpuUsagePercent: number;
  cpuCores: number;
  cpuModel: string;
  ramUsedGb: number;
  ramTotalGb: number;
  ramUsagePercent: number;
  gpuAvailable: boolean;
  gpuName: string | null;
  gpuUsagePercent: number | null;
  vramUsedGb: number | null;
  vramTotalGb: number | null;
  pythonEngineConnected: boolean;
  timestamp: string;
}

export interface UploadedAudioInfo {
  id: string;
  originalName: string;
  format: string;
  sizeBytes: number;
  url: string;
  uploadedAt: string;
  durationSec?: number;
  sampleRate?: number;
  channels?: number;
}
