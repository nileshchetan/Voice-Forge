import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import rateLimit from 'express-rate-limit';
import {
  cancelActiveJob,
  checkPythonEngineHealth,
  fetchEnginesFromBackend,
  fetchModelsFromBackend,
  fetchVoicesFromBackend,
  getEngineTimeoutMs,
  getRecordedJob,
  listRecentJobs,
  proxyAudioStreamFromPythonEngine,
  proxyJsonToPythonEngine,
  proxyMultipartToPythonEngine,
  recordJob,
  rescanVoicesOnBackend,
  rewritePythonJobUrls,
  setEngineTimeoutMs,
  getEngineBaseUrl,
} from '../adapters/voiceEngineAdapter';
import { getHardwareTelemetry } from '../services/hardwareService';
import { runLocalModelAction } from '../services/modelInstallerService';
import { detectLocalPiperBinary, synthesizeLocalPiper } from '../services/localPiperService';
import { applyLocalAudioEffects, runLocalAudioMastering } from '../services/localDspService';
import {
  createCustomPreset,
  deleteCustomPreset,
  deleteUploadedAudio,
  getGeneratedAudioRecord,
  getUploadedAudioRecord,
  getUploadsDir,
  listAllPresets,
  registerUploadedAudio,
  updateCustomPreset,
  verifyAudioMagicBytes,
} from '../services/storageService';
import {
  convertVoiceCloud,
  isCloudVoiceAvailable,
  renderDialogueCloud,
  synthesizeCloudSpeech,
} from '../services/cloudVoiceService';
import {
  ALLOWED_AUDIO_EXTENSIONS,
  MAX_UPLOAD_SIZE_BYTES,
  isValidDocumentId,
  sanitizePresetPayload,
  validateAudioUploadMeta,
  validateTtsRequest,
  validateVoiceConvertRequest,
} from '../../src/shared/validation';
import {
  listAllEmotionAdapters,
  validateEmotionCompatibility,
  validateEmotionRequest,
} from '../../src/shared/emotionEngine';
import type { EngineId, ProcessingJob } from '../../src/shared/types';

const SAFE_AUDIO_MIMES: Record<string, string> = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
};

const ALLOWED_PROXY_AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/mpeg',
  'audio/flac',
  'audio/mp4',
  'audio/ogg',
  'application/octet-stream',
]);

function resolveAudioMime(ext: string): string {
  return SAFE_AUDIO_MIMES[ext.toLowerCase()] ?? 'audio/wav';
}

function resolveExtensionFromMime(mime: string): string {
  const base = mime.split(';')[0].trim().toLowerCase();
  if (base === 'audio/mpeg') return 'mp3';
  if (base === 'audio/flac') return 'flac';
  if (base === 'audio/mp4') return 'm4a';
  if (base === 'audio/ogg') return 'ogg';
  return 'wav';
}

function asyncHandler(
  fn: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<void>
): express.RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function createApiRouter() {
  const router = express.Router();

  // General API rate limit
  const generalLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 180,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Rate limit exceeded. Please wait briefly before making more requests.' },
  });

  // Stricter rate limit for audio uploads and heavy processing routes
  const heavyLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Processing rate limit reached. Please slow down audio processing requests.' },
  });

  router.use(generalLimiter);

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, getUploadsDir());
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = ALLOWED_AUDIO_EXTENSIONS.has(ext) ? ext : '.bin';
      cb(null, `${crypto.randomBytes(12).toString('hex')}${safeExt}`);
    },
  });

  const upload = multer({
    storage,
    limits: {
      fileSize: MAX_UPLOAD_SIZE_BYTES,
      files: 1,
    },
    fileFilter: (_req, file, cb) => {
      const check = validateAudioUploadMeta(file.originalname, file.mimetype, 1024);
      if (!check.valid) {
        cb(new Error(check.errors.join(' ')));
        return;
      }
      cb(null, true);
    },
  });

  // --- Health, Hardware & Backend Connection ---

  router.get('/health', asyncHandler(async (_req, res) => {
    const health = await checkPythonEngineHealth();
    res.json({
      ...health,
      timeoutMs: getEngineTimeoutMs(),
    });
  }));

  router.post('/backend/test', asyncHandler(async (req, res) => {
    if (req.body?.timeoutMs !== undefined) {
      const timeoutMs = req.body.timeoutMs;
      if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) {
        res.status(400).json({ error: 'timeoutMs must be a finite number between 1000 and 60000.' });
        return;
      }
      setEngineTimeoutMs(timeoutMs);
    }
    const health = await checkPythonEngineHealth();
    res.json({
      ...health,
      timeoutMs: getEngineTimeoutMs(),
    });
  }));

  router.get('/hardware', asyncHandler(async (_req, res) => {
    const telemetry = await getHardwareTelemetry();
    res.json(telemetry);
  }));

  router.get('/engines', asyncHandler(async (_req, res) => {
    const data = await fetchEnginesFromBackend();
    res.json(data);
  }));

  router.get('/voices', asyncHandler(async (_req, res) => {
    const data = await fetchVoicesFromBackend();
    res.json(data);
  }));

  router.post('/voices/rescan', heavyLimiter, asyncHandler(async (_req, res) => {
    const result = await rescanVoicesOnBackend();
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, offline: result.offline });
      return;
    }
    res.json({
      connected: true,
      voices: result.voices,
      languages: result.languages,
      modelsDir: result.modelsDir,
      rvcModelsDir: result.rvcModelsDir,
    });
  }));

  router.get('/models', asyncHandler(async (_req, res) => {
    const data = await fetchModelsFromBackend();
    res.json(data);
  }));

  router.post('/models/:id/action', heavyLimiter, asyncHandler(async (req, res) => {
    const modelId = req.params.id;
    const action = req.body?.action;
    if (!isValidDocumentId(modelId)) {
      res.status(400).json({ error: 'Invalid model ID.' });
      return;
    }
    const allowedActions = new Set(['install', 'remove', 'load', 'unload', 'check_compatibility']);
    if (typeof action !== 'string' || !allowedActions.has(action)) {
      res.status(400).json({ error: 'Invalid model action.' });
      return;
    }

    const typedAction = action as 'install' | 'remove' | 'load' | 'unload' | 'check_compatibility';

    // When companion Python FastAPI server is configured, try executing on the Python host first
    if (getEngineBaseUrl()) {
      const proxyRes = await proxyJsonToPythonEngine(`/models/${encodeURIComponent(modelId)}/${typedAction}`, {
        method: 'POST',
        body: { modelId, action: typedAction },
      });

      if (proxyRes.ok) {
        res.json(proxyRes.data);
        return;
      }

      // If Python returned a real domain error (not offline), surface it honestly
      if (!proxyRes.offline) {
        res.status(proxyRes.status).json({
          error: proxyRes.error,
          offline: false,
        });
        return;
      }
    }

    // Handle locally on the Node.js host (real Piper ONNX checkpoint download/remove, host FFmpeg check, honest GPU guidance)
    const localResult = runLocalModelAction(modelId, typedAction);
    res.status(localResult.statusCode).json(localResult.payload);
  }));

  // --- Audio Uploads (WAV, MP3, FLAC, M4A) ---

  router.post('/uploads', heavyLimiter, (req, res) => {
    upload.single('audio')(req, res, (err) => {
      if (err) {
        const message = err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE'
          ? 'Audio file exceeds the 50 MB size limit.'
          : err instanceof Error
            ? err.message
            : 'Audio upload failed.';
        res.status(400).json({ error: message });
        return;
      }

      if (!req.file) {
        res.status(400).json({ error: 'No audio file provided.' });
        return;
      }

      const ext = path.extname(req.file.originalname).toLowerCase();
      try {
        const fd = fs.openSync(req.file.path, 'r');
        const header = Buffer.alloc(16);
        fs.readSync(fd, header, 0, 16, 0);
        fs.closeSync(fd);

        if (!verifyAudioMagicBytes(header, ext)) {
          fs.unlinkSync(req.file.path);
          res.status(400).json({
            error: `File signature does not match a valid ${ext.toUpperCase()} audio header.`,
          });
          return;
        }

        const meta = registerUploadedAudio({
          originalName: req.file.originalname,
          storedFileName: req.file.filename,
          sizeBytes: req.file.size,
          ext,
        });
        res.status(201).json(meta);
      } catch (readErr) {
        if (req.file?.path && fs.existsSync(req.file.path)) {
          try {
            fs.unlinkSync(req.file.path);
          } catch {
            // ignore
          }
        }
        res.status(500).json({
          error: readErr instanceof Error ? readErr.message : 'Failed to validate uploaded audio.',
        });
      }
    });
  });

  router.get('/uploads/:id', (req, res) => {
    const record = getUploadedAudioRecord(req.params.id);
    if (!record) {
      res.status(404).json({ error: 'Uploaded audio file not found or expired.' });
      return;
    }
    const ext = path.extname(record.filePath).toLowerCase();
    res.type(resolveAudioMime(ext));
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.sendFile(record.filePath);
  });

  router.delete('/uploads/:id', (req, res) => {
    const deleted = deleteUploadedAudio(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Audio upload not found.' });
      return;
    }
    res.json({ deleted: true, id: req.params.id });
  });

  router.get('/generated/:id', (req, res) => {
    const record = getGeneratedAudioRecord(req.params.id);
    if (!record) {
      res.status(404).json({ error: 'Generated audio file not found or expired.' });
      return;
    }
    const ext = path.extname(record.filePath).toLowerCase();
    res.type(resolveAudioMime(ext));
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.sendFile(record.filePath);
  });

  // Secure binary audio proxy for companion Python FastAPI generated files (WAV / MP3 / FLAC)
  router.get('/engine/audio/:audioId', asyncHandler(async (req, res) => {
    const audioId = req.params.audioId;
    if (!isValidDocumentId(audioId)) {
      res.status(400).json({ error: 'Invalid audio file ID.' });
      return;
    }

    const result = await proxyAudioStreamFromPythonEngine(audioId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, offline: result.offline });
      return;
    }

    const baseContentType = result.contentType.split(';')[0].trim().toLowerCase();
    const safeContentType = ALLOWED_PROXY_AUDIO_MIMES.has(baseContentType) ? baseContentType : 'audio/wav';
    const safeExt = resolveExtensionFromMime(safeContentType);

    res.setHeader('Content-Type', safeContentType);
    res.setHeader('Content-Disposition', `inline; filename="${audioId}.${safeExt}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(result.buffer);
  }));

  // --- AI Voice Processing Routes (Hybrid: Cloud Neural Engine + Optional Python FastAPI GPU Backend) ---

  router.post('/tts/generate', heavyLimiter, asyncHandler(async (req, res) => {
    const check = validateTtsRequest(req.body ?? {});
    if (!check.valid) {
      res.status(400).json({ error: check.errors.join(' '), details: check.errors });
      return;
    }

    const jobId = `job_tts_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const isCloud = req.body.engine === 'cloud_neural';

    const initialJob: ProcessingJob = {
      id: jobId,
      kind: 'tts',
      status: 'processing',
      progress: 15,
      stage: isCloud ? 'Synthesizing with VoiceForge Neural Cloud' : 'Dispatching to Python TTS engine',
      createdAt: now,
      updatedAt: now,
    };
    recordJob(initialJob);

    if (isCloud) {
      if (!isCloudVoiceAvailable()) {
        const failedJob = recordJob({
          ...initialJob,
          status: 'failed',
          progress: 0,
          stage: 'Cloud Engine Unavailable',
          error: 'Cloud Neural Speech Engine is unavailable. Configure GEMINI_API_KEY in server secrets.',
          updatedAt: new Date().toISOString(),
        });
        res.status(503).json({ error: failedJob.error, offline: true, job: failedJob });
        return;
      }
      try {
        const result = await synthesizeCloudSpeech({
          text: req.body.text,
          voiceId: req.body.voiceId,
          language: req.body.language,
          speakingSpeed: req.body.speakingSpeed,
          pitch: req.body.pitch,
          genderTransform: req.body.genderTransform,
          emotion: req.body.emotion,
          voiceControls: req.body.voiceControls,
        });
        const completedJob = recordJob({
          ...initialJob,
          status: 'completed',
          progress: 100,
          stage: `Completed (${result.durationSec}s · ${result.sampleRate / 1000} kHz WAV)`,
          outputUrl: result.outputUrl,
          durationSec: result.durationSec,
          sampleRate: result.sampleRate,
          engineUsed: 'cloud_neural',
          voiceName: result.voiceName,
          updatedAt: new Date().toISOString(),
        });
        res.json(completedJob);
        return;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Cloud speech synthesis failed.';
        const failedJob = recordJob({
          ...initialJob,
          status: 'failed',
          progress: 0,
          stage: 'Cloud Synthesis Error',
          error: message,
          updatedAt: new Date().toISOString(),
        });
        res.status(502).json({ error: message, offline: false, job: failedJob });
        return;
      }
    }

    // Execute native local Piper ONNX synthesis directly when external Python GPU host is not configured
    if (req.body.engine === 'piper' && !getEngineBaseUrl() && detectLocalPiperBinary()) {
      try {
        const exportCfg = req.body.exportConfig && typeof req.body.exportConfig === 'object' ? req.body.exportConfig : {};
        const fmtRaw = typeof exportCfg.format === 'string' ? exportCfg.format.toLowerCase() : 'wav';
        const outputFormat: 'wav' | 'mp3' | 'flac' =
          fmtRaw === 'mp3' ? 'mp3' : fmtRaw === 'flac' ? 'flac' : 'wav';
        const result = await synthesizeLocalPiper({
          text: req.body.text,
          voiceId: req.body.voiceId,
          language: req.body.language,
          speakingSpeed: req.body.speakingSpeed,
          pitch: req.body.pitch,
          speakerId: req.body.speakerId,
          outputFormat,
          sampleRate: typeof exportCfg.sampleRate === 'number' ? exportCfg.sampleRate : undefined,
          channels: exportCfg.channels === 'stereo' ? 'stereo' : 'mono',
          bitDepth: exportCfg.bitDepth === 24 ? 24 : 16,
        });
        const completedJob = recordJob({
          ...initialJob,
          status: 'completed',
          progress: 100,
          stage: `Completed (${result.durationSec}s · ${(result.sampleRate / 1000).toFixed(1)} kHz ${result.outputFormat.toUpperCase()} · Built-In Piper ONNX)`,
          outputUrl: result.outputUrl,
          outputFormat: result.outputFormat,
          durationSec: result.durationSec,
          sampleRate: result.sampleRate,
          engineUsed: 'piper',
          voiceName: result.voiceName,
          updatedAt: new Date().toISOString(),
        });
        res.json(completedJob);
        return;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Local Piper ONNX synthesis failed.';
        const failedJob = recordJob({
          ...initialJob,
          status: 'failed',
          progress: 0,
          stage: 'Piper Synthesis Error',
          error: message,
          updatedAt: new Date().toISOString(),
        });
        res.status(422).json({ error: message, offline: false, job: failedJob });
        return;
      }
    }

    const proxyRes = await proxyJsonToPythonEngine<ProcessingJob>('/tts/generate', {
      method: 'POST',
      body: { ...req.body, jobId },
      jobId,
    });

    if (!proxyRes.ok) {
      const failedJob: ProcessingJob = {
        ...initialJob,
        status: 'failed',
        progress: 0,
        stage: proxyRes.offline ? 'AI Backend Offline' : 'Engine Error',
        error: proxyRes.error,
        updatedAt: new Date().toISOString(),
      };
      recordJob(failedJob);
      res.status(proxyRes.status).json({
        error: proxyRes.error,
        offline: proxyRes.offline,
        job: failedJob,
      });
      return;
    }

    const updatedJob: ProcessingJob = rewritePythonJobUrls({
      ...initialJob,
      ...proxyRes.data,
      updatedAt: new Date().toISOString(),
    });
    recordJob(updatedJob);
    res.json(updatedJob);
  }));

  router.post('/tts/preview', heavyLimiter, asyncHandler(async (req, res) => {
    const payload = req.body ?? {};
    const text =
      typeof payload.text === 'string' && payload.text.trim().length > 0
        ? payload.text.trim().slice(0, 320)
        : 'VoiceForge studio check. Measuring vocal clarity, warmth, and broadcast presence.';

    const check = validateTtsRequest({ ...payload, text });
    if (!check.valid) {
      res.status(400).json({ error: check.errors.join(' '), details: check.errors });
      return;
    }

    const jobId = `job_prev_${crypto.randomBytes(5).toString('hex')}`;
    const now = new Date().toISOString();

    if (payload.engine === 'cloud_neural') {
      if (!isCloudVoiceAvailable()) {
        res.status(503).json({
          error: 'Cloud Neural Speech Engine is unavailable. Configure GEMINI_API_KEY in server secrets.',
          offline: true,
        });
        return;
      }
      try {
        const result = await synthesizeCloudSpeech({
          text,
          voiceId: payload.voiceId,
          language: payload.language,
          speakingSpeed: payload.speakingSpeed,
          pitch: payload.pitch,
          emotion: payload.emotion,
        });
        const job: ProcessingJob = {
          id: jobId,
          kind: 'tts',
          status: 'completed',
          progress: 100,
          stage: `Preview ready (${result.durationSec}s · ${result.sampleRate / 1000} kHz WAV)`,
          createdAt: now,
          updatedAt: new Date().toISOString(),
          outputUrl: result.outputUrl,
          outputFormat: 'wav',
          durationSec: result.durationSec,
          sampleRate: result.sampleRate,
          engineUsed: 'cloud_neural',
          voiceName: result.voiceName,
        };
        res.json(recordJob(job));
        return;
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Cloud voice preview failed.',
          offline: false,
        });
        return;
      }
    }

    if (payload.engine === 'piper' && !getEngineBaseUrl() && detectLocalPiperBinary()) {
      try {
        const result = await synthesizeLocalPiper({
          text,
          voiceId: payload.voiceId,
          language: payload.language,
          speakingSpeed: payload.speakingSpeed ?? 1.0,
          pitch: payload.pitch ?? 0.0,
          speakerId: payload.speakerId,
          outputFormat: 'wav',
        });
        const previewJob: ProcessingJob = {
          id: jobId,
          kind: 'tts',
          status: 'completed',
          progress: 100,
          stage: `Preview ready (${result.durationSec}s · ${(result.sampleRate / 1000).toFixed(1)} kHz WAV · Built-In Piper ONNX)`,
          createdAt: now,
          updatedAt: new Date().toISOString(),
          outputUrl: result.outputUrl,
          outputFormat: 'wav',
          durationSec: result.durationSec,
          sampleRate: result.sampleRate,
          engineUsed: 'piper',
          voiceName: result.voiceName,
        };
        res.json(recordJob(previewJob));
        return;
      } catch (err) {
        res.status(422).json({
          error: err instanceof Error ? err.message : 'Local Piper preview failed.',
          offline: false,
        });
        return;
      }
    }

    const proxyRes = await proxyJsonToPythonEngine<ProcessingJob>('/tts/preview', {
      method: 'POST',
      body: {
        text,
        engine: payload.engine,
        language: payload.language,
        voiceId: payload.voiceId,
        speakingSpeed: payload.speakingSpeed ?? 1.0,
        pitch: payload.pitch ?? 0.0,
        speakerId: payload.speakerId,
      },
      jobId,
      timeoutMs: Math.max(getEngineTimeoutMs(), 25000),
    });

    if (!proxyRes.ok) {
      res.status(proxyRes.status).json({ error: proxyRes.error, offline: proxyRes.offline });
      return;
    }

    const previewJob = rewritePythonJobUrls({
      ...proxyRes.data,
      id: proxyRes.data.id || jobId,
      updatedAt: new Date().toISOString(),
    });
    res.json(recordJob(previewJob));
  }));

  router.post('/voice/convert', heavyLimiter, asyncHandler(async (req, res) => {
    const check = validateVoiceConvertRequest(req.body ?? {});
    if (!check.valid) {
      res.status(400).json({ error: check.errors.join(' '), details: check.errors });
      return;
    }

    const uploadRecord = getUploadedAudioRecord(req.body.sourceUploadId);
    if (!uploadRecord) {
      res.status(404).json({ error: 'Source audio file not found on server. Please re-upload.' });
      return;
    }

    const jobId = `job_vc_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const isCloud = req.body.engine === 'cloud_neural';

    const initialJob: ProcessingJob = {
      id: jobId,
      kind: 'conversion',
      status: 'processing',
      progress: 15,
      stage: isCloud
        ? 'Transcribing & re-synthesizing with VoiceForge Neural Cloud'
        : 'Dispatching Audio-to-Audio conversion to RVC/OpenVoice',
      createdAt: now,
      updatedAt: now,
    };
    recordJob(initialJob);

    if (isCloud) {
      if (!isCloudVoiceAvailable()) {
        const failedJob = recordJob({
          ...initialJob,
          status: 'failed',
          progress: 0,
          stage: 'Cloud Engine Unavailable',
          error: 'Cloud Neural Speech Engine is unavailable. Configure GEMINI_API_KEY in server secrets.',
          updatedAt: new Date().toISOString(),
        });
        res.status(503).json({ error: failedJob.error, offline: true, job: failedJob });
        return;
      }
      try {
        const ext = path.extname(uploadRecord.meta.originalName) || '.wav';
        const result = await convertVoiceCloud({
          sourceFilePath: uploadRecord.filePath,
          sourceExt: ext,
          targetVoiceId: req.body.targetVoiceId,
          genderTransform: req.body.genderTransform,
          pitch: req.body.pitch,
          voiceControls: req.body.voiceControls,
          emotion: req.body.emotion,
        });
        const completedJob = recordJob({
          ...initialJob,
          status: 'completed',
          progress: 100,
          stage: `Re-synthesized (${result.durationSec}s · ${result.voiceName})`,
          outputUrl: result.outputUrl,
          durationSec: result.durationSec,
          sampleRate: result.sampleRate,
          transcript: result.transcript,
          engineUsed: 'cloud_neural',
          voiceName: result.voiceName,
          updatedAt: new Date().toISOString(),
        });
        res.json(completedJob);
        return;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Cloud voice conversion failed.';
        const failedJob = recordJob({
          ...initialJob,
          status: 'failed',
          progress: 0,
          stage: 'Conversion Failed',
          error: message,
          updatedAt: new Date().toISOString(),
        });
        res.status(422).json({ error: message, offline: false, job: failedJob });
        return;
      }
    }

    const fileBytes = fs.readFileSync(uploadRecord.filePath);
    const ext = path.extname(uploadRecord.meta.originalName).toLowerCase();
    const mime =
      ext === '.mp3'
        ? 'audio/mpeg'
        : ext === '.flac'
          ? 'audio/flac'
          : ext === '.m4a'
            ? 'audio/mp4'
            : 'audio/wav';

    const formData = new FormData();
    formData.append('audio', new Blob([fileBytes], { type: mime }), uploadRecord.meta.originalName || `source${ext || '.wav'}`);
    formData.append('jobId', jobId);
    formData.append('engine', String(req.body.engine || 'rvc'));
    formData.append('targetVoiceId', String(req.body.targetVoiceId));
    formData.append('pitch', String(typeof req.body.pitch === 'number' ? req.body.pitch : 0));
    formData.append('f0Method', String(req.body.f0Method || 'rmvpe'));
    formData.append('indexRate', String(typeof req.body.indexRate === 'number' ? req.body.indexRate : 0.75));
    formData.append('filterRadius', String(typeof req.body.filterRadius === 'number' ? req.body.filterRadius : 3));
    formData.append('rmsMixRate', String(typeof req.body.rmsMixRate === 'number' ? req.body.rmsMixRate : 0.25));
    formData.append('protect', String(typeof req.body.protect === 'number' ? req.body.protect : 0.33));
    formData.append('outputFormat', String(req.body.outputFormat || 'wav'));
    formData.append('sampleRate', String(typeof req.body.sampleRate === 'number' ? req.body.sampleRate : 48000));
    formData.append('resample48k', String(req.body.resample48k !== false));
    formData.append('noiseReduction', String(Boolean(req.body.noiseReduction)));
    formData.append('normalizeOut', String(req.body.normalizeOut !== false));
    formData.append('targetLufs', String(typeof req.body.targetLufs === 'number' ? req.body.targetLufs : -16));
    formData.append('consentConfirmed', String(Boolean(req.body.consentConfirmed)));

    const proxyRes = await proxyMultipartToPythonEngine<ProcessingJob>('/voice/convert', formData, {
      jobId,
    });

    if (!proxyRes.ok) {
      const failedJob: ProcessingJob = {
        ...initialJob,
        status: 'failed',
        progress: 0,
        stage: proxyRes.offline ? 'AI Backend Offline' : 'Conversion Failed',
        error: proxyRes.error,
        updatedAt: new Date().toISOString(),
      };
      recordJob(failedJob);
      res.status(proxyRes.status).json({
        error: proxyRes.error,
        offline: proxyRes.offline,
        job: failedJob,
      });
      return;
    }

    const updatedJob = recordJob(
      rewritePythonJobUrls({
        ...initialJob,
        ...proxyRes.data,
        updatedAt: new Date().toISOString(),
      })
    );
    res.json(updatedJob);
  }));

  router.get('/emotion/adapters', asyncHandler(async (_req, res) => {
    const [health, enginesRes] = await Promise.all([checkPythonEngineHealth(), fetchEnginesFromBackend()]);
    res.json({
      adapters: listAllEmotionAdapters({ health, engines: enginesRes.engines }),
    });
  }));

  router.post('/emotion/apply', heavyLimiter, asyncHandler(async (req, res) => {
    const body = req.body ?? {};
    const validation = validateEmotionRequest({
      engine: body.engine,
      text: body.text,
      emotion: body.emotion,
    });
    if (!validation.valid) {
      res.status(400).json({ error: validation.errors.join(' '), details: validation.errors });
      return;
    }

    const engineId = body.engine as EngineId;
    const compatibility = validateEmotionCompatibility(engineId, body.emotion);
    const jobId = `job_emo_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();

    if (!compatibility.compatible) {
      const failedJob = recordJob({
        id: jobId,
        kind: 'emotion',
        status: 'failed',
        progress: 0,
        stage: 'Natural Emotion Unsupported by Selected Model',
        engineUsed: engineId,
        error: compatibility.reason || `${compatibility.engineName} does not support natural emotional synthesis.`,
        createdAt: now,
        updatedAt: now,
      });
      res.status(422).json({
        error: failedJob.error,
        unsupportedNaturalEmotion: true,
        compatibility,
        job: failedJob,
      });
      return;
    }

    const isCloud = engineId === 'cloud_neural';

    const initialJob: ProcessingJob = {
      id: jobId,
      kind: 'emotion',
      status: 'processing',
      progress: 15,
      stage: isCloud
        ? 'Rendering Expressive Emotion Audition via Neural Cloud'
        : `Dispatching Expressive Conditioning to ${compatibility.adapterName}`,
      createdAt: now,
      updatedAt: now,
    };
    recordJob(initialJob);

    if (isCloud) {
      const auditionText =
        typeof body.text === 'string' && body.text.trim().length > 0 ? body.text.trim().slice(0, 1200) : '';
      if (!auditionText) {
        res.status(400).json({ error: 'Provide audition script text to preview blended emotion.' });
        return;
      }
      if (!isCloudVoiceAvailable()) {
        const failedJob = recordJob({
          ...initialJob,
          status: 'failed',
          progress: 0,
          stage: 'Cloud Engine Unavailable',
          error: 'Cloud Neural Speech Engine is unavailable.',
          updatedAt: new Date().toISOString(),
        });
        res.status(503).json({ error: failedJob.error, offline: true, job: failedJob });
        return;
      }
      try {
        const result = await synthesizeCloudSpeech({
          text: auditionText,
          voiceId: body.voiceId,
          language: body.language,
          emotion: body.emotion,
          voiceControls: body.voiceControls,
          useFlagshipVoiceDesign: true,
        });
        const completedJob = recordJob({
          ...initialJob,
          status: 'completed',
          progress: 100,
          stage: `Expressive emotion audition ready (${result.durationSec}s · ${result.voiceName})`,
          outputUrl: result.outputUrl,
          durationSec: result.durationSec,
          sampleRate: result.sampleRate,
          engineUsed: 'cloud_neural',
          voiceName: result.voiceName,
          updatedAt: new Date().toISOString(),
        });
        res.json({ ...completedJob, styleUsed: result.styleUsed, compatibility });
        return;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Emotion audition failed.';
        const failedJob = recordJob({
          ...initialJob,
          status: 'failed',
          progress: 0,
          stage: 'Emotion Engine Error',
          error: message,
          updatedAt: new Date().toISOString(),
        });
        res.status(502).json({ error: message, offline: false, job: failedJob });
        return;
      }
    }

    const proxyRes = await proxyJsonToPythonEngine<ProcessingJob>('/emotion/apply', {
      method: 'POST',
      body: { ...body, jobId },
      jobId,
    });

    if (!proxyRes.ok) {
      const failedJob = recordJob({
        ...initialJob,
        status: 'failed',
        progress: 0,
        stage: proxyRes.offline ? 'AI Backend Offline' : 'Emotion Engine Error',
        error: proxyRes.error,
        updatedAt: new Date().toISOString(),
      });
      res.status(proxyRes.status).json({ error: proxyRes.error, offline: proxyRes.offline, job: failedJob });
      return;
    }

    res.json(
      recordJob(
        rewritePythonJobUrls({
          ...initialJob,
          ...proxyRes.data,
          updatedAt: new Date().toISOString(),
        })
      )
    );
  }));

  router.post('/dialogue/render', heavyLimiter, asyncHandler(async (req, res) => {
    const cues = Array.isArray(req.body?.cues) ? req.body.cues : [];
    const validCues = cues.filter(
      (c: unknown): c is Record<string, unknown> =>
        Boolean(c && typeof c === 'object' && typeof (c as { text?: unknown }).text === 'string' && (c as { text: string }).text.trim().length > 0)
    );
    if (validCues.length === 0) {
      res.status(400).json({ error: 'Add at least one non-empty dialogue cue before rendering.' });
      return;
    }

    const jobId = `job_dlg_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const initialJob: ProcessingJob = {
      id: jobId,
      kind: 'dialogue',
      status: 'processing',
      progress: 15,
      stage: `Rendering ${validCues.length} dialogue cue(s) via VoiceForge Neural Cloud`,
      createdAt: now,
      updatedAt: now,
    };
    recordJob(initialJob);

    if (!isCloudVoiceAvailable()) {
      const failedJob = recordJob({
        ...initialJob,
        status: 'failed',
        progress: 0,
        stage: 'Cloud Engine Unavailable',
        error: 'Cloud Neural Speech Engine is unavailable. Configure GEMINI_API_KEY or connect the local Python FastAPI server.',
        updatedAt: new Date().toISOString(),
      });
      res.status(503).json({ error: failedJob.error, offline: true, job: failedJob });
      return;
    }

    try {
      const result = await renderDialogueCloud(
        validCues.slice(0, 12).map((c: Record<string, unknown>) => ({
          speakerName: String(c.speakerName || 'Speaker').slice(0, 60),
          voiceId: String(c.voiceId || 'vf-cloud-kore'),
          genderTransform:
            typeof c.genderTransform === 'string'
              ? (c.genderTransform as Parameters<typeof renderDialogueCloud>[0][number]['genderTransform'])
              : undefined,
          text: String(c.text).trim().slice(0, 1000),
          emotion: typeof c.emotion === 'string' ? c.emotion : undefined,
          emotionIntensity: typeof c.emotionIntensity === 'number' ? c.emotionIntensity : 65,
          speakingSpeed: typeof c.speakingSpeed === 'number' ? c.speakingSpeed : 1.0,
          pitch: typeof c.pitch === 'number' ? c.pitch : 0,
          pauseAfterMs: typeof c.pauseAfterMs === 'number' ? c.pauseAfterMs : 450,
        }))
      );
      const completedJob = recordJob({
        ...initialJob,
        status: 'completed',
        progress: 100,
        stage: `Dialogue mixdown complete (${result.durationSec}s · ${validCues.length} cues)`,
        outputUrl: result.outputUrl,
        durationSec: result.durationSec,
        sampleRate: result.sampleRate,
        engineUsed: 'cloud_neural',
        voiceName: result.voiceName,
        updatedAt: new Date().toISOString(),
      });
      res.json(completedJob);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Dialogue rendering failed.';
      const failedJob = recordJob({
        ...initialJob,
        status: 'failed',
        progress: 0,
        stage: 'Dialogue Render Error',
        error: message,
        updatedAt: new Date().toISOString(),
      });
      res.status(502).json({ error: message, offline: false, job: failedJob });
    }
  }));

  router.post('/audio/effects', heavyLimiter, asyncHandler(async (req, res) => {
    const body = req.body ?? {};
    const sourceUploadId = typeof body.sourceUploadId === 'string' ? body.sourceUploadId.trim() : '';
    if (!sourceUploadId || !isValidDocumentId(sourceUploadId)) {
      res.status(400).json({ error: 'Upload or load a valid audio track before running backend DSP effects.' });
      return;
    }
    if (body.effects !== undefined && !Array.isArray(body.effects)) {
      res.status(400).json({ error: 'effects must be an array of DSP effect settings.' });
      return;
    }

    const uploadRecord = getUploadedAudioRecord(sourceUploadId);
    if (!uploadRecord) {
      res.status(404).json({ error: 'Source audio file not found or expired on server. Please re-upload.' });
      return;
    }

    const jobId = `job_fx_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const initialJob: ProcessingJob = {
      id: jobId,
      kind: 'effects',
      status: 'processing',
      progress: 10,
      stage: 'Dispatching FFmpeg / Pedalboard DSP chain',
      createdAt: now,
      updatedAt: now,
    };
    recordJob(initialJob);

    if (!getEngineBaseUrl()) {
      try {
        const result = await applyLocalAudioEffects({
          sourceFilePath: uploadRecord.filePath,
          voiceControls: body.voiceControls && typeof body.voiceControls === 'object' ? body.voiceControls : {},
          effects: Array.isArray(body.effects) ? body.effects.slice(0, 20) : [],
        });
        const completedJob = recordJob({
          ...initialJob,
          status: 'completed',
          progress: 100,
          stage: `FFmpeg DSP chain applied (${result.activeFilterCount} active filter(s))`,
          outputUrl: result.outputUrl,
          outputFormat: result.outputFormat,
          durationSec: result.durationSec,
          sampleRate: result.sampleRate,
          engineUsed: 'dsp',
          updatedAt: new Date().toISOString(),
        });
        res.json(completedJob);
        return;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Host FFmpeg DSP processing failed.';
        const failedJob = recordJob({
          ...initialJob,
          status: 'failed',
          progress: 0,
          stage: 'DSP Processing Error',
          error: message,
          updatedAt: new Date().toISOString(),
        });
        res.status(500).json({ error: message, offline: false, job: failedJob });
        return;
      }
    }

    const fileBytes = fs.readFileSync(uploadRecord.filePath);
    const ext = path.extname(uploadRecord.meta.originalName).toLowerCase() || '.wav';
    const formData = new FormData();
    formData.append(
      'audio',
      new Blob([fileBytes], { type: resolveAudioMime(ext) }),
      uploadRecord.meta.originalName || `source${ext}`
    );
    formData.append('jobId', jobId);
    formData.append('voiceControlsJson', JSON.stringify(body.voiceControls ?? {}));
    formData.append('effectsJson', JSON.stringify(Array.isArray(body.effects) ? body.effects.slice(0, 20) : []));
    formData.append('outputFormat', 'wav');

    const proxyRes = await proxyMultipartToPythonEngine<ProcessingJob>('/audio/effects', formData, {
      jobId,
    });

    if (!proxyRes.ok) {
      const failedJob = recordJob({
        ...initialJob,
        status: 'failed',
        progress: 0,
        stage: proxyRes.offline ? 'AI Backend Offline' : 'DSP Processing Error',
        error: proxyRes.error,
        updatedAt: new Date().toISOString(),
      });
      res.status(proxyRes.status).json({ error: proxyRes.error, offline: proxyRes.offline, job: failedJob });
      return;
    }

    res.json(
      recordJob(
        rewritePythonJobUrls({
          ...initialJob,
          ...proxyRes.data,
          updatedAt: new Date().toISOString(),
        })
      )
    );
  }));

  router.post('/audio/master', heavyLimiter, asyncHandler(async (req, res) => {
    const body = req.body ?? {};
    const sourceUploadId = typeof body.sourceUploadId === 'string' ? body.sourceUploadId.trim() : '';
    if (!sourceUploadId || !isValidDocumentId(sourceUploadId)) {
      res.status(400).json({ error: 'Upload or load a valid audio track before running backend mastering.' });
      return;
    }

    const cfg = body.exportConfig && typeof body.exportConfig === 'object' ? body.exportConfig : {};
    const format = typeof cfg.format === 'string' ? cfg.format.toLowerCase().trim() : 'wav';
    if (!['wav', 'mp3', 'flac'].includes(format)) {
      res.status(400).json({ error: 'Export format must be wav, mp3, or flac.' });
      return;
    }
    const targetLufs = typeof cfg.targetLufs === 'number' ? cfg.targetLufs : -16;
    if (!Number.isFinite(targetLufs) || targetLufs < -24 || targetLufs > -10) {
      res.status(400).json({ error: 'targetLufs must be between -24 and -10 LUFS.' });
      return;
    }
    const ceilingDb = typeof cfg.ceilingDb === 'number' ? cfg.ceilingDb : -1.0;
    if (!Number.isFinite(ceilingDb) || ceilingDb < -6 || ceilingDb > 0) {
      res.status(400).json({ error: 'ceilingDb must be between -6 and 0 dBTP.' });
      return;
    }
    const sampleRate: 44100 | 48000 = cfg.sampleRate === 44100 ? 44100 : 48000;

    const uploadRecord = getUploadedAudioRecord(sourceUploadId);
    if (!uploadRecord) {
      res.status(404).json({ error: 'Source audio file not found or expired on server. Please re-upload.' });
      return;
    }

    const jobId = `job_mst_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const initialJob: ProcessingJob = {
      id: jobId,
      kind: 'master',
      status: 'processing',
      progress: 10,
      stage: 'Dispatching Mastering & LUFS Normalization',
      createdAt: now,
      updatedAt: now,
    };
    recordJob(initialJob);

    if (!getEngineBaseUrl()) {
      try {
        const result = await runLocalAudioMastering({
          sourceFilePath: uploadRecord.filePath,
          format: format as 'wav' | 'mp3' | 'flac',
          sampleRate,
          loudnessNormalization: cfg.loudnessNormalization !== false,
          targetLufs,
          peakLimiting: cfg.peakLimiting !== false,
          ceilingDb,
        });
        const completedJob = recordJob({
          ...initialJob,
          status: 'completed',
          progress: 100,
          stage: `Mastered to ${targetLufs.toFixed(1)} LUFS (${result.outputFormat.toUpperCase()} · ${(result.sampleRate / 1000).toFixed(1)} kHz)`,
          outputUrl: result.outputUrl,
          outputFormat: result.outputFormat,
          durationSec: result.durationSec,
          sampleRate: result.sampleRate,
          engineUsed: 'dsp',
          updatedAt: new Date().toISOString(),
        });
        res.json(completedJob);
        return;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Host FFmpeg mastering failed.';
        const failedJob = recordJob({
          ...initialJob,
          status: 'failed',
          progress: 0,
          stage: 'Mastering Failed',
          error: message,
          updatedAt: new Date().toISOString(),
        });
        res.status(500).json({ error: message, offline: false, job: failedJob });
        return;
      }
    }

    const fileBytes = fs.readFileSync(uploadRecord.filePath);
    const ext = path.extname(uploadRecord.meta.originalName).toLowerCase() || '.wav';
    const formData = new FormData();
    formData.append(
      'audio',
      new Blob([fileBytes], { type: resolveAudioMime(ext) }),
      uploadRecord.meta.originalName || `source${ext}`
    );
    formData.append('jobId', jobId);
    formData.append('outputFormat', format);
    formData.append('sampleRate', String(sampleRate));
    formData.append('loudnessNormalization', String(cfg.loudnessNormalization !== false));
    formData.append('targetLufs', String(targetLufs));
    formData.append('peakLimiting', String(cfg.peakLimiting !== false));
    formData.append('ceilingDb', String(ceilingDb));

    const proxyRes = await proxyMultipartToPythonEngine<ProcessingJob>('/audio/master', formData, {
      jobId,
    });

    if (!proxyRes.ok) {
      const failedJob = recordJob({
        ...initialJob,
        status: 'failed',
        progress: 0,
        stage: proxyRes.offline ? 'AI Backend Offline' : 'Mastering Failed',
        error: proxyRes.error,
        updatedAt: new Date().toISOString(),
      });
      res.status(proxyRes.status).json({ error: proxyRes.error, offline: proxyRes.offline, job: failedJob });
      return;
    }

    res.json(
      recordJob(
        rewritePythonJobUrls({
          ...initialJob,
          ...proxyRes.data,
          updatedAt: new Date().toISOString(),
        })
      )
    );
  }));

  // --- Jobs Polling & Cancellation ---

  router.get('/jobs', (_req, res) => {
    res.json({ jobs: listRecentJobs() });
  });

  router.get('/jobs/:id', asyncHandler(async (req, res) => {
    const jobId = req.params.id;
    if (!isValidDocumentId(jobId)) {
      res.status(400).json({ error: 'Invalid job ID.' });
      return;
    }

    const proxyRes = await proxyJsonToPythonEngine<ProcessingJob>(`/jobs/${encodeURIComponent(jobId)}`, {
      timeoutMs: 4000,
    });
    if (proxyRes.ok) {
      res.json(recordJob(rewritePythonJobUrls(proxyRes.data)));
      return;
    }

    const local = getRecordedJob(jobId);
    if (!local) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    res.json(local);
  }));

  router.post('/jobs/:id/cancel', asyncHandler(async (req, res) => {
    const jobId = req.params.id;
    if (!isValidDocumentId(jobId)) {
      res.status(400).json({ error: 'Invalid job ID.' });
      return;
    }
    const cancelledLocally = cancelActiveJob(jobId);
    const local = getRecordedJob(jobId);
    if (local && local.status === 'processing') {
      recordJob({ ...local, status: 'cancelled', stage: 'Cancelled by user', updatedAt: new Date().toISOString() });
    }
    await proxyJsonToPythonEngine(`/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST', timeoutMs: 3000 });
    res.json({ cancelled: true, cancelledLocally, jobId });
  }));

  // --- Preset Library CRUD ---

  router.get('/presets', (_req, res) => {
    res.json({ presets: listAllPresets() });
  });

  router.post('/presets', (req, res) => {
    const result = sanitizePresetPayload(req.body ?? {});
    if (!result.valid || !result.preset) {
      res.status(400).json({ error: result.errors.join(' '), details: result.errors });
      return;
    }
    const created = createCustomPreset(result.preset);
    res.status(201).json(created);
  });

  router.put('/presets/:id', (req, res) => {
    const id = req.params.id;
    const result = sanitizePresetPayload(req.body ?? {});
    if (!result.valid || !result.preset) {
      res.status(400).json({ error: result.errors.join(' '), details: result.errors });
      return;
    }
    const updated = updateCustomPreset(id, result.preset);
    if (!updated) {
      res.status(404).json({ error: 'Custom preset not found or built-in presets cannot be overwritten directly.' });
      return;
    }
    res.json(updated);
  });

  router.delete('/presets/:id', (req, res) => {
    const deleted = deleteCustomPreset(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Custom preset not found.' });
      return;
    }
    res.json({ deleted: true, id: req.params.id });
  });

  return router;
}
