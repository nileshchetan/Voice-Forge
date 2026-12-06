import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { ManagedModel } from '../../src/shared/types';
import { INITIAL_MODEL_REGISTRY } from '../../src/shared/catalog';
import {
  detectLocalPiperBinary,
  discoverLocalPiperVoices,
  loadLocalPiperVoice,
  unloadLocalPiperVoice,
} from './localPiperService';

export interface VerifiedPiperModelSource {
  modelId: string;
  fileStem: string;
  onnxUrl: string;
  configUrl: string;
  approxSizeMb: number;
}

// Strictly allowlisted verified MIT Piper ONNX voice checkpoints on Hugging Face
export const VERIFIED_PIPER_SOURCES: Record<string, VerifiedPiperModelSource> = {
  'piper-en-us-ryan-high': {
    modelId: 'piper-en-us-ryan-high',
    fileStem: 'en_US-ryan-high',
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/ryan/high/en_US-ryan-high.onnx',
    configUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/ryan/high/en_US-ryan-high.onnx.json',
    approxSizeMb: 121,
  },
  'piper-en-us-lessac-high': {
    modelId: 'piper-en-us-lessac-high',
    fileStem: 'en_US-lessac-high',
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/lessac/high/en_US-lessac-high.onnx',
    configUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/lessac/high/en_US-lessac-high.onnx.json',
    approxSizeMb: 118,
  },
  'piper-hi-in-pratham-medium': {
    modelId: 'piper-hi-in-pratham-medium',
    fileStem: 'hi_IN-pratham-medium',
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/hi/hi_IN/pratham/medium/hi_IN-pratham-medium.onnx',
    configUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/hi/hi_IN/pratham/medium/hi_IN-pratham-medium.onnx.json',
    approxSizeMb: 64,
  },
  'piper-es-es-davefx-medium': {
    modelId: 'piper-es-es-davefx-medium',
    fileStem: 'es_ES-davefx-medium',
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/es/es_ES/davefx/medium/es_ES-davefx-medium.onnx',
    configUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/es/es_ES/davefx/medium/es_ES-davefx-medium.onnx.json',
    approxSizeMb: 63,
  },
};

export interface ModelInstallState {
  status: 'not_installed' | 'downloading' | 'installed' | 'error';
  progress: number;
  downloadedMb: number;
  totalMb: number;
  note: string;
  updatedAt: string;
}

const activeDownloads = new Map<string, ModelInstallState>();
const activeAborts = new Map<string, AbortController>();

let cachedFfmpegVersion: string | null | undefined;

export function getPiperModelsDir(): string {
  const configured = (process.env.PIPER_MODELS_DIR || '').trim();
  const baseDir = configured
    ? path.resolve(configured)
    : path.resolve(process.cwd(), 'python-voice-engine', 'models', 'piper');
  fs.mkdirSync(baseDir, { recursive: true });
  return baseDir;
}

export function detectHostFfmpegVersion(): string | null {
  if (cachedFfmpegVersion !== undefined) return cachedFfmpegVersion;
  try {
    const out = execFileSync('ffmpeg', ['-version'], { encoding: 'utf8', timeout: 3000 });
    const firstLine = out.split('\n')[0]?.trim() || 'ffmpeg available';
    cachedFfmpegVersion = firstLine.slice(0, 90);
    return cachedFfmpegVersion;
  } catch {
    cachedFfmpegVersion = null;
    return null;
  }
}

function resolveConfinedPiperFiles(source: VerifiedPiperModelSource): {
  dir: string;
  onnxPath: string;
  configPath: string;
} {
  const dir = getPiperModelsDir();
  const onnxPath = path.resolve(dir, `${source.fileStem}.onnx`);
  const configPath = path.resolve(dir, `${source.fileStem}.onnx.json`);
  if (path.dirname(onnxPath) !== dir || path.dirname(configPath) !== dir) {
    throw new Error('Resolved model path escaped the Piper models directory.');
  }
  return { dir, onnxPath, configPath };
}

export function isPiperCheckpointOnDisk(modelId: string): {
  installed: boolean;
  sizeMb: number;
  onnxPath: string | null;
} {
  const source = VERIFIED_PIPER_SOURCES[modelId];
  if (!source) return { installed: false, sizeMb: 0, onnxPath: null };
  try {
    const { onnxPath, configPath } = resolveConfinedPiperFiles(source);
    if (fs.existsSync(onnxPath) && fs.existsSync(configPath)) {
      const stat = fs.statSync(onnxPath);
      if (stat.size > 1024 * 100) {
        return {
          installed: true,
          sizeMb: Number((stat.size / (1024 * 1024)).toFixed(1)),
          onnxPath,
        };
      }
    }
  } catch {
    // ignore fs read errors
  }
  return { installed: false, sizeMb: 0, onnxPath: null };
}

async function streamUrlToFile(
  url: string,
  destPath: string,
  signal: AbortSignal,
  onProgress?: (downloadedBytes: number, totalBytes: number) => void
): Promise<number> {
  const partPath = `${destPath}.part`;
  const response = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
    signal,
    headers: { 'User-Agent': 'VoiceForge-AI-ModelManager/1.3' },
  });

  if (!response.ok || !response.body) {
    throw new Error(`Download failed from verified source (HTTP ${response.status}).`);
  }

  const totalBytes = Number(response.headers.get('content-length') || 0);
  const writer = fs.createWriteStream(partPath);
  const reader = response.body.getReader();
  let downloaded = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        downloaded += value.byteLength;
        if (!writer.write(Buffer.from(value))) {
          await new Promise<void>((resolve, reject) => {
            writer.once('drain', resolve);
            writer.once('error', reject);
          });
        }
        onProgress?.(downloaded, totalBytes);
      }
    }

    await new Promise<void>((resolve, reject) => {
      writer.end(() => resolve());
      writer.on('error', reject);
    });

    if (downloaded === 0) {
      throw new Error('Downloaded file was empty.');
    }

    fs.renameSync(partPath, destPath);
    return downloaded;
  } catch (err) {
    writer.destroy();
    try {
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

export function startPiperCheckpointDownload(modelId: string): {
  ok: true;
  status: 'downloading' | 'installed';
  modelId: string;
  downloadProgress: number;
  message: string;
  installPath: string;
} | {
  ok: false;
  statusCode: number;
  error: string;
} {
  const source = VERIFIED_PIPER_SOURCES[modelId];
  if (!source) {
    return { ok: false, statusCode: 404, error: `Unknown downloadable Piper model '${modelId}'.` };
  }

  const disk = isPiperCheckpointOnDisk(modelId);
  if (disk.installed && disk.onnxPath) {
    return {
      ok: true,
      status: 'installed',
      modelId,
      downloadProgress: 100,
      message: `Checkpoint already installed on disk (${disk.sizeMb} MB).`,
      installPath: disk.onnxPath,
    };
  }

  const existing = activeDownloads.get(modelId);
  if (existing && existing.status === 'downloading') {
    const { onnxPath } = resolveConfinedPiperFiles(source);
    return {
      ok: true,
      status: 'downloading',
      modelId,
      downloadProgress: existing.progress,
      message: existing.note,
      installPath: onnxPath,
    };
  }

  const { onnxPath, configPath } = resolveConfinedPiperFiles(source);
  const controller = new AbortController();
  activeAborts.set(modelId, controller);

  activeDownloads.set(modelId, {
    status: 'downloading',
    progress: 1,
    downloadedMb: 0,
    totalMb: source.approxSizeMb,
    note: `Downloading ${source.fileStem}.onnx.json & .onnx from Hugging Face (rhasspy/piper-voices)...`,
    updatedAt: new Date().toISOString(),
  });

  // Run streaming download asynchronously so API responds immediately and UI tracks real progress
  void (async () => {
    try {
      await streamUrlToFile(source.configUrl, configPath, controller.signal);

      // Verify config JSON is valid JSON before downloading the large ONNX file
      const cfgRaw = fs.readFileSync(configPath, 'utf8');
      JSON.parse(cfgRaw);

      activeDownloads.set(modelId, {
        status: 'downloading',
        progress: 3,
        downloadedMb: 0,
        totalMb: source.approxSizeMb,
        note: `Downloading ${source.fileStem}.onnx weights...`,
        updatedAt: new Date().toISOString(),
      });

      const finalBytes = await streamUrlToFile(source.onnxUrl, onnxPath, controller.signal, (doneBytes, totalBytes) => {
        const effectiveTotal = totalBytes > 0 ? totalBytes : source.approxSizeMb * 1024 * 1024;
        const pct = Math.max(3, Math.min(99, Math.round((doneBytes / effectiveTotal) * 100)));
        const doneMb = Number((doneBytes / (1024 * 1024)).toFixed(1));
        const totalMb = Number((effectiveTotal / (1024 * 1024)).toFixed(1));
        activeDownloads.set(modelId, {
          status: 'downloading',
          progress: pct,
          downloadedMb: doneMb,
          totalMb,
          note: `Downloading ${source.fileStem}.onnx (${doneMb} / ${totalMb} MB)...`,
          updatedAt: new Date().toISOString(),
        });
      });

      const finalMb = Number((finalBytes / (1024 * 1024)).toFixed(1));
      activeDownloads.set(modelId, {
        status: 'installed',
        progress: 100,
        downloadedMb: finalMb,
        totalMb: finalMb,
        note: `Installed verified ONNX checkpoint (${finalMb} MB) in python-voice-engine/models/piper/.`,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Download interrupted.';
      activeDownloads.set(modelId, {
        status: 'error',
        progress: 0,
        downloadedMb: 0,
        totalMb: source.approxSizeMb,
        note: `Install failed: ${msg}`,
        updatedAt: new Date().toISOString(),
      });
    } finally {
      activeAborts.delete(modelId);
    }
  })();

  return {
    ok: true,
    status: 'downloading',
    modelId,
    downloadProgress: 1,
    message: `Started downloading ${source.fileStem}.onnx (${source.approxSizeMb} MB) from Hugging Face.`,
    installPath: onnxPath,
  };
}

export function removeLocalPiperCheckpoint(modelId: string): {
  ok: boolean;
  removed: boolean;
  message: string;
} {
  const source = VERIFIED_PIPER_SOURCES[modelId];
  if (!source) {
    return { ok: false, removed: false, message: `Model '${modelId}' is not a locally managed Piper checkpoint.` };
  }

  const abortCtrl = activeAborts.get(modelId);
  if (abortCtrl) {
    abortCtrl.abort();
    activeAborts.delete(modelId);
  }
  activeDownloads.delete(modelId);

  const { onnxPath, configPath } = resolveConfinedPiperFiles(source);
  let removedAny = false;
  for (const p of [onnxPath, configPath, `${onnxPath}.part`, `${configPath}.part`]) {
    if (fs.existsSync(p)) {
      fs.unlinkSync(p);
      removedAny = true;
    }
  }

  return {
    ok: true,
    removed: removedAny,
    message: removedAny
      ? `Removed ${source.fileStem}.onnx and config from python-voice-engine/models/piper/.`
      : `Checkpoint ${source.fileStem} was already removed.`,
  };
}

export function applyLocalInstallOverlays(models: ManagedModel[]): ManagedModel[] {
  const totalRamGb = Number((os.totalmem() / 1024 ** 3).toFixed(1));
  const ffmpegVersion = detectHostFfmpegVersion();

  return models.map((model) => {
    if (model.engine === 'cloud_neural') return model;

    if (model.id === 'dsp-mastering-ffmpeg-pedalboard') {
      if (ffmpegVersion && model.installStatus !== 'installed') {
        return {
          ...model,
          installStatus: 'installed',
          downloadProgress: 100,
          loadStatus: 'loaded',
          compatibility: {
            ...model.compatibility,
            compatibleWithHost: 'compatible',
          },
          statusNote: `Host FFmpeg detected (${ffmpegVersion}).`,
        };
      }
      return model;
    }

    if (VERIFIED_PIPER_SOURCES[model.id]) {
      const live = activeDownloads.get(model.id);
      if (live && live.status === 'downloading') {
        return {
          ...model,
          installStatus: 'downloading',
          downloadProgress: live.progress,
          downloadedMb: live.downloadedMb,
          statusNote: live.note,
          compatibility: {
            ...model.compatibility,
            compatibleWithHost: totalRamGb >= model.compatibility.minRamGb ? 'compatible' : 'warning_cpu_only',
          },
        };
      }

      const disk = isPiperCheckpointOnDisk(model.id);
      if (disk.installed) {
        const hasNativePiper = detectLocalPiperBinary() !== null;
        const localDiscovered = hasNativePiper
          ? discoverLocalPiperVoices().find((v) => v.id === model.id)
          : undefined;
        const isLoaded = Boolean(model.loadStatus === 'loaded' || localDiscovered?.info.loaded);
        return {
          ...model,
          sizeMb: disk.sizeMb > 0 ? Math.round(disk.sizeMb) : model.sizeMb,
          installStatus: 'installed',
          downloadProgress: 100,
          downloadedMb: disk.sizeMb,
          loadStatus: isLoaded ? 'loaded' : 'unloaded',
          installPath: disk.onnxPath ?? undefined,
          statusNote: isLoaded
            ? 'Installed & loaded in built-in Piper ONNX runtime — select Piper TTS (ONNX) in AI Voice Studio to synthesize.'
            : hasNativePiper
              ? 'Checkpoint saved on disk. Click Load to activate in built-in Piper ONNX runtime.'
              : 'Checkpoint saved in python-voice-engine/models/piper/. Connect the local Python FastAPI service to run Piper ONNX inference.',
          compatibility: {
            ...model.compatibility,
            compatibleWithHost: totalRamGb >= model.compatibility.minRamGb ? 'compatible' : 'warning_cpu_only',
          },
        };
      }

      if (live && live.status === 'error') {
        return {
          ...model,
          installStatus: 'error',
          downloadProgress: 0,
          statusNote: live.note,
        };
      }

      return {
        ...model,
        compatibility: {
          ...model.compatibility,
          compatibleWithHost: totalRamGb >= model.compatibility.minRamGb ? 'compatible' : 'warning_cpu_only',
        },
      };
    }

    return model;
  });
}

export function runLocalModelAction(
  modelId: string,
  action: 'install' | 'remove' | 'load' | 'unload' | 'check_compatibility'
): {
  statusCode: number;
  payload: Record<string, unknown>;
} {
  const catalogEntry = INITIAL_MODEL_REGISTRY.find((m) => m.id === modelId);
  if (!catalogEntry) {
    return { statusCode: 404, payload: { error: `Model '${modelId}' not found in registry.` } };
  }

  const totalRamGb = Number((os.totalmem() / 1024 ** 3).toFixed(1));
  const ffmpegVersion = detectHostFfmpegVersion();
  const isPiper = Boolean(VERIFIED_PIPER_SOURCES[modelId]);

  if (action === 'check_compatibility') {
    if (catalogEntry.id === 'dsp-mastering-ffmpeg-pedalboard') {
      return {
        statusCode: 200,
        payload: {
          modelId,
          action,
          compatible: Boolean(ffmpegVersion),
          message: ffmpegVersion
            ? `Compatible — host FFmpeg ready (${ffmpegVersion}).`
            : 'FFmpeg binary not detected on host PATH.',
          hostRamGb: totalRamGb,
          ffmpegAvailable: Boolean(ffmpegVersion),
        },
      };
    }

    if (isPiper) {
      const disk = isPiperCheckpointOnDisk(modelId);
      return {
        statusCode: 200,
        payload: {
          modelId,
          action,
          compatible: totalRamGb >= catalogEntry.compatibility.minRamGb,
          checkpointOnDisk: disk.installed,
          hostRamGb: totalRamGb,
          message: disk.installed
            ? `Compatible (${totalRamGb} GB host RAM). ONNX checkpoint (${disk.sizeMb} MB) is installed on disk; connect the local Python FastAPI service to load it for inference.`
            : `Compatible (${totalRamGb} GB host RAM, CPU ONNX supported — 0 GB VRAM required). Click Install Model to download the verified MIT checkpoint (${catalogEntry.sizeMb} MB).`,
        },
      };
    }

    const targetDir =
      catalogEntry.engine === 'rvc' ? 'python-voice-engine/models/rvc/' : `python-voice-engine/models/${catalogEntry.engine}/`;
    return {
      statusCode: 200,
      payload: {
        modelId,
        action,
        compatible: false,
        requiresLocalGpuHost: true,
        hostRamGb: totalRamGb,
        targetDir,
        setupCommand: 'cd python-voice-engine && pip install -r requirements.txt && uvicorn main:app --host 0.0.0.0 --port 8000',
        message: `${catalogEntry.name} requires a dedicated GPU host (${catalogEntry.compatibility.minVramGb} GB VRAM, ${catalogEntry.compatibility.minRamGb} GB RAM) running the companion Python FastAPI service with VOICE_ENGINE_BASE_URL configured.`,
      },
    };
  }

  if (action === 'install') {
    if (catalogEntry.id === 'dsp-mastering-ffmpeg-pedalboard') {
      if (ffmpegVersion) {
        return {
          statusCode: 200,
          payload: {
            modelId,
            action,
            status: 'installed',
            downloadProgress: 100,
            message: `Verified host FFmpeg DSP engine is installed and active (${ffmpegVersion}).`,
          },
        };
      }
      return {
        statusCode: 503,
        payload: {
          error: 'FFmpeg is not installed on this host. Install FFmpeg via your OS package manager.',
          requiresLocalGpuHost: true,
        },
      };
    }

    if (isPiper) {
      const started = startPiperCheckpointDownload(modelId);
      if (!started.ok) {
        return { statusCode: started.statusCode, payload: { error: started.error } };
      }
      return {
        statusCode: started.status === 'downloading' ? 202 : 200,
        payload: {
          modelId: started.modelId,
          action,
          status: started.status,
          downloadProgress: started.downloadProgress,
          installPath: started.installPath,
          message: started.message,
        },
      };
    }

    const targetDir =
      catalogEntry.engine === 'rvc' ? 'python-voice-engine/models/rvc/' : `python-voice-engine/models/${catalogEntry.engine}/`;
    return {
      statusCode: 422,
      payload: {
        error: `${catalogEntry.name} (${catalogEntry.sizeMb} MB, requires ${catalogEntry.compatibility.minVramGb} GB VRAM) cannot run inside the web preview container. Start the companion Python FastAPI GPU server and place its checkpoints in ${targetDir}.`,
        requiresLocalGpuHost: true,
        targetDir,
        setupCommand: 'cd python-voice-engine && pip install -r requirements.txt && uvicorn main:app --host 0.0.0.0 --port 8000',
      },
    };
  }

  if (action === 'remove') {
    if (isPiper) {
      const res = removeLocalPiperCheckpoint(modelId);
      return {
        statusCode: res.ok ? 200 : 400,
        payload: { modelId, action, removed: res.removed, status: 'not_installed', message: res.message },
      };
    }
    return {
      statusCode: 422,
      payload: { error: `Remove '${catalogEntry.name}' directly on your host machine or connected Python GPU server.` },
    };
  }

  if (action === 'load' && isPiper) {
    const res = loadLocalPiperVoice(modelId);
    return {
      statusCode: res.ok ? 200 : 404,
      payload: res.ok
        ? { modelId, action, status: 'loaded', message: res.message }
        : { error: res.message },
    };
  }

  if (action === 'unload' && isPiper) {
    const res = unloadLocalPiperVoice(modelId);
    return {
      statusCode: 200,
      payload: { modelId, action, status: 'unloaded', message: res.message },
    };
  }

  // load / unload for GPU-only models require an external Python GPU server
  return {
    statusCode: 503,
    payload: {
      offline: true,
      error: `'${catalogEntry.name}' requires an external CUDA GPU host running python-voice-engine (pip install -r requirements.txt && uvicorn main:app --port 8000) with VOICE_ENGINE_BASE_URL configured.`,
      requiresLocalGpuHost: true,
      setupCommand: 'cd python-voice-engine && pip install -r requirements.txt && uvicorn main:app --host 0.0.0.0 --port 8000',
    },
  };
}
