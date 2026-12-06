import type {
  BackendHealth,
  DiscoveredLanguageInfo,
  EngineInfo,
  ManagedModel,
  ProcessingJob,
  VoiceModelInfo,
} from '../../src/shared/types';
import { CLOUD_NEURAL_VOICES, ENGINE_CATALOG, INITIAL_MODEL_REGISTRY } from '../../src/shared/catalog';
import { isValidDocumentId, rewriteEngineAudioUrl } from '../../src/shared/validation';
import { isCloudVoiceAvailable } from '../services/cloudVoiceService';
import { applyLocalInstallOverlays, detectHostFfmpegVersion, getPiperModelsDir } from '../services/modelInstallerService';
import {
  discoverLocalPiperVoices,
  getLocalPiperDiscoveredLanguages,
  getLocalPiperRuntimeInfo,
} from '../services/localPiperService';

let configuredTimeoutMs = Number(process.env.VOICE_ENGINE_TIMEOUT_MS || 15000);
if (!Number.isFinite(configuredTimeoutMs) || configuredTimeoutMs < 1000 || configuredTimeoutMs > 60000) {
  configuredTimeoutMs = 15000;
}

const activeControllers = new Map<string, AbortController>();

export function getEngineBaseUrl(): string | null {
  const raw = (process.env.VOICE_ENGINE_BASE_URL || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function getEngineTimeoutMs(): number {
  return configuredTimeoutMs;
}

export function setEngineTimeoutMs(ms: number): number {
  const clamped = Math.min(60000, Math.max(1000, Math.round(ms)));
  configuredTimeoutMs = clamped;
  return configuredTimeoutMs;
}

function buildHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...extra,
  };
  const apiKey = (process.env.VOICE_ENGINE_API_KEY || '').trim();
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }
  return headers;
}

export async function proxyJsonToPythonEngine<T>(
  endpointPath: string,
  options: {
    method?: 'GET' | 'POST' | 'DELETE';
    body?: unknown;
    jobId?: string;
    timeoutMs?: number;
  } = {}
): Promise<{ ok: true; data: T; latencyMs: number } | { ok: false; status: number; error: string; offline: boolean }> {
  const baseUrl = getEngineBaseUrl();
  if (!baseUrl) {
    return {
      ok: false,
      status: 503,
      offline: true,
      error:
        'Python AI Voice Engine is not configured (VOICE_ENGINE_BASE_URL is unset on the server). Switch to VoiceForge Neural Cloud for instant server-side synthesis, or start the companion FastAPI GPU service.',
    };
  }

  const normalizedPath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
  const targetUrl = `${baseUrl}${normalizedPath}`;
  const controller = new AbortController();
  const timeout = options.timeoutMs ?? configuredTimeoutMs;
  const timer = setTimeout(() => controller.abort(), timeout);

  if (options.jobId) {
    activeControllers.set(options.jobId, controller);
  }

  const startedAt = Date.now();
  try {
    const response = await fetch(targetUrl, {
      method: options.method ?? 'GET',
      headers: buildHeaders(options.body !== undefined ? { 'Content-Type': 'application/json' } : undefined),
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startedAt;

    if (!response.ok) {
      let detail = `Python AI engine returned HTTP ${response.status}`;
      try {
        const errJson = (await response.json()) as { detail?: string; error?: string };
        if (errJson.detail || errJson.error) {
          detail = errJson.detail || errJson.error || detail;
        }
      } catch {
        // ignore JSON parse failure on non-JSON error body
      }
      return { ok: false, status: response.status, error: detail, offline: false };
    }

    const data = (await response.json()) as T;
    return { ok: true, data, latencyMs };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 503,
      offline: true,
      error: isAbort
        ? `Request to Python AI Voice Engine timed out after ${timeout}ms.`
        : `Cannot reach Python AI Voice Engine (${err instanceof Error ? err.message : 'connection refused'}). Verify the FastAPI server is running.`,
    };
  } finally {
    clearTimeout(timer);
    if (options.jobId) {
      activeControllers.delete(options.jobId);
    }
  }
}

export function rewritePythonJobUrls(job: ProcessingJob): ProcessingJob {
  if (!job.outputUrl) return job;
  return {
    ...job,
    outputUrl: rewriteEngineAudioUrl(job.outputUrl),
  };
}

export async function proxyMultipartToPythonEngine<T>(
  endpointPath: string,
  formData: FormData,
  options: {
    jobId?: string;
    timeoutMs?: number;
  } = {}
): Promise<{ ok: true; data: T; latencyMs: number } | { ok: false; status: number; error: string; offline: boolean }> {
  const baseUrl = getEngineBaseUrl();
  if (!baseUrl) {
    return {
      ok: false,
      status: 503,
      offline: true,
      error:
        'Python AI Voice Engine is not configured (VOICE_ENGINE_BASE_URL is unset on the server). Switch to VoiceForge Neural Cloud for instant speech-to-speech conversion, or start the companion FastAPI GPU service.',
    };
  }

  const normalizedPath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
  const targetUrl = `${baseUrl}${normalizedPath}`;
  const controller = new AbortController();
  const timeout = options.timeoutMs ?? Math.max(configuredTimeoutMs, 45000);
  const timer = setTimeout(() => controller.abort(), timeout);

  if (options.jobId) {
    activeControllers.set(options.jobId, controller);
  }

  const startedAt = Date.now();
  try {
    const response = await fetch(targetUrl, {
      method: 'POST',
      headers: buildHeaders(), // let fetch set multipart boundary Content-Type automatically
      body: formData,
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startedAt;

    if (!response.ok) {
      let detail = `Python AI engine returned HTTP ${response.status}`;
      try {
        const errJson = (await response.json()) as { detail?: string; error?: string };
        if (errJson.detail || errJson.error) {
          detail = errJson.detail || errJson.error || detail;
        }
      } catch {
        // ignore non-JSON error body
      }
      return { ok: false, status: response.status, error: detail, offline: false };
    }

    const data = (await response.json()) as T;
    return { ok: true, data, latencyMs };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 503,
      offline: true,
      error: isAbort
        ? `Audio upload to Python AI Voice Engine timed out after ${timeout}ms.`
        : `Cannot reach Python AI Voice Engine (${err instanceof Error ? err.message : 'connection refused'}). Verify the FastAPI server is running.`,
    };
  } finally {
    clearTimeout(timer);
    if (options.jobId) {
      activeControllers.delete(options.jobId);
    }
  }
}

export async function proxyAudioStreamFromPythonEngine(audioId: string): Promise<
  | { ok: true; buffer: Buffer; contentType: string; contentDisposition?: string }
  | { ok: false; status: number; error: string; offline: boolean }
> {
  if (!isValidDocumentId(audioId)) {
    return { ok: false, status: 400, error: 'Invalid audio file identifier.', offline: false };
  }

  const baseUrl = getEngineBaseUrl();
  if (!baseUrl) {
    return {
      ok: false,
      status: 503,
      offline: true,
      error: 'Python AI Voice Engine is not configured (VOICE_ENGINE_BASE_URL is unset).',
    };
  }

  const controller = new AbortController();
  const timeout = Math.max(configuredTimeoutMs, 30000);
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(`${baseUrl}/audio/${encodeURIComponent(audioId)}`, {
      method: 'GET',
      headers: buildHeaders({ Accept: 'audio/*, application/octet-stream' }),
      signal: controller.signal,
    });

    if (!response.ok) {
      let detail = `Audio fetch failed with HTTP ${response.status}`;
      try {
        const errJson = (await response.json()) as { detail?: string; error?: string };
        if (errJson.detail || errJson.error) detail = errJson.detail || errJson.error || detail;
      } catch {
        // ignore non-JSON error
      }
      return { ok: false, status: response.status, error: detail, offline: false };
    }

    const arrayBuf = await response.arrayBuffer();
    const contentType = response.headers.get('content-type') || 'audio/wav';
    const contentDisposition = response.headers.get('content-disposition') || undefined;
    return {
      ok: true,
      buffer: Buffer.from(arrayBuf),
      contentType,
      contentDisposition,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 503,
      offline: true,
      error: isAbort
        ? 'Timed out streaming audio from Python AI Voice Engine.'
        : `Failed to stream audio from Python AI Voice Engine (${err instanceof Error ? err.message : 'connection error'}).`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function cancelActiveJob(jobId: string): boolean {
  const controller = activeControllers.get(jobId);
  if (!controller) return false;
  controller.abort();
  activeControllers.delete(jobId);
  return true;
}

export function normalizePiperRuntime(raw: unknown): BackendHealth['piperRuntime'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const langs = r.discoveredLanguages ?? r.discovered_languages;
  return {
    available: Boolean(r.available),
    backend: (typeof r.backend === 'string' ? r.backend : 'none') as NonNullable<BackendHealth['piperRuntime']>['backend'],
    ffmpegAvailable: Boolean(r.ffmpegAvailable ?? r.ffmpeg_available),
    discoveredVoices: Number(r.discoveredVoices ?? r.discovered_voices ?? 0),
    discoveredLanguages: Array.isArray(langs) ? langs.map(String) : [],
    modelsDir: String(r.modelsDir ?? r.models_dir ?? ''),
  };
}

export function normalizeRvcRuntime(raw: unknown): BackendHealth['rvcRuntime'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const methods = r.f0Methods ?? r.f0_methods;
  const vramUsed = r.vramUsedGb ?? r.vram_used_gb;
  const vramTotal = r.vramTotalGb ?? r.vram_total_gb;
  const ALLOWED_F0 = new Set(['rmvpe', 'crepe', 'harvest', 'pm']);
  const validMethods = Array.isArray(methods)
    ? methods.map(String).filter((m): m is NonNullable<BackendHealth['rvcRuntime']>['f0Methods'][number] => ALLOWED_F0.has(m))
    : [];
  return {
    available: Boolean(r.available),
    backend: (typeof r.backend === 'string' ? r.backend : 'none') as NonNullable<BackendHealth['rvcRuntime']>['backend'],
    discoveredModels: Number(r.discoveredModels ?? r.discovered_models ?? 0),
    modelsDir: String(r.modelsDir ?? r.models_dir ?? ''),
    gpuAvailable: Boolean(r.gpuAvailable ?? r.gpu_available),
    gpuName: typeof (r.gpuName ?? r.gpu_name) === 'string' ? String(r.gpuName ?? r.gpu_name) : null,
    vramUsedGb: typeof vramUsed === 'number' && Number.isFinite(vramUsed) ? vramUsed : null,
    vramTotalGb: typeof vramTotal === 'number' && Number.isFinite(vramTotal) ? vramTotal : null,
    device: typeof r.device === 'string' ? r.device : 'cpu',
    f0Methods: validMethods,
    ffmpegAvailable: Boolean(r.ffmpegAvailable ?? r.ffmpeg_available),
  };
}

export async function checkPythonEngineHealth(): Promise<BackendHealth> {
  const configured = getEngineBaseUrl() !== null;
  const cloudOnline = isCloudVoiceAvailable();
  const cloudEngine: 'online' | 'offline' = cloudOnline ? 'online' : 'offline';
  const now = new Date().toISOString();

  if (!configured) {
    const localPiper = getLocalPiperRuntimeInfo();
    const hasFfmpeg = detectHostFfmpegVersion() !== null;
    return {
      nodeServer: 'online',
      cloudEngine,
      pythonEngine: 'offline',
      pythonEngineConfigured: false,
      activeBackend: cloudOnline ? 'cloud_neural' : localPiper.available ? 'python_gpu' : 'offline',
      latencyMs: null,
      engineVersion: cloudOnline
        ? localPiper.available
          ? 'VoiceForge Cloud + Built-In Piper ONNX'
          : 'VoiceForge Neural Cloud'
        : localPiper.available
          ? 'Built-In Piper ONNX'
          : null,
      lastCheckedAt: now,
      error: localPiper.available
        ? 'Built-in Piper ONNX & FFmpeg DSP active locally. Optional external CUDA GPU host (for RVC/OpenVoice/XTTS) is not configured.'
        : 'Optional local Python GPU host is not configured (VOICE_ENGINE_BASE_URL unset).',
      supportedExportFormats: hasFfmpeg ? ['wav', 'mp3', 'flac'] : ['wav'],
      supportedSampleRates: [44100, 48000],
      supportedBitDepths: [16, 24],
      piperRuntime: localPiper,
    };
  }

  const result = await proxyJsonToPythonEngine<{
    status?: string;
    version?: string;
    supported_export_formats?: string[];
    supported_sample_rates?: number[];
    supported_bit_depths?: number[];
    piper_runtime?: Record<string, unknown>;
    rvc_runtime?: Record<string, unknown>;
  }>('/health', { timeoutMs: Math.min(configuredTimeoutMs, 5000) });

  if (!result.ok) {
    return {
      nodeServer: 'online',
      cloudEngine,
      pythonEngine: 'offline',
      pythonEngineConfigured: true,
      activeBackend: cloudOnline ? 'cloud_neural' : 'offline',
      latencyMs: null,
      engineVersion: cloudOnline ? 'VoiceForge Neural Cloud' : null,
      lastCheckedAt: now,
      error: result.error,
      supportedExportFormats: ['wav'],
      supportedSampleRates: [44100, 48000],
      supportedBitDepths: [16, 24],
    };
  }

  return {
    nodeServer: 'online',
    cloudEngine,
    pythonEngine: 'online',
    pythonEngineConfigured: true,
    activeBackend: cloudOnline ? 'hybrid' : 'python_gpu',
    latencyMs: result.latencyMs,
    engineVersion: result.data.version ?? 'FastAPI 1.3',
    lastCheckedAt: now,
    error: null,
    supportedExportFormats: (result.data.supported_export_formats as BackendHealth['supportedExportFormats']) ?? [
      'wav',
    ],
    supportedSampleRates: (result.data.supported_sample_rates as Array<44100 | 48000>) ?? [44100, 48000],
    supportedBitDepths: (result.data.supported_bit_depths as BackendHealth['supportedBitDepths']) ?? [16, 24],
    piperRuntime: normalizePiperRuntime(result.data.piper_runtime),
    rvcRuntime: normalizeRvcRuntime(result.data.rvc_runtime),
  };
}

export async function fetchEnginesFromBackend(): Promise<{
  connected: boolean;
  engines: EngineInfo[];
}> {
  const cloudOnline = isCloudVoiceAvailable();
  const res = await proxyJsonToPythonEngine<{ engines?: Partial<EngineInfo>[] }>('/engines', { timeoutMs: 5000 });

  if (!res.ok || !Array.isArray(res.data.engines)) {
    const localPiper = getLocalPiperRuntimeInfo();
    const piperOnline = localPiper.available && localPiper.discoveredVoices > 0;
    return {
      connected: cloudOnline || piperOnline,
      engines: ENGINE_CATALOG.map((engine) => {
        if (engine.id === 'cloud_neural') {
          return { ...engine, status: cloudOnline ? 'online' : 'offline' };
        }
        if (engine.id === 'piper') {
          return {
            ...engine,
            status: piperOnline ? 'online' : localPiper.available ? 'uninstalled' : 'offline',
            supportedLanguages:
              localPiper.discoveredLanguages.length > 0 ? localPiper.discoveredLanguages : engine.supportedLanguages,
            discoveredVoiceCount: localPiper.discoveredVoices,
            runtimeAvailable: localPiper.available,
          };
        }
        return { ...engine, status: 'offline' };
      }),
    };
  }

  const remoteMap = new Map(res.data.engines.map((e) => [e.id, e]));
  return {
    connected: true,
    engines: ENGINE_CATALOG.map((engine) => {
      if (engine.id === 'cloud_neural') {
        return { ...engine, status: cloudOnline ? 'online' : 'offline' };
      }
      const remote = remoteMap.get(engine.id);
      return {
        ...engine,
        status: remote?.status ?? 'uninstalled',
        supportedLanguages:
          Array.isArray(remote?.supportedLanguages) && remote.supportedLanguages.length > 0
            ? remote.supportedLanguages
            : engine.supportedLanguages,
        discoveredVoiceCount: remote?.discoveredVoiceCount,
        runtimeAvailable: remote?.runtimeAvailable,
      };
    }),
  };
}

export async function fetchVoicesFromBackend(): Promise<{
  connected: boolean;
  voices: VoiceModelInfo[];
  languages?: DiscoveredLanguageInfo[];
  modelsDir?: string;
  rvcModelsDir?: string;
}> {
  const cloudOnline = isCloudVoiceAvailable();
  const baseCloudVoices = cloudOnline ? CLOUD_NEURAL_VOICES : [];
  const res = await proxyJsonToPythonEngine<{
    voices?: VoiceModelInfo[];
    languages?: DiscoveredLanguageInfo[];
    modelsDir?: string;
    rvcModelsDir?: string;
  }>('/voices', { timeoutMs: 5000 });
  if (!res.ok || !Array.isArray(res.data.voices)) {
    const localPiperVoices = discoverLocalPiperVoices().map((v) => v.info);
    const localLanguages = getLocalPiperDiscoveredLanguages();
    return {
      connected: cloudOnline || localPiperVoices.length > 0,
      voices: [...baseCloudVoices, ...localPiperVoices],
      languages: localLanguages,
      modelsDir: getPiperModelsDir(),
    };
  }
  return {
    connected: true,
    voices: [...baseCloudVoices, ...res.data.voices],
    languages: res.data.languages ?? [],
    modelsDir: res.data.modelsDir,
    rvcModelsDir: res.data.rvcModelsDir,
  };
}

export async function rescanVoicesOnBackend(): Promise<
  | {
      ok: true;
      voices: VoiceModelInfo[];
      languages: DiscoveredLanguageInfo[];
      modelsDir?: string;
      rvcModelsDir?: string;
    }
  | { ok: false; status: number; error: string; offline: boolean }
> {
  const cloudOnline = isCloudVoiceAvailable();
  const baseCloudVoices = cloudOnline ? CLOUD_NEURAL_VOICES : [];
  if (!getEngineBaseUrl()) {
    const localPiperVoices = discoverLocalPiperVoices().map((v) => v.info);
    const localLanguages = getLocalPiperDiscoveredLanguages();
    return {
      ok: true,
      voices: [...baseCloudVoices, ...localPiperVoices],
      languages: localLanguages,
      modelsDir: getPiperModelsDir(),
    };
  }

  const res = await proxyJsonToPythonEngine<{
    voices?: VoiceModelInfo[];
    languages?: DiscoveredLanguageInfo[];
    modelsDir?: string;
    rvcModelsDir?: string;
  }>('/voices/rescan', { method: 'POST', timeoutMs: 8000 });

  if (!res.ok) {
    if (res.offline) {
      const localPiperVoices = discoverLocalPiperVoices().map((v) => v.info);
      const localLanguages = getLocalPiperDiscoveredLanguages();
      return {
        ok: true,
        voices: [...baseCloudVoices, ...localPiperVoices],
        languages: localLanguages,
        modelsDir: getPiperModelsDir(),
      };
    }
    return res;
  }

  return {
    ok: true,
    voices: [...baseCloudVoices, ...(Array.isArray(res.data.voices) ? res.data.voices : [])],
    languages: Array.isArray(res.data.languages) ? res.data.languages : [],
    modelsDir: res.data.modelsDir,
    rvcModelsDir: res.data.rvcModelsDir,
  };
}

export async function fetchModelsFromBackend(): Promise<{
  connected: boolean;
  models: ManagedModel[];
}> {
  const cloudOnline = isCloudVoiceAvailable();
  const res = await proxyJsonToPythonEngine<{ models?: Partial<ManagedModel>[] }>('/models', { timeoutMs: 5000 });
  if (!res.ok || !Array.isArray(res.data.models)) {
    const baseModels = INITIAL_MODEL_REGISTRY.map((model) => {
      if (model.engine === 'cloud_neural') {
        return {
          ...model,
          installStatus: cloudOnline ? ('installed' as const) : ('not_installed' as const),
          downloadProgress: cloudOnline ? 100 : 0,
          loadStatus: cloudOnline ? ('loaded' as const) : ('unloaded' as const),
          compatibility: {
            ...model.compatibility,
            compatibleWithHost: cloudOnline ? ('compatible' as const) : ('unknown_offline' as const),
          },
        };
      }
      return {
        ...model,
        installStatus: 'not_installed' as const,
        loadStatus: 'unloaded' as const,
        compatibility: { ...model.compatibility, compatibleWithHost: 'unknown_offline' as const },
      };
    });
    return {
      connected: cloudOnline,
      models: applyLocalInstallOverlays(baseModels),
    };
  }

  const MODEL_ID_ALIASES: Record<string, string> = {
    'rvc-v2-rmvpe': 'rvc-v2-rmvpe-core',
    'ffmpeg-dsp-suite': 'dsp-mastering-ffmpeg-pedalboard',
  };

  const remoteMap = new Map<string, Partial<ManagedModel>>();
  for (const m of res.data.models) {
    if (!m.id) continue;
    const canonicalId = MODEL_ID_ALIASES[m.id] ?? m.id;
    remoteMap.set(canonicalId, { ...m, id: canonicalId });
  }

  const baseIds = new Set(INITIAL_MODEL_REGISTRY.map((m) => m.id));
  const mergedBase = INITIAL_MODEL_REGISTRY.map((model) => {
    if (model.engine === 'cloud_neural') {
      return {
        ...model,
        installStatus: cloudOnline ? ('installed' as const) : ('not_installed' as const),
        downloadProgress: cloudOnline ? 100 : 0,
        loadStatus: cloudOnline ? ('loaded' as const) : ('unloaded' as const),
        compatibility: {
          ...model.compatibility,
          compatibleWithHost: cloudOnline ? ('compatible' as const) : ('unknown_offline' as const),
        },
      };
    }
    const remote = remoteMap.get(model.id);
    if (!remote) return model;
    return {
      ...model,
      supportedLanguages: remote.supportedLanguages ?? model.supportedLanguages,
      installStatus: remote.installStatus ?? model.installStatus,
      downloadProgress: remote.downloadProgress ?? model.downloadProgress,
      downloadedMb: remote.downloadedMb ?? model.downloadedMb,
      statusNote: remote.statusNote ?? model.statusNote,
      installPath: remote.installPath ?? model.installPath,
      loadStatus: remote.loadStatus ?? model.loadStatus,
      compatibility: remote.compatibility ?? model.compatibility,
    };
  });

  // Include individually discovered Piper .onnx / RVC .pth models reported by Python FastAPI
  const extraModels = Array.from(remoteMap.values()).filter(
    (m): m is ManagedModel =>
      Boolean(m.id && !baseIds.has(m.id) && m.name && m.engine && m.category && m.license && m.compatibility)
  );

  return {
    connected: true,
    models: [...mergedBase, ...extraModels],
  };
}

export async function fetchPythonHardware(): Promise<{
  connected: boolean;
  gpuAvailable: boolean;
  gpuName: string | null;
  gpuUsagePercent: number | null;
  vramUsedGb: number | null;
  vramTotalGb: number | null;
  cpuUsagePercent?: number;
  ramUsedGb?: number;
  ramTotalGb?: number;
}> {
  const res = await proxyJsonToPythonEngine<{
    gpu_available?: boolean;
    gpu_name?: string | null;
    gpu_usage_percent?: number | null;
    vram_used_gb?: number | null;
    vram_total_gb?: number | null;
    cpu_usage_percent?: number;
    ram_used_gb?: number;
    ram_total_gb?: number;
  }>('/hardware', { timeoutMs: 4000 });

  if (!res.ok) {
    return {
      connected: false,
      gpuAvailable: false,
      gpuName: null,
      gpuUsagePercent: null,
      vramUsedGb: null,
      vramTotalGb: null,
    };
  }

  return {
    connected: true,
    gpuAvailable: Boolean(res.data.gpu_available),
    gpuName: res.data.gpu_name ?? null,
    gpuUsagePercent: res.data.gpu_usage_percent ?? null,
    vramUsedGb: res.data.vram_used_gb ?? null,
    vramTotalGb: res.data.vram_total_gb ?? null,
    cpuUsagePercent: res.data.cpu_usage_percent,
    ramUsedGb: res.data.ram_used_gb,
    ramTotalGb: res.data.ram_total_gb,
  };
}

// Local in-memory job registry mirroring active / failed jobs so /api/jobs/:id is always deterministic
const jobStore = new Map<string, ProcessingJob>();

export function recordJob(job: ProcessingJob): ProcessingJob {
  jobStore.set(job.id, job);
  // Keep registry bounded to 200 recent jobs
  if (jobStore.size > 200) {
    const oldestKey = jobStore.keys().next().value;
    if (oldestKey) jobStore.delete(oldestKey);
  }
  return job;
}

export function getRecordedJob(jobId: string): ProcessingJob | undefined {
  return jobStore.get(jobId);
}

export function listRecentJobs(): ProcessingJob[] {
  return Array.from(jobStore.values()).slice(-20).reverse();
}
