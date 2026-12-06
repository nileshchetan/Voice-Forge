import type {
  BackendHealth,
  DiscoveredLanguageInfo,
  EmotionAdapterCapability,
  EngineInfo,
  HardwareTelemetry,
  ManagedModel,
  ProcessingJob,
  UploadedAudioInfo,
  VoiceModelInfo,
  VoicePreset,
} from '../shared/types';

export interface ApiErrorResponse {
  error: string;
  offline?: boolean;
  details?: string[];
  job?: ProcessingJob;
  requiresLocalGpuHost?: boolean;
  setupCommand?: string;
  targetDir?: string;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers ?? {}),
    },
  });

  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) {
    const errObj = data as ApiErrorResponse;
    const error = new Error(errObj.error || `Request failed with status ${res.status}`) as Error & {
      offline?: boolean;
      status?: number;
      job?: ProcessingJob;
      requiresLocalGpuHost?: boolean;
      setupCommand?: string;
      targetDir?: string;
    };
    error.offline = Boolean(errObj.offline);
    error.status = res.status;
    error.job = errObj.job;
    error.requiresLocalGpuHost = Boolean(errObj.requiresLocalGpuHost);
    error.setupCommand = errObj.setupCommand;
    error.targetDir = errObj.targetDir;
    throw error;
  }
  return data as T;
}

export const apiClient = {
  getHealth: () => requestJson<BackendHealth & { timeoutMs: number }>('/api/health'),
  testBackend: (timeoutMs?: number) =>
    requestJson<BackendHealth & { timeoutMs: number }>('/api/backend/test', {
      method: 'POST',
      body: JSON.stringify(timeoutMs ? { timeoutMs } : {}),
    }),
  getHardware: () => requestJson<HardwareTelemetry>('/api/hardware'),
  getEngines: () => requestJson<{ connected: boolean; engines: EngineInfo[] }>('/api/engines'),
  getVoices: () =>
    requestJson<{
      connected: boolean;
      voices: VoiceModelInfo[];
      languages?: DiscoveredLanguageInfo[];
      modelsDir?: string;
      rvcModelsDir?: string;
    }>('/api/voices'),
  rescanVoices: () =>
    requestJson<{
      connected: boolean;
      voices: VoiceModelInfo[];
      languages: DiscoveredLanguageInfo[];
      modelsDir?: string;
      rvcModelsDir?: string;
    }>('/api/voices/rescan', { method: 'POST' }),
  getModels: () => requestJson<{ connected: boolean; models: ManagedModel[] }>('/api/models'),
  runModelAction: (modelId: string, action: 'install' | 'remove' | 'load' | 'unload' | 'check_compatibility') =>
    requestJson<Record<string, unknown>>(`/api/models/${encodeURIComponent(modelId)}/action`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  getJobs: () => requestJson<{ jobs: ProcessingJob[] }>('/api/jobs'),
  getJob: (jobId: string) => requestJson<ProcessingJob>(`/api/jobs/${encodeURIComponent(jobId)}`),
  cancelJob: (jobId: string) =>
    requestJson<{ cancelled: boolean }>(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' }),
  generateTts: (payload: Record<string, unknown>) =>
    requestJson<ProcessingJob>('/api/tts/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  previewTts: (payload: Record<string, unknown>) =>
    requestJson<ProcessingJob>('/api/tts/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  convertVoice: (payload: Record<string, unknown>) =>
    requestJson<ProcessingJob>('/api/voice/convert', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getEmotionAdapters: () => requestJson<{ adapters: EmotionAdapterCapability[] }>('/api/emotion/adapters'),
  applyEmotion: (payload: Record<string, unknown>) =>
    requestJson<ProcessingJob & { styleUsed?: string }>('/api/emotion/apply', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  applyEffects: (payload: Record<string, unknown>) =>
    requestJson<ProcessingJob>('/api/audio/effects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  masterAudio: (payload: Record<string, unknown>) =>
    requestJson<ProcessingJob>('/api/audio/master', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  renderDialogue: (payload: Record<string, unknown>) =>
    requestJson<ProcessingJob>('/api/dialogue/render', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  uploadAudio: (file: File) => {
    const form = new FormData();
    form.append('audio', file);
    return requestJson<UploadedAudioInfo>('/api/uploads', {
      method: 'POST',
      body: form,
    });
  },
  deleteUpload: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/uploads/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getPresets: () => requestJson<{ presets: VoicePreset[] }>('/api/presets'),
  createPreset: (preset: Partial<VoicePreset>) =>
    requestJson<VoicePreset>('/api/presets', {
      method: 'POST',
      body: JSON.stringify(preset),
    }),
  updatePreset: (id: string, preset: Partial<VoicePreset>) =>
    requestJson<VoicePreset>(`/api/presets/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(preset),
    }),
  deletePreset: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/presets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};
