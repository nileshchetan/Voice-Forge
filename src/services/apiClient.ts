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

import { resolveApiUrl } from '../utils/apiConfig';

export interface ApiErrorResponse {
  error: string;
  offline?: boolean;
  details?: string[];
  job?: ProcessingJob;
  requiresLocalGpuHost?: boolean;
  setupCommand?: string;
  targetDir?: string;
}

function normalizeJobAudioUrl<T extends ProcessingJob>(job: T): T {
  if (job && typeof job.outputUrl === 'string' && job.outputUrl.startsWith('/')) {
    return { ...job, outputUrl: resolveApiUrl(job.outputUrl) };
  }
  return job;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const targetUrl = resolveApiUrl(url);
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      ...init,
      headers: {
        ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    const error = new Error(
      'Unable to reach the VoiceForge Node.js API server. If hosted on GitHub Pages, configure a hosted API Server URL in Settings.'
    ) as Error & { offline?: boolean };
    error.offline = true;
    throw error;
  }

  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const data = isJson ? await res.json().catch(() => null) : null;

  if (!res.ok || data === null) {
    const errObj = (data ?? {}) as ApiErrorResponse;
    const isStaticMissingApi = !isJson && (res.status === 404 || res.status === 405 || res.status === 200);
    const error = new Error(
      errObj.error ||
        (isStaticMissingApi
          ? 'No VoiceForge Node.js API backend is running at this host. Configure a hosted API Server URL in Settings or run npm start locally.'
          : `Request failed with status ${res.status}`)
    ) as Error & {
      offline?: boolean;
      status?: number;
      job?: ProcessingJob;
      requiresLocalGpuHost?: boolean;
      setupCommand?: string;
      targetDir?: string;
    };
    error.offline = Boolean(errObj.offline) || isStaticMissingApi;
    error.status = res.status;
    error.job = errObj.job ? normalizeJobAudioUrl(errObj.job) : undefined;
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
  getJobs: async () => {
    const data = await requestJson<{ jobs: ProcessingJob[] }>('/api/jobs');
    return { jobs: data.jobs.map(normalizeJobAudioUrl) };
  },
  getJob: async (jobId: string) =>
    normalizeJobAudioUrl(await requestJson<ProcessingJob>(`/api/jobs/${encodeURIComponent(jobId)}`)),
  cancelJob: (jobId: string) =>
    requestJson<{ cancelled: boolean }>(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' }),
  generateTts: async (payload: Record<string, unknown>) =>
    normalizeJobAudioUrl(
      await requestJson<ProcessingJob>('/api/tts/generate', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    ),
  previewTts: async (payload: Record<string, unknown>) =>
    normalizeJobAudioUrl(
      await requestJson<ProcessingJob>('/api/tts/preview', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    ),
  convertVoice: async (payload: Record<string, unknown>) =>
    normalizeJobAudioUrl(
      await requestJson<ProcessingJob>('/api/voice/convert', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    ),
  getEmotionAdapters: () => requestJson<{ adapters: EmotionAdapterCapability[] }>('/api/emotion/adapters'),
  applyEmotion: async (payload: Record<string, unknown>) =>
    normalizeJobAudioUrl(
      await requestJson<ProcessingJob & { styleUsed?: string }>('/api/emotion/apply', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    ),
  applyEffects: async (payload: Record<string, unknown>) =>
    normalizeJobAudioUrl(
      await requestJson<ProcessingJob>('/api/audio/effects', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    ),
  masterAudio: async (payload: Record<string, unknown>) =>
    normalizeJobAudioUrl(
      await requestJson<ProcessingJob>('/api/audio/master', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    ),
  renderDialogue: async (payload: Record<string, unknown>) =>
    normalizeJobAudioUrl(
      await requestJson<ProcessingJob>('/api/dialogue/render', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    ),
  uploadAudio: async (file: File) => {
    const form = new FormData();
    form.append('audio', file);
    const info = await requestJson<UploadedAudioInfo>('/api/uploads', {
      method: 'POST',
      body: form,
    });
    return {
      ...info,
      url: resolveApiUrl(info.url),
    };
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
