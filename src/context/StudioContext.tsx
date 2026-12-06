import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  BUILT_IN_PRESETS,
  DEFAULT_AUDIO_EFFECTS,
  DEFAULT_EFFECT_CHAINS,
  DEFAULT_EMOTION_CONFIG,
  DEFAULT_EXPORT_CONFIG,
  DEFAULT_VOICE_CONTROLS,
  DEMO_HISTORY_ITEMS,
  DEMO_VOICE_CATALOG,
  ENGINE_CATALOG,
  INITIAL_DIALOGUE_CHARACTERS,
  INITIAL_DIALOGUE_LINES,
  INITIAL_MODEL_REGISTRY,
  INITIAL_PROJECTS,
} from '../shared/catalog';
import type {
  AudioEffectId,
  AudioEffectState,
  AudioFormat,
  AudioHistoryItem,
  BackendHealth,
  DialogueCharacter,
  DialogueLine,
  DiscoveredLanguageInfo,
  EffectChainPreset,
  EmotionConfig,
  EngineId,
  EngineInfo,
  ExportMasteringConfig,
  HardwareTelemetry,
  ManagedModel,
  NavSection,
  ProcessingJob,
  RvcF0Method,
  StudioProject,
  UploadedAudioInfo,
  VoiceModelInfo,
  VoicePreset,
  VoiceTransformControls,
} from '../shared/types';

export interface RvcConversionOptionsInput {
  f0Method?: RvcF0Method;
  indexRate?: number;
  filterRadius?: number;
  rmsMixRate?: number;
  protect?: number;
  outputFormat?: AudioFormat;
  resample48k?: boolean;
  noiseReduction?: boolean;
  normalizeOut?: boolean;
  vadEnabled?: boolean;
}
import { blendEmotionProsody } from '../shared/validation';
import { validateEmotionCompatibility } from '../shared/emotionEngine';
import { apiClient } from '../services/apiClient';
import {
  createStaticOfflineHealth,
  getConfiguredApiBaseUrl,
  setConfiguredApiBaseUrl,
} from '../utils/apiConfig';
import {
  deleteAudioHistoryFromFirestore,
  deletePresetFromFirestore,
  loadUserAudioHistory,
  loadUserPresets,
  loadUserProjects,
  savePresetToFirestore,
  saveProjectToFirestore,
} from '../services/firestoreService';
import { useAuth } from './AuthContext';

export interface NoticeBanner {
  id: string;
  tone: 'info' | 'warning' | 'error' | 'success';
  title: string;
  message: string;
}

interface StudioContextValue {
  activeNav: NavSection;
  setActiveNav: (section: NavSection) => void;
  demoMode: boolean;
  setDemoMode: (enabled: boolean) => void;

  // Backend & Hardware
  apiBaseUrl: string;
  saveApiBaseUrl: (url: string) => Promise<void>;
  health: BackendHealth | null;
  timeoutMs: number;
  setTimeoutMs: (ms: number) => void;
  hardware: HardwareTelemetry | null;
  engines: EngineInfo[];
  voices: VoiceModelInfo[];
  discoveredLanguages: DiscoveredLanguageInfo[];
  piperModelsDir: string | null;
  rvcModelsDir: string | null;
  models: ManagedModel[];
  jobs: ProcessingJob[];
  activeJob: ProcessingJob | null;
  refreshBackendState: () => Promise<void>;
  rescanVoices: () => Promise<void>;
  testBackendConnection: (customTimeout?: number) => Promise<BackendHealth>;
  cancelActiveJob: () => Promise<void>;

  // Projects
  projects: StudioProject[];
  activeProjectId: string;
  activeProject: StudioProject;
  selectProject: (id: string) => void;
  createProject: (name: string, description: string, engine: EngineId, language: string) => Promise<void>;
  updateActiveProjectScript: (scriptText: string) => void;

  // Active Synthesis & Transformation Controls
  selectedEngine: EngineId;
  setSelectedEngine: (engine: EngineId) => void;
  selectedLanguage: string;
  setSelectedLanguage: (lang: string) => void;
  selectedVoiceId: string;
  setSelectedVoiceId: (voiceId: string) => void;
  voiceControls: VoiceTransformControls;
  updateVoiceControl: <K extends keyof VoiceTransformControls>(key: K, value: VoiceTransformControls[K]) => void;
  resetVoiceControls: () => void;

  // Emotion Engine
  emotionConfig: EmotionConfig;
  updateEmotionConfig: (partial: Partial<EmotionConfig>) => void;
  updateProsody: (partial: Partial<EmotionConfig['prosody']>) => void;
  resyncEmotionProsody: () => void;
  resetEmotionConfig: () => void;
  lastEmotionStyleUsed: string | null;

  // Audio Effects & Chains
  audioEffects: AudioEffectState[];
  toggleEffect: (id: AudioEffectId) => void;
  setEffectIntensity: (id: AudioEffectId, intensity: number) => void;
  resetEffects: () => void;
  effectChains: EffectChainPreset[];
  applyEffectChain: (chain: EffectChainPreset) => void;
  saveCurrentEffectChain: (name: string) => void;

  // Export & Mastering
  exportConfig: ExportMasteringConfig;
  updateExportConfig: (partial: Partial<ExportMasteringConfig>) => void;
  resetExportConfig: () => void;

  // Presets
  presets: VoicePreset[];
  recentPresetIds: string[];
  applyPreset: (preset: VoicePreset, navigateToStudio?: boolean) => void;
  savePreset: (preset: Partial<VoicePreset>, existingId?: string) => Promise<VoicePreset>;
  duplicatePreset: (preset: VoicePreset) => Promise<void>;
  deletePreset: (presetId: string) => Promise<void>;
  importPresetsJson: (rawJson: string) => Promise<number>;

  // Uploaded & Generated Audio Workspace
  uploadedAudio: UploadedAudioInfo | null;
  setUploadedAudio: (info: UploadedAudioInfo | null) => void;
  processedPreviewUrl: string | null;
  setProcessedPreviewUrl: (url: string | null) => void;
  conversionOutputFormat: AudioFormat;
  lastConversionJob: ProcessingJob | null;
  ttsOutputUrl: string | null;
  ttsOutputFormat: AudioFormat;
  emotionOutputUrl: string | null;
  dialogueOutputUrl: string | null;
  conversionTranscript: string | null;
  voiceCloningConsent: boolean;
  setVoiceCloningConsent: (accepted: boolean) => void;

  // Multi-character dialogue
  characters: DialogueCharacter[];
  setCharacters: React.Dispatch<React.SetStateAction<DialogueCharacter[]>>;
  dialogueLines: DialogueLine[];
  setDialogueLines: React.Dispatch<React.SetStateAction<DialogueLine[]>>;

  // History
  audioHistory: AudioHistoryItem[];
  deleteHistoryItem: (id: string) => Promise<void>;

  // Processing Actions
  runTtsGeneration: () => Promise<void>;
  previewVoice: (voiceId: string, engine: EngineId, sampleText?: string) => Promise<string | null>;
  runVoiceConversion: (
    targetVoiceId: string,
    conversionEngine?: EngineId,
    rvcOptions?: RvcConversionOptionsInput
  ) => Promise<void>;
  runEmotionProcessing: (auditionText?: string, engineOverride?: EngineId) => Promise<void>;
  runDialogueRender: () => Promise<void>;
  runEffectsProcessing: () => Promise<void>;
  runMastering: () => Promise<void>;
  runModelAction: (
    modelId: string,
    action: 'install' | 'remove' | 'load' | 'unload' | 'check_compatibility'
  ) => Promise<{
    ok: boolean;
    message: string;
    requiresLocalGpuHost?: boolean;
    setupCommand?: string;
    targetDir?: string;
  }>;

  // Feedback Notices
  notice: NoticeBanner | null;
  pushNotice: (tone: NoticeBanner['tone'], title: string, message: string) => void;
  clearNotice: () => void;
}

const StudioContext = createContext<StudioContextValue | null>(null);

export function StudioProvider({ children }: { children: React.ReactNode }) {
  const { user, authReady } = useAuth();

  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');
  const [demoMode, setDemoMode] = useState<boolean>(false);

  const [apiBaseUrl, setApiBaseUrlState] = useState<string>(() => getConfiguredApiBaseUrl());
  const [health, setHealth] = useState<BackendHealth | null>(null);
  const [timeoutMs, setTimeoutMs] = useState<number>(15000);
  const [hardware, setHardware] = useState<HardwareTelemetry | null>(null);
  const [engines, setEngines] = useState<EngineInfo[]>(ENGINE_CATALOG);
  const [liveVoices, setLiveVoices] = useState<VoiceModelInfo[]>([]);
  const [discoveredLanguages, setDiscoveredLanguages] = useState<DiscoveredLanguageInfo[]>([]);
  const [piperModelsDir, setPiperModelsDir] = useState<string | null>(null);
  const [rvcModelsDir, setRvcModelsDir] = useState<string | null>(null);
  const [models, setModels] = useState<ManagedModel[]>(INITIAL_MODEL_REGISTRY);
  const [jobs, setJobs] = useState<ProcessingJob[]>([]);
  const [activeJob, setActiveJob] = useState<ProcessingJob | null>(null);

  const [projects, setProjects] = useState<StudioProject[]>(INITIAL_PROJECTS);
  const [activeProjectId, setActiveProjectId] = useState<string>(INITIAL_PROJECTS[0].id);

  const [selectedEngine, setSelectedEngineState] = useState<EngineId>('cloud_neural');
  const [selectedLanguage, setSelectedLanguage] = useState<string>('en');
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>('vf-cloud-kore');
  const [voiceControls, setVoiceControls] = useState<VoiceTransformControls>(DEFAULT_VOICE_CONTROLS);
  const [emotionConfig, setEmotionConfig] = useState<EmotionConfig>(DEFAULT_EMOTION_CONFIG);
  const [audioEffects, setAudioEffects] = useState<AudioEffectState[]>(DEFAULT_AUDIO_EFFECTS);
  const [effectChains, setEffectChains] = useState<EffectChainPreset[]>(DEFAULT_EFFECT_CHAINS);
  const [exportConfig, setExportConfig] = useState<ExportMasteringConfig>(DEFAULT_EXPORT_CONFIG);

  const [presets, setPresets] = useState<VoicePreset[]>(BUILT_IN_PRESETS);
  const [recentPresetIds, setRecentPresetIds] = useState<string[]>([
    'preset-06-professional-podcast',
    'preset-01-horror-narrator',
    'preset-09-documentary-narrator',
  ]);

  const [uploadedAudio, setUploadedAudio] = useState<UploadedAudioInfo | null>(null);
  const [processedPreviewUrl, setProcessedPreviewUrlState] = useState<string | null>(null);
  const [conversionOutputFormat, setConversionOutputFormat] = useState<AudioFormat>('wav');
  const [lastConversionJob, setLastConversionJob] = useState<ProcessingJob | null>(null);
  const [ttsOutputUrl, setTtsOutputUrl] = useState<string | null>(null);
  const [ttsOutputFormat, setTtsOutputFormat] = useState<AudioFormat>('wav');
  const [emotionOutputUrl, setEmotionOutputUrl] = useState<string | null>(null);
  const [lastEmotionStyleUsed, setLastEmotionStyleUsed] = useState<string | null>(null);
  const [dialogueOutputUrl, setDialogueOutputUrl] = useState<string | null>(null);
  const [conversionTranscript, setConversionTranscript] = useState<string | null>(null);
  const [voiceCloningConsent, setVoiceCloningConsent] = useState<boolean>(false);

  const [characters, setCharacters] = useState<DialogueCharacter[]>(INITIAL_DIALOGUE_CHARACTERS);
  const [dialogueLines, setDialogueLines] = useState<DialogueLine[]>(INITIAL_DIALOGUE_LINES);
  const [liveHistory, setLiveHistory] = useState<AudioHistoryItem[]>([]);
  const [notice, setNotice] = useState<NoticeBanner | null>(null);

  const scriptSaveTimerRef = useRef<number | null>(null);
  const lastBlobUrlRef = useRef<string | null>(null);
  const pollingAbortRef = useRef<boolean>(false);

  const setProcessedPreviewUrl = useCallback((url: string | null) => {
    if (lastBlobUrlRef.current && lastBlobUrlRef.current.startsWith('blob:') && lastBlobUrlRef.current !== url) {
      URL.revokeObjectURL(lastBlobUrlRef.current);
    }
    lastBlobUrlRef.current = url && url.startsWith('blob:') ? url : null;
    setProcessedPreviewUrlState(url);
  }, []);

  const pushNotice = useCallback((tone: NoticeBanner['tone'], title: string, message: string) => {
    setNotice({ id: `${Date.now()}`, tone, title, message });
  }, []);

  const clearNotice = useCallback(() => setNotice(null), []);

  // Effective voices: real server voices (Cloud Neural + connected Python voices),
  // plus explicitly labeled Demo Mode fixtures ONLY when Demo Mode is toggled ON.
  const voices: VoiceModelInfo[] = demoMode
    ? [...liveVoices, ...DEMO_VOICE_CATALOG.filter((dv) => !liveVoices.some((lv) => lv.id === dv.id))]
    : liveVoices;

  const audioHistory: AudioHistoryItem[] = demoMode ? [...liveHistory, ...DEMO_HISTORY_ITEMS] : liveHistory;

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0];

  const appendHistoryFromJob = useCallback(
    (job: ProcessingJob, title: string, fallbackEngine: string, fallbackVoice: string) => {
      if (!job.outputUrl) return;
      const entry: AudioHistoryItem = {
        id: `hist_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        projectId: activeProject.id,
        title: title.slice(0, 140),
        kind: job.kind === 'emotion' ? 'tts' : job.kind,
        engine: job.engineUsed || fallbackEngine,
        voiceName: job.voiceName || fallbackVoice,
        format: job.outputFormat ?? 'wav',
        durationSec: job.durationSec ?? 0,
        sampleRate: job.sampleRate ?? 24000,
        storageRef: job.outputUrl,
        createdAt: new Date().toISOString(),
      };
      setLiveHistory((prev) => [entry, ...prev].slice(0, 100));
    },
    [activeProject.id]
  );

  const refreshBackendState = useCallback(async () => {
    try {
      const [h, hw, eng, v, m, j, p] = await Promise.all([
        apiClient.getHealth(),
        apiClient.getHardware(),
        apiClient.getEngines(),
        apiClient.getVoices(),
        apiClient.getModels(),
        apiClient.getJobs(),
        apiClient.getPresets(),
      ]);
      setHealth(h);
      if (typeof h.timeoutMs === 'number') setTimeoutMs(h.timeoutMs);
      setHardware(hw);
      setEngines(eng.engines);
      setLiveVoices(v.voices);
      setDiscoveredLanguages(v.languages ?? []);
      setPiperModelsDir(v.modelsDir ?? h.piperRuntime?.modelsDir ?? null);
      setRvcModelsDir(v.rvcModelsDir ?? h.rvcRuntime?.modelsDir ?? null);
      setModels(m.models);
      setJobs(j.jobs);
      setPresets(p.presets);
    } catch (err) {
      const msg = err instanceof Error ? err.message : undefined;
      setHealth(createStaticOfflineHealth(msg));
      setHardware(null);
      setEngines(ENGINE_CATALOG.map((e) => ({ ...e, status: 'offline' })));
      setLiveVoices([]);
      setModels(
        INITIAL_MODEL_REGISTRY.map((m) => ({
          ...m,
          installStatus: 'not_installed',
          loadStatus: 'unloaded',
        }))
      );
    }
  }, []);

  const saveApiBaseUrl = useCallback(
    async (rawUrl: string) => {
      try {
        const normalized = setConfiguredApiBaseUrl(rawUrl);
        setApiBaseUrlState(normalized);
        await refreshBackendState();
        pushNotice(
          'info',
          normalized ? 'API Server URL Saved' : 'Same-Origin API Mode Restored',
          normalized
            ? `Connecting to ${normalized}.`
            : 'Using the current host origin for /api requests.'
        );
      } catch (err) {
        pushNotice(
          'error',
          'Invalid API Server URL',
          err instanceof Error ? err.message : 'Enter a valid http:// or https:// URL.'
        );
      }
    },
    [refreshBackendState, pushNotice]
  );

  const rescanVoices = useCallback(async () => {
    try {
      const res = await apiClient.rescanVoices();
      setLiveVoices(res.voices);
      setDiscoveredLanguages(res.languages ?? []);
      setPiperModelsDir(res.modelsDir ?? null);
      setRvcModelsDir(res.rvcModelsDir ?? null);
      await refreshBackendState();
      const piperCount = res.voices.filter((v) => v.engine === 'piper').length;
      const rvcCount = res.voices.filter((v) => v.engine === 'rvc').length;
      const langCount = (res.languages ?? []).length;
      if (piperCount > 0 || rvcCount > 0) {
        pushNotice(
          'success',
          'Local Voice Models Discovered',
          `Discovered ${piperCount} Piper ONNX voice${piperCount === 1 ? '' : 's'} (${langCount} lang${langCount === 1 ? '' : 's'}) and ${rvcCount} RVC v2 checkpoint${rvcCount === 1 ? '' : 's'}.`
        );
      } else {
        pushNotice(
          'warning',
          'No Local Voice Models Found',
          `Scanned Piper (${res.modelsDir || 'models/piper'}) and RVC (${res.rvcModelsDir || 'models/rvc'}) directories and found 0 installed checkpoints.`
        );
      }
    } catch (err) {
      const e = err as Error & { offline?: boolean };
      pushNotice(
        e.offline ? 'warning' : 'error',
        e.offline ? 'Local Python Engine Offline' : 'Model Rescan Failed',
        e.message
      );
    }
  }, [refreshBackendState, pushNotice]);

  useEffect(() => {
    void refreshBackendState();
    const interval = window.setInterval(() => {
      void apiClient.getHardware().then(setHardware).catch(() => {});
    }, 10000);
    return () => {
      window.clearInterval(interval);
      pollingAbortRef.current = true;
    };
  }, [refreshBackendState]);

  // Sync signed-in user's Firestore data (projects, custom presets, history metadata)
  useEffect(() => {
    if (!authReady || !user?.uid) return;
    let cancelled = false;
    (async () => {
      try {
        const [cloudProjects, cloudPresets, cloudHistory] = await Promise.all([
          loadUserProjects(user.uid),
          loadUserPresets(user.uid),
          loadUserAudioHistory(user.uid),
        ]);
        if (cancelled) return;
        if (cloudProjects.length > 0) {
          setProjects(cloudProjects);
          setActiveProjectId(cloudProjects[0].id);
        }
        if (cloudPresets.length > 0) {
          setPresets((prev) => {
            const existingIds = new Set(cloudPresets.map((cp) => cp.id));
            return [...cloudPresets, ...prev.filter((p) => !existingIds.has(p.id))];
          });
        }
        if (cloudHistory.length > 0) {
          setLiveHistory(cloudHistory);
        }
      } catch (err) {
        console.error('Firestore initial sync error:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authReady, user?.uid]);

  const testBackendConnection = useCallback(
    async (customTimeout?: number) => {
      try {
        const result = await apiClient.testBackend(customTimeout ?? timeoutMs);
        setHealth(result);
        setTimeoutMs(result.timeoutMs);
        await refreshBackendState();
        if (result.pythonEngine === 'online') {
          pushNotice('success', 'Python GPU Engine Connected', `Connected (${result.engineVersion}) in ${result.latencyMs ?? 0}ms.`);
        } else if (result.cloudEngine === 'online') {
          pushNotice(
            'info',
            'Cloud Neural Active · Local Python GPU Offline',
            'Built-in VoiceForge Neural Cloud is online for instant TTS, voice re-synthesis, and dialogue rendering. Optional local Python GPU host is currently disconnected.'
          );
        } else {
          pushNotice(
            'warning',
            'AI Backend Offline',
            result.error || 'No active speech synthesis backend detected.'
          );
        }
        return result;
      } catch (err) {
        const offlineHealth = createStaticOfflineHealth(err instanceof Error ? err.message : undefined);
        setHealth(offlineHealth);
        setHardware(null);
        pushNotice(
          'warning',
          'AI Backend Offline',
          offlineHealth.error || 'Unable to reach the VoiceForge Node.js API server.'
        );
        return offlineHealth;
      }
    },
    [timeoutMs, refreshBackendState, pushNotice]
  );

  const setSelectedEngine = useCallback(
    (engine: EngineId) => {
      setSelectedEngineState(engine);
      const engInfo = engines.find((e) => e.id === engine) ?? ENGINE_CATALOG.find((e) => e.id === engine);
      if (engInfo && engInfo.supportedLanguages.length > 0 && !engInfo.supportedLanguages.includes(selectedLanguage)) {
        setSelectedLanguage(engInfo.supportedLanguages[0] || 'en');
      }
      const compatible = voices.filter((v) => v.engine === engine);
      if (compatible.length > 0) {
        setSelectedVoiceId(compatible[0].id);
      } else {
        setSelectedVoiceId('');
      }
    },
    [engines, selectedLanguage, voices]
  );

  const selectProject = useCallback(
    (id: string) => {
      const target = projects.find((p) => p.id === id);
      if (!target) return;
      setActiveProjectId(id);
      setSelectedEngineState(target.engine);
      setSelectedLanguage(target.language);
    },
    [projects]
  );

  const createProject = useCallback(
    async (name: string, description: string, engine: EngineId, language: string) => {
      const trimmed = name.trim();
      if (!trimmed) {
        pushNotice('error', 'Project Name Required', 'Enter a project name before creating a project.');
        return;
      }
      const now = new Date().toISOString();
      const newProject: StudioProject = {
        id: `proj_${Date.now().toString(36)}`,
        ownerId: user?.uid,
        name: trimmed.slice(0, 120),
        description: description.trim().slice(0, 500),
        engine,
        language,
        scriptText: '',
        status: 'active',
        createdAt: now,
        updatedAt: now,
      };
      setProjects((prev) => [newProject, ...prev]);
      setActiveProjectId(newProject.id);
      setSelectedEngineState(engine);
      setSelectedLanguage(language);

      if (user?.uid) {
        try {
          await saveProjectToFirestore(user.uid, newProject, true);
        } catch (err) {
          pushNotice('error', 'Cloud Sync Failed', err instanceof Error ? err.message : 'Unable to save project to Firestore.');
          return;
        }
      }
      pushNotice('success', 'Project Created', `"${newProject.name}" is now active.`);
    },
    [user?.uid, pushNotice]
  );

  const updateActiveProjectScript = useCallback(
    (scriptText: string) => {
      const clamped = scriptText.slice(0, 20000);
      setProjects((prev) =>
        prev.map((p) =>
          p.id === activeProjectId ? { ...p, scriptText: clamped, updatedAt: new Date().toISOString() } : p
        )
      );

      if (user?.uid) {
        if (scriptSaveTimerRef.current) window.clearTimeout(scriptSaveTimerRef.current);
        const currentProj = projects.find((p) => p.id === activeProjectId);
        if (currentProj && currentProj.ownerId === user.uid) {
          scriptSaveTimerRef.current = window.setTimeout(() => {
            void saveProjectToFirestore(user.uid, { ...currentProj, scriptText: clamped }, false).catch(() => {});
          }, 1500);
        }
      }
    },
    [activeProjectId, user?.uid, projects]
  );

  const updateVoiceControl = useCallback(
    <K extends keyof VoiceTransformControls>(key: K, value: VoiceTransformControls[K]) => {
      setVoiceControls((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  const resetVoiceControls = useCallback(() => {
    setVoiceControls(DEFAULT_VOICE_CONTROLS);
    pushNotice('info', 'Voice Controls Reset', 'Pitch, formant, and vocal sculpting sliders returned to neutral.');
  }, [pushNotice]);

  const updateEmotionConfig = useCallback((partial: Partial<EmotionConfig>) => {
    setEmotionConfig((prev) => {
      const merged: EmotionConfig = { ...prev, ...partial };
      return {
        ...merged,
        prosody: partial.prosody ? { ...merged.prosody, ...partial.prosody } : blendEmotionProsody(merged),
      };
    });
  }, []);

  const updateProsody = useCallback((partial: Partial<EmotionConfig['prosody']>) => {
    setEmotionConfig((prev) => ({
      ...prev,
      prosody: { ...prev.prosody, ...partial },
    }));
  }, []);

  const resyncEmotionProsody = useCallback(() => {
    setEmotionConfig((prev) => ({
      ...prev,
      prosody: blendEmotionProsody(prev),
    }));
  }, []);

  const resetEmotionConfig = useCallback(() => {
    setEmotionConfig(DEFAULT_EMOTION_CONFIG);
  }, []);

  const toggleEffect = useCallback((id: AudioEffectId) => {
    setAudioEffects((prev) => prev.map((fx) => (fx.id === id ? { ...fx, enabled: !fx.enabled } : fx)));
  }, []);

  const setEffectIntensity = useCallback((id: AudioEffectId, intensity: number) => {
    setAudioEffects((prev) =>
      prev.map((fx) => (fx.id === id ? { ...fx, intensity: Math.max(0, Math.min(100, intensity)) } : fx))
    );
  }, []);

  const resetEffects = useCallback(() => {
    setAudioEffects(DEFAULT_AUDIO_EFFECTS);
    pushNotice('info', 'Effects Reset', 'All 14 audio effect processors returned to default studio values.');
  }, [pushNotice]);

  const applyEffectChain = useCallback(
    (chain: EffectChainPreset) => {
      const map = new Map(chain.effects.map((e) => [e.id, e]));
      setAudioEffects((prev) =>
        prev.map((fx) => {
          const override = map.get(fx.id);
          if (!override) return { ...fx, enabled: false };
          return { ...fx, enabled: override.enabled, intensity: override.intensity };
        })
      );
      pushNotice('info', 'Effect Chain Loaded', `Applied "${chain.name}" to the audio rack.`);
    },
    [pushNotice]
  );

  const saveCurrentEffectChain = useCallback(
    (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const newChain: EffectChainPreset = {
        id: `chain_${Date.now().toString(36)}`,
        name: trimmed.slice(0, 80),
        effects: audioEffects.filter((e) => e.enabled).map((e) => ({ id: e.id, enabled: e.enabled, intensity: e.intensity })),
      };
      setEffectChains((prev) => [newChain, ...prev]);
      pushNotice('success', 'Effect Chain Saved', `Saved custom chain "${newChain.name}".`);
    },
    [audioEffects, pushNotice]
  );

  const updateExportConfig = useCallback((partial: Partial<ExportMasteringConfig>) => {
    setExportConfig((prev) => ({ ...prev, ...partial }));
  }, []);

  const resetExportConfig = useCallback(() => {
    setExportConfig(DEFAULT_EXPORT_CONFIG);
    pushNotice('info', 'Export Defaults Reset', 'Format, sample rate, LUFS target, and limiter ceiling restored.');
  }, [pushNotice]);

  const applyPreset = useCallback(
    (preset: VoicePreset, navigateToStudio = true) => {
      // If Python GPU host is offline and Cloud Neural is active, adapt built-in preset to cloud_neural seamlessly unless user specifically wants RVC conversion
      const resolvedEngine: EngineId =
        preset.engine !== 'rvc' && health?.pythonEngine !== 'online' && health?.cloudEngine === 'online'
          ? 'cloud_neural'
          : preset.engine;
      setSelectedEngineState(resolvedEngine);
      setSelectedVoiceId(resolvedEngine === 'cloud_neural' && !preset.voiceModel.startsWith('vf-cloud-') ? 'vf-cloud-charon' : preset.voiceModel);
      setVoiceControls((prev) => ({
        ...prev,
        mode: preset.genderTransform,
        pitchShift: preset.pitch,
        formantShift: preset.formant,
        speed: preset.speakingSpeed,
      }));
      setEmotionConfig((prev) => {
        const next: EmotionConfig = {
          ...prev,
          primaryEmotion: preset.primaryEmotion,
          primaryIntensity: preset.emotionIntensity,
        };
        return { ...next, prosody: blendEmotionProsody(next) };
      });

      if (preset.effects && preset.effects.length > 0) {
        const fxMap = new Map(preset.effects.map((e) => [e.id, e]));
        setAudioEffects((prev) =>
          prev.map((fx) => {
            const match = fxMap.get(fx.id);
            return match ? { ...fx, enabled: match.enabled, intensity: match.intensity } : { ...fx, enabled: false };
          })
        );
      }

      if (preset.mastering) {
        setExportConfig((prev) => ({
          ...prev,
          loudnessNormalization: preset.mastering.loudnessNormalization,
          targetLufs: preset.mastering.targetLufs,
          peakLimiting: preset.mastering.peakLimiting,
        }));
      }

      setRecentPresetIds((prev) => [preset.id, ...prev.filter((id) => id !== preset.id)].slice(0, 6));
      if (navigateToStudio) {
        setActiveNav(preset.engine === 'rvc' ? 'voice-transformer' : 'voice-studio');
      }
      pushNotice('info', 'Preset Loaded', `"${preset.name}" parameters applied to the workstation.`);
    },
    [pushNotice, health?.pythonEngine, health?.cloudEngine]
  );

  const savePreset = useCallback(
    async (presetData: Partial<VoicePreset>, existingId?: string): Promise<VoicePreset> => {
      const saved = existingId
        ? await apiClient.updatePreset(existingId, presetData)
        : await apiClient.createPreset(presetData);

      setPresets((prev) => {
        if (existingId) {
          return prev.map((p) => (p.id === existingId ? saved : p));
        }
        return [saved, ...prev];
      });

      if (user?.uid) {
        await savePresetToFirestore(user.uid, { ...saved, ownerId: user.uid }, !existingId).catch(() => {});
      }

      pushNotice('success', existingId ? 'Preset Updated' : 'Preset Saved', `"${saved.name}" saved to Preset Library.`);
      return saved;
    },
    [user?.uid, pushNotice]
  );

  const duplicatePreset = useCallback(
    async (preset: VoicePreset) => {
      await savePreset({
        ...preset,
        name: `${preset.name} (Copy)`.slice(0, 100),
      });
    },
    [savePreset]
  );

  const deletePreset = useCallback(
    async (presetId: string) => {
      await apiClient.deletePreset(presetId);
      setPresets((prev) => prev.filter((p) => p.id !== presetId));
      if (user?.uid) {
        await deletePresetFromFirestore(presetId).catch(() => {});
      }
      pushNotice('info', 'Preset Deleted', 'Custom preset removed.');
    },
    [user?.uid, pushNotice]
  );

  const importPresetsJson = useCallback(
    async (rawJson: string): Promise<number> => {
      const parsed = JSON.parse(rawJson);
      const list: Partial<VoicePreset>[] = Array.isArray(parsed) ? parsed : [parsed];
      let imported = 0;
      for (const item of list.slice(0, 25)) {
        if (item && typeof item.name === 'string' && item.name.trim()) {
          await savePreset(item);
          imported++;
        }
      }
      return imported;
    },
    [savePreset]
  );

  const deleteHistoryItem = useCallback(
    async (id: string) => {
      setLiveHistory((prev) => prev.filter((item) => item.id !== id));
      if (user?.uid && !id.startsWith('demo-')) {
        await deleteAudioHistoryFromFirestore(id).catch(() => {});
      }
      pushNotice('info', 'History Entry Removed', 'Audio history metadata record deleted.');
    },
    [user?.uid, pushNotice]
  );

  const handleBackendAction = useCallback(
    async (
      label: string,
      fn: () => Promise<ProcessingJob>,
      onComplete?: (job: ProcessingJob) => void
    ): Promise<ProcessingJob | null> => {
      pollingAbortRef.current = false;
      try {
        let job = await fn();
        setJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)].slice(0, 25));

        // Poll real asynchronous backend jobs (e.g., Python FastAPI Piper chunked synthesis)
        if (job.status === 'queued' || job.status === 'processing') {
          setActiveJob(job);
          const maxPolls = 400; // ~3 minutes max
          for (let attempt = 0; attempt < maxPolls; attempt++) {
            if (pollingAbortRef.current) break;
            await new Promise((resolve) => window.setTimeout(resolve, 450));
            if (pollingAbortRef.current) break;

            try {
              const updated = await apiClient.getJob(job.id);
              job = updated;
              setJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)].slice(0, 25));
              if (job.status === 'queued' || job.status === 'processing') {
                setActiveJob(job);
                continue;
              }
              break;
            } catch (pollErr) {
              const pe = pollErr as Error;
              setActiveJob(null);
              pushNotice('error', `${label} Status Lost`, pe.message || 'Lost connection while polling job progress.');
              return null;
            }
          }
        }

        setActiveJob(null);

        if (job.status === 'completed') {
          onComplete?.(job);
          pushNotice('success', `${label} Ready`, job.stage || `Job ${job.id} completed.`);
          return job;
        }

        if (job.status === 'cancelled') {
          pushNotice('info', `${label} Cancelled`, job.stage || `Job ${job.id} was stopped.`);
          return job;
        }

        if (job.status === 'failed') {
          pushNotice('error', `${label} Failed`, job.error || job.stage || 'Synthesis job failed on backend.');
          return null;
        }

        pushNotice('info', `${label} Updated`, job.stage || `Job ${job.id} status: ${job.status}.`);
        return job;
      } catch (err) {
        const e = err as Error & { offline?: boolean; job?: ProcessingJob };
        if (e.job) {
          setJobs((prev) => [e.job!, ...prev.filter((j) => j.id !== e.job!.id)].slice(0, 25));
        }
        setActiveJob(null);
        pushNotice(
          e.offline ? 'warning' : 'error',
          e.offline ? 'Engine Offline — Audio Not Generated' : `${label} Failed`,
          e.message
        );
        return null;
      }
    },
    [pushNotice]
  );

  const runTtsGeneration = useCallback(async () => {
    const targetEngine: EngineId = selectedEngine === 'rvc' ? 'cloud_neural' : selectedEngine;
    const voiceToUse =
      selectedVoiceId || (targetEngine === 'cloud_neural' ? 'vf-cloud-kore' : '');
    if (!voiceToUse) {
      pushNotice(
        'warning',
        'No Compatible Voice Selected',
        targetEngine === 'piper'
          ? 'No installed Piper ONNX voice model is selected. Install .onnx + .onnx.json files on your Python host and click Rescan Voices.'
          : 'Select a compatible voice model before generating audio.'
      );
      return;
    }

    await handleBackendAction(
      'Speech Synthesis',
      () =>
        apiClient.generateTts({
          text: activeProject.scriptText,
          engine: targetEngine,
          language: selectedLanguage,
          voiceId: voiceToUse,
          speakingSpeed: voiceControls.speed,
          pitch: voiceControls.pitchShift,
          formant: voiceControls.formantShift,
          genderTransform: voiceControls.mode,
          emotion: emotionConfig,
          voiceControls,
          effects: audioEffects.filter((e) => e.enabled),
          exportConfig,
        }),
      (job) => {
        if (job.outputUrl) {
          setTtsOutputUrl(job.outputUrl);
          setTtsOutputFormat(job.outputFormat ?? exportConfig.format ?? 'wav');
          appendHistoryFromJob(job, `${activeProject.name} — TTS`, targetEngine, job.voiceName || voiceToUse);
        }
      }
    );
  }, [
    handleBackendAction,
    activeProject.scriptText,
    activeProject.name,
    selectedEngine,
    selectedLanguage,
    selectedVoiceId,
    voiceControls,
    emotionConfig,
    audioEffects,
    exportConfig,
    appendHistoryFromJob,
    pushNotice,
  ]);

  const previewVoice = useCallback(
    async (voiceId: string, engine: EngineId, sampleText?: string): Promise<string | null> => {
      if (engine !== 'cloud_neural' && health?.pythonEngine !== 'online') {
        pushNotice(
          'warning',
          'Preview Requires Local Python Engine',
          'Connect your local Python FastAPI Piper server with installed .onnx voice models, or switch to VoiceForge Neural Cloud for instant auditioning.'
        );
        return null;
      }
      const line =
        sampleText?.trim() ||
        'VoiceForge studio check. Measuring vocal clarity, warmth, and broadcast presence.';
      const job = await handleBackendAction(
        'Voice Preview',
        () =>
          apiClient.previewTts({
            text: line,
            engine,
            language: selectedLanguage,
            voiceId,
            speakingSpeed: voiceControls.speed,
            pitch: voiceControls.pitchShift,
            emotion: emotionConfig,
          }),
        (completed) => {
          if (completed.outputUrl) {
            setTtsOutputUrl(completed.outputUrl);
            setTtsOutputFormat(completed.outputFormat ?? 'wav');
          }
        }
      );
      return job?.outputUrl ?? null;
    },
    [health?.pythonEngine, handleBackendAction, selectedLanguage, voiceControls.speed, voiceControls.pitchShift, emotionConfig, pushNotice]
  );

  const runVoiceConversion = useCallback(
    async (
      targetVoiceId: string,
      conversionEngine?: EngineId,
      rvcOptions?: RvcConversionOptionsInput
    ) => {
      const engineToUse: EngineId =
        conversionEngine ??
        (targetVoiceId.startsWith('vf-cloud-')
          ? 'cloud_neural'
          : selectedEngine === 'openvoice'
            ? 'openvoice'
            : 'rvc');

      if (!targetVoiceId) {
        pushNotice(
          'warning',
          'Target Voice Required',
          engineToUse === 'rvc'
            ? 'No RVC v2 (.pth) target model is selected. Place .pth checkpoints in your Python RVC models folder and click Rescan Models.'
            : 'Select a target voice model before converting.'
        );
        return;
      }

      const targetFormat: AudioFormat = rvcOptions?.outputFormat ?? exportConfig.format ?? 'wav';

      await handleBackendAction(
        engineToUse === 'rvc' ? 'RVC Voice Conversion' : 'Voice Transformation',
        () =>
          apiClient.convertVoice({
            sourceUploadId: uploadedAudio?.id,
            targetVoiceId,
            engine: engineToUse,
            genderTransform: voiceControls.mode,
            pitch: voiceControls.pitchShift,
            formant: voiceControls.formantShift,
            f0Method: rvcOptions?.f0Method ?? 'rmvpe',
            indexRate: rvcOptions?.indexRate ?? 0.75,
            filterRadius: rvcOptions?.filterRadius ?? 3,
            rmsMixRate: rvcOptions?.rmsMixRate ?? 0.25,
            protect: rvcOptions?.protect ?? 0.33,
            resample48k: rvcOptions?.resample48k ?? true,
            noiseReduction: rvcOptions?.noiseReduction ?? false,
            normalizeOut: rvcOptions?.normalizeOut ?? true,
            vadEnabled: rvcOptions?.vadEnabled ?? true,
            sampleRate: exportConfig.sampleRate,
            targetLufs: exportConfig.targetLufs,
            voiceControls,
            emotion: emotionConfig,
            outputFormat: targetFormat,
            consentConfirmed: voiceCloningConsent,
          }),
        (job) => {
          if (job.outputUrl) {
            setProcessedPreviewUrl(job.outputUrl);
            setConversionOutputFormat(job.outputFormat ?? targetFormat);
            setLastConversionJob(job);
            setConversionTranscript(job.transcript ?? null);
            appendHistoryFromJob(
              job,
              `Converted · ${uploadedAudio?.originalName || 'Audio Take'}`,
              engineToUse,
              job.voiceName || targetVoiceId
            );
          }
        }
      );
    },
    [
      handleBackendAction,
      uploadedAudio?.id,
      uploadedAudio?.originalName,
      selectedEngine,
      voiceControls,
      emotionConfig,
      exportConfig.format,
      exportConfig.sampleRate,
      exportConfig.targetLufs,
      voiceCloningConsent,
      setProcessedPreviewUrl,
      appendHistoryFromJob,
      pushNotice,
    ]
  );

  const runEmotionProcessing = useCallback(
    async (auditionText?: string, engineOverride?: EngineId) => {
      const engineForEmotion: EngineId = engineOverride ?? selectedEngine;
      const compatibility = validateEmotionCompatibility(engineForEmotion, emotionConfig);
      if (!compatibility.compatible) {
        pushNotice(
          'warning',
          'Natural Emotion Unsupported by Selected Model',
          compatibility.reason ||
            `${compatibility.engineName} cannot generate natural human emotions. Switch to VoiceForge Neural Cloud, XTTS v2, or OpenVoice v2.`
        );
        return;
      }

      const voiceForEmotion =
        engineForEmotion === 'cloud_neural'
          ? selectedVoiceId.startsWith('vf-cloud-')
            ? selectedVoiceId
            : 'vf-cloud-kore'
          : selectedVoiceId;

      await handleBackendAction(
        'Emotion Engine',
        () =>
          apiClient.applyEmotion({
            engine: engineForEmotion,
            text: auditionText || activeProject.scriptText.slice(0, 320),
            voiceId: voiceForEmotion,
            language: selectedLanguage,
            sourceUploadId: uploadedAudio?.id ?? null,
            emotion: emotionConfig,
            voiceControls,
          }),
        (job) => {
          const styledJob = job as ProcessingJob & { styleUsed?: string };
          if (styledJob.styleUsed) {
            setLastEmotionStyleUsed(styledJob.styleUsed);
          }
          if (job.outputUrl) {
            setEmotionOutputUrl(job.outputUrl);
            appendHistoryFromJob(
              job,
              `Emotion · ${emotionConfig.primaryEmotion.replace(/_/g, ' ')}`,
              engineForEmotion,
              job.voiceName || voiceForEmotion
            );
          }
        }
      );
    },
    [
      handleBackendAction,
      selectedEngine,
      activeProject.scriptText,
      selectedVoiceId,
      selectedLanguage,
      uploadedAudio?.id,
      emotionConfig,
      voiceControls,
      appendHistoryFromJob,
      pushNotice,
    ]
  );

  const runDialogueRender = useCallback(async () => {
    const cues = dialogueLines
      .filter((l) => l.text.trim().length > 0)
      .map((line) => {
        const speaker = characters.find((c) => c.id === line.characterId) ?? characters[0];
        return {
          speakerName: speaker?.name ?? 'Speaker',
          voiceId: speaker?.voiceId ?? 'vf-cloud-kore',
          genderTransform: speaker?.genderTransform ?? 'natural_voice',
          text: line.text,
          emotion: line.emotion,
          emotionIntensity: line.emotionIntensity,
          speakingSpeed: line.speakingSpeed,
          pitch: speaker?.pitch ?? 0,
          pauseAfterMs: line.pauseAfterMs,
        };
      });

    await handleBackendAction(
      'Dialogue Mixdown',
      () => apiClient.renderDialogue({ cues }),
      (job) => {
        if (job.outputUrl) {
          setDialogueOutputUrl(job.outputUrl);
          appendHistoryFromJob(job, `Dialogue Scene (${cues.length} cues)`, 'cloud_neural', `${cues.length} Speakers`);
        }
      }
    );
  }, [dialogueLines, characters, handleBackendAction, appendHistoryFromJob]);

  const runEffectsProcessing = useCallback(async () => {
    await handleBackendAction(
      'Backend Audio DSP',
      () =>
        apiClient.applyEffects({
          sourceUploadId: uploadedAudio?.id ?? null,
          voiceControls,
          effects: audioEffects,
        }),
      (job) => {
        if (job.outputUrl) {
          setProcessedPreviewUrl(job.outputUrl);
          appendHistoryFromJob(job, `DSP Rack · ${uploadedAudio?.originalName || 'Audio'}`, 'dsp', 'Studio Rack');
        }
      }
    );
  }, [handleBackendAction, uploadedAudio?.id, uploadedAudio?.originalName, voiceControls, audioEffects, setProcessedPreviewUrl, appendHistoryFromJob]);

  const runMastering = useCallback(async () => {
    await handleBackendAction(
      'Audio Mastering',
      () =>
        apiClient.masterAudio({
          sourceUploadId: uploadedAudio?.id ?? null,
          exportConfig,
        }),
      (job) => {
        if (job.outputUrl) {
          setProcessedPreviewUrl(job.outputUrl);
          appendHistoryFromJob(job, `Mastered (${exportConfig.targetLufs} LUFS)`, 'master', 'Mastering Chain');
        }
      }
    );
  }, [handleBackendAction, uploadedAudio?.id, exportConfig, setProcessedPreviewUrl, appendHistoryFromJob]);

  const cancelActiveJob = useCallback(async () => {
    if (!activeJob) return;
    pollingAbortRef.current = true;
    await apiClient.cancelJob(activeJob.id).catch(() => {});
    setJobs((prev) =>
      prev.map((j) => (j.id === activeJob.id ? { ...j, status: 'cancelled', stage: 'Cancelled by user' } : j))
    );
    setActiveJob(null);
    pushNotice('info', 'Processing Cancelled', `Stopped job ${activeJob.id}.`);
  }, [activeJob, pushNotice]);

  // Poll /api/models smoothly while any model checkpoint is actively downloading
  const hasActiveModelDownload = useMemo(
    () => models.some((m) => m.installStatus === 'downloading'),
    [models]
  );

  useEffect(() => {
    if (!hasActiveModelDownload) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await apiClient.getModels();
        setModels(res.models);
        if (!res.models.some((m) => m.installStatus === 'downloading')) {
          await refreshBackendState();
        }
      } catch {
        // ignore transient polling error
      }
    }, 900);
    return () => window.clearInterval(timer);
  }, [hasActiveModelDownload, refreshBackendState]);

  const runModelAction = useCallback(
    async (modelId: string, action: 'install' | 'remove' | 'load' | 'unload' | 'check_compatibility') => {
      try {
        const res = await apiClient.runModelAction(modelId, action);
        await refreshBackendState();
        const message =
          typeof res.message === 'string' && res.message.trim().length > 0
            ? res.message
            : `Executed "${action}" on ${modelId}.`;
        const isStartingDownload = res.status === 'downloading';
        pushNotice(
          isStartingDownload ? 'info' : 'success',
          isStartingDownload
            ? 'Downloading Model Checkpoint'
            : action === 'check_compatibility'
              ? 'Compatibility Check Complete'
              : 'Model Action Completed',
          message
        );
        return {
          ok: true,
          message,
          requiresLocalGpuHost: Boolean(res.requiresLocalGpuHost),
          setupCommand: typeof res.setupCommand === 'string' ? res.setupCommand : undefined,
          targetDir: typeof res.targetDir === 'string' ? res.targetDir : undefined,
        };
      } catch (err) {
        const e = err as Error & {
          offline?: boolean;
          requiresLocalGpuHost?: boolean;
          setupCommand?: string;
          targetDir?: string;
        };
        pushNotice(
          e.offline || e.requiresLocalGpuHost ? 'warning' : 'error',
          e.requiresLocalGpuHost
            ? 'Local GPU Host Required'
            : e.offline
              ? 'Python GPU Host Offline'
              : 'Model Action Failed',
          e.message
        );
        return {
          ok: false,
          message: e.message,
          requiresLocalGpuHost: e.requiresLocalGpuHost,
          setupCommand: e.setupCommand,
          targetDir: e.targetDir,
        };
      }
    },
    [refreshBackendState, pushNotice]
  );

  return (
    <StudioContext.Provider
      value={{
        activeNav,
        setActiveNav,
        demoMode,
        setDemoMode,
        apiBaseUrl,
        saveApiBaseUrl,
        health,
        timeoutMs,
        setTimeoutMs,
        hardware,
        engines,
        voices,
        discoveredLanguages,
        piperModelsDir,
        rvcModelsDir,
        models,
        jobs,
        activeJob,
        refreshBackendState,
        rescanVoices,
        testBackendConnection,
        cancelActiveJob,
        projects,
        activeProjectId,
        activeProject,
        selectProject,
        createProject,
        updateActiveProjectScript,
        selectedEngine,
        setSelectedEngine,
        selectedLanguage,
        setSelectedLanguage,
        selectedVoiceId,
        setSelectedVoiceId,
        voiceControls,
        updateVoiceControl,
        resetVoiceControls,
        emotionConfig,
        updateEmotionConfig,
        updateProsody,
        resyncEmotionProsody,
        resetEmotionConfig,
        lastEmotionStyleUsed,
        audioEffects,
        toggleEffect,
        setEffectIntensity,
        resetEffects,
        effectChains,
        applyEffectChain,
        saveCurrentEffectChain,
        exportConfig,
        updateExportConfig,
        resetExportConfig,
        presets,
        recentPresetIds,
        applyPreset,
        savePreset,
        duplicatePreset,
        deletePreset,
        importPresetsJson,
        uploadedAudio,
        setUploadedAudio,
        processedPreviewUrl,
        setProcessedPreviewUrl,
        conversionOutputFormat,
        lastConversionJob,
        ttsOutputUrl,
        ttsOutputFormat,
        emotionOutputUrl,
        dialogueOutputUrl,
        conversionTranscript,
        voiceCloningConsent,
        setVoiceCloningConsent,
        characters,
        setCharacters,
        dialogueLines,
        setDialogueLines,
        audioHistory,
        deleteHistoryItem,
        runTtsGeneration,
        previewVoice,
        runVoiceConversion,
        runEmotionProcessing,
        runDialogueRender,
        runEffectsProcessing,
        runMastering,
        runModelAction,
        notice,
        pushNotice,
        clearNotice,
      }}
    >
      {children}
    </StudioContext.Provider>
  );
}

export function useStudio() {
  const ctx = useContext(StudioContext);
  if (!ctx) throw new Error('useStudio must be used inside StudioProvider');
  return ctx;
}
