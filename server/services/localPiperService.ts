import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { BackendHealth, DiscoveredLanguageInfo, SampleRate, VoiceModelInfo } from '../../src/shared/types';
import { detectHostFfmpegVersion, getPiperModelsDir, VERIFIED_PIPER_SOURCES } from './modelInstallerService';
import { saveGeneratedAudioBuffer } from './storageService';

function toSampleRate(rate: number): SampleRate {
  if (rate === 48000 || rate === 44100 || rate === 24000 || rate === 22050) return rate;
  return rate >= 46000 ? 48000 : rate >= 32000 ? 44100 : rate >= 23000 ? 24000 : 22050;
}

const execFileAsync = promisify(execFile);

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  hi: 'Hindi',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  it: 'Italian',
  pt: 'Portuguese',
  ja: 'Japanese',
  ko: 'Korean',
  zh: 'Chinese',
  ar: 'Arabic',
  ru: 'Russian',
  nl: 'Dutch',
  pl: 'Polish',
  tr: 'Turkish',
  uk: 'Ukrainian',
  vi: 'Vietnamese',
};

const loadedLocalPiperIds = new Set<string>();

export interface LocalPiperDiscoveredVoice {
  id: string;
  fileStem: string;
  onnxPath: string;
  configPath: string;
  info: VoiceModelInfo;
}

export function detectLocalPiperBinary(): { binPath: string; espeakDataDir: string | null } | null {
  const candidates: string[] = [];
  if (process.env.PIPER_BIN && process.env.PIPER_BIN.trim()) {
    candidates.push(path.resolve(process.env.PIPER_BIN.trim()));
  }
  candidates.push(path.resolve(process.cwd(), 'python-voice-engine', 'bin', 'piper', 'piper'));

  for (const binPath of candidates) {
    try {
      if (fs.existsSync(binPath) && fs.statSync(binPath).isFile()) {
        const espeakCandidate = path.join(path.dirname(binPath), 'espeak-ng-data');
        return {
          binPath,
          espeakDataDir: fs.existsSync(espeakCandidate) ? espeakCandidate : null,
        };
      }
    } catch {
      // continue
    }
  }
  return null;
}

function normalizeVoiceIdFromStem(stem: string): string {
  for (const src of Object.values(VERIFIED_PIPER_SOURCES)) {
    if (src.fileStem === stem) return src.modelId;
  }
  const slug = stem
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.startsWith('piper-') ? slug : `piper-${slug}`;
}

export function discoverLocalPiperVoices(): LocalPiperDiscoveredVoice[] {
  const dir = getPiperModelsDir();
  if (!fs.existsSync(dir)) return [];

  const entries = fs.readdirSync(dir);
  const discovered: LocalPiperDiscoveredVoice[] = [];

  for (const entry of entries) {
    if (!entry.endsWith('.onnx')) continue;
    const onnxPath = path.resolve(dir, entry);
    const configPath = path.resolve(dir, `${entry}.json`);
    if (path.dirname(onnxPath) !== dir || path.dirname(configPath) !== dir) continue;
    if (!fs.existsSync(configPath)) continue;

    let stat: fs.Stats;
    try {
      stat = fs.statSync(onnxPath);
      if (stat.size < 1024 * 100) continue;
    } catch {
      continue;
    }

    let cfg: Record<string, unknown> = {};
    try {
      cfg = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Record<string, unknown>;
    } catch {
      continue;
    }

    const stem = entry.slice(0, -'.onnx'.length);
    const voiceId = normalizeVoiceIdFromStem(stem);

    // Parse locale/language from config or filename stem (e.g. hi_IN-pratham-medium)
    const langObj = (cfg.language && typeof cfg.language === 'object' ? cfg.language : {}) as Record<string, unknown>;
    const stemParts = stem.split('-');
    const localeRaw = String(langObj.code || stemParts[0] || 'en_US');
    const langCode = String(langObj.family || localeRaw.split(/[_-]/)[0] || 'en').toLowerCase();
    const languageName = String(langObj.name_english || LANGUAGE_NAMES[langCode] || langCode.toUpperCase());
    const speakerNameRaw = stemParts[1] || stem;
    const quality = (stemParts[2] || 'medium').toLowerCase();
    const audioObj = (cfg.audio && typeof cfg.audio === 'object' ? cfg.audio : {}) as Record<string, unknown>;
    const sampleRate = toSampleRate(Number(audioObj.sample_rate || 22050));
    const numSpeakers = Number(cfg.num_speakers || 1);
    const prettySpeaker = speakerNameRaw.charAt(0).toUpperCase() + speakerNameRaw.slice(1);
    const lowerStem = stem.toLowerCase();
    const gender: VoiceModelInfo['gender'] =
      lowerStem.includes('lessac') || lowerStem.includes('amy') || lowerStem.includes('kathleen')
        ? 'Female'
        : lowerStem.includes('ryan') || lowerStem.includes('pratham') || lowerStem.includes('davefx')
          ? 'Male'
          : 'Neutral';

    // Installed checkpoints are automatically marked loaded when the native Piper CLI binary is present
    const binPresent = detectLocalPiperBinary() !== null;
    if (binPresent && !loadedLocalPiperIds.has(`__unloaded:${voiceId}`)) {
      loadedLocalPiperIds.add(voiceId);
    }

    const fileSizeMb = Number((stat.size / (1024 * 1024)).toFixed(1));
    const info: VoiceModelInfo = {
      id: voiceId,
      name: `Piper ${prettySpeaker} (${localeRaw} · ${quality})`,
      engine: 'piper',
      gender,
      ageGroup: 'Adult',
      language: langCode,
      languageName,
      accent: localeRaw.replace('_', '-'),
      style: numSpeakers > 1 ? `Local ONNX (${quality} · ${numSpeakers} speakers)` : `Local ONNX (${quality})`,
      sampleRate,
      installed: true,
      loaded: loadedLocalPiperIds.has(voiceId),
      fileSizeMb,
    };

    discovered.push({
      id: voiceId,
      fileStem: stem,
      onnxPath,
      configPath,
      info,
    });
  }

  return discovered.sort((a, b) => a.info.name.localeCompare(b.info.name));
}

export function getLocalPiperDiscoveredLanguages(): DiscoveredLanguageInfo[] {
  const voices = discoverLocalPiperVoices();
  const map = new Map<string, DiscoveredLanguageInfo>();
  for (const v of voices) {
    const existing = map.get(v.info.language);
    if (existing) {
      existing.voiceCount += 1;
    } else {
      map.set(v.info.language, {
        code: v.info.language,
        name: v.info.languageName || LANGUAGE_NAMES[v.info.language] || v.info.language.toUpperCase(),
        voiceCount: 1,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function getLocalPiperRuntimeInfo(): NonNullable<BackendHealth['piperRuntime']> {
  const bin = detectLocalPiperBinary();
  const voices = discoverLocalPiperVoices();
  const langs = getLocalPiperDiscoveredLanguages();
  return {
    available: bin !== null,
    backend: bin ? 'piper_cli' : 'none',
    ffmpegAvailable: detectHostFfmpegVersion() !== null,
    discoveredVoices: voices.length,
    discoveredLanguages: langs.map((l) => l.code),
    modelsDir: getPiperModelsDir(),
  };
}

export function loadLocalPiperVoice(modelId: string): { ok: boolean; message: string; voiceId?: string } {
  const bin = detectLocalPiperBinary();
  if (!bin) {
    return { ok: false, message: 'Local Piper ONNX binary is not available on this host.' };
  }
  const voices = discoverLocalPiperVoices();
  const target = voices.find((v) => v.id === modelId || v.fileStem === modelId);
  if (!target) {
    return { ok: false, message: `Piper model '${modelId}' is not installed on disk yet. Click Install Model first.` };
  }
  loadedLocalPiperIds.delete(`__unloaded:${target.id}`);
  loadedLocalPiperIds.add(target.id);
  return {
    ok: true,
    voiceId: target.id,
    message: `Loaded ${target.info.name} into native Piper ONNX runtime.`,
  };
}

export function unloadLocalPiperVoice(modelId: string): { ok: boolean; message: string } {
  loadedLocalPiperIds.delete(modelId);
  loadedLocalPiperIds.add(`__unloaded:${modelId}`);
  return {
    ok: true,
    message: `Unloaded ${modelId} from active Piper runtime.`,
  };
}

function readWavDurationSec(wavBuffer: Buffer): { durationSec: number; sampleRate: number } {
  if (wavBuffer.length < 44) return { durationSec: 0, sampleRate: 22050 };
  const sampleRate = wavBuffer.readUInt32LE(24) || 22050;
  const byteRate = wavBuffer.readUInt32LE(28) || sampleRate * 2;
  // Find "data" chunk cleanly
  let offset = 12;
  let dataBytes = wavBuffer.length - 44;
  while (offset + 8 <= wavBuffer.length) {
    const chunkId = wavBuffer.subarray(offset, offset + 4).toString('ascii');
    const chunkSize = wavBuffer.readUInt32LE(offset + 4);
    if (chunkId === 'data') {
      dataBytes = chunkSize;
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  const durationSec = byteRate > 0 ? Number((dataBytes / byteRate).toFixed(2)) : 0;
  return { durationSec, sampleRate };
}

export interface LocalPiperSynthesisRequest {
  text: string;
  voiceId: string;
  language?: string;
  speakingSpeed?: number;
  pitch?: number;
  speakerId?: number;
  outputFormat?: 'wav' | 'mp3' | 'flac';
  sampleRate?: number;
  channels?: 'mono' | 'stereo';
  bitDepth?: 16 | 24;
}

export async function synthesizeLocalPiper(req: LocalPiperSynthesisRequest): Promise<{
  outputUrl: string;
  outputFormat: 'wav' | 'mp3' | 'flac';
  durationSec: number;
  sampleRate: SampleRate;
  voiceName: string;
}> {
  const bin = detectLocalPiperBinary();
  if (!bin) {
    throw new Error('Native Piper ONNX binary is not installed on this server.');
  }

  const voices = discoverLocalPiperVoices();
  const voice = voices.find((v) => v.id === req.voiceId || v.fileStem === req.voiceId);
  if (!voice) {
    throw new Error(
      `Piper voice '${req.voiceId}' is not installed on disk. Install it in Model Manager first.`
    );
  }

  const cleanText = req.text.trim();
  if (!cleanText) {
    throw new Error('Text input cannot be empty.');
  }

  const speed = Math.max(0.5, Math.min(2.0, Number(req.speakingSpeed ?? 1.0)));
  const lengthScale = Number((1.0 / speed).toFixed(3));
  const pitch = Math.max(-12, Math.min(12, Number(req.pitch ?? 0)));
  const outputFormat: 'wav' | 'mp3' | 'flac' =
    req.outputFormat === 'mp3' ? 'mp3' : req.outputFormat === 'flac' ? 'flac' : 'wav';

  const tmpBase = path.join(os.tmpdir(), `vf_piper_${crypto.randomBytes(8).toString('hex')}`);
  const rawWavPath = `${tmpBase}_raw.wav`;
  const finalOutPath = `${tmpBase}_out.${outputFormat}`;

  const args: string[] = [
    '--model',
    voice.onnxPath,
    '--config',
    voice.configPath,
    '--output_file',
    rawWavPath,
    '--length_scale',
    String(lengthScale),
    '--sentence_silence',
    '0.22',
  ];

  if (bin.espeakDataDir) {
    args.push('--espeak_data', bin.espeakDataDir);
  }
  if (typeof req.speakerId === 'number' && Number.isInteger(req.speakerId) && req.speakerId >= 0) {
    args.push('--speaker', String(req.speakerId));
  }

  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(bin.binPath, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          ...process.env,
          LD_LIBRARY_PATH: `${path.dirname(bin.binPath)}${process.env.LD_LIBRARY_PATH ? `:${process.env.LD_LIBRARY_PATH}` : ''}`,
        },
      });

      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('Piper ONNX synthesis timed out after 45 seconds.'));
      }, 45000);

      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });

      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0 || !fs.existsSync(rawWavPath)) {
          reject(new Error(`Piper ONNX exited with code ${code}: ${stderr.trim().slice(0, 240)}`));
          return;
        }
        resolve();
      });

      child.stdin.write(`${cleanText}\n`);
      child.stdin.end();
    });

    const rawWavBuf = fs.readFileSync(rawWavPath);
    const { durationSec, sampleRate: nativeRateRaw } = readWavDurationSec(rawWavBuf);
    const nativeRate = toSampleRate(nativeRateRaw);
    const targetRate: SampleRate =
      req.sampleRate === 44100 || req.sampleRate === 48000 ? req.sampleRate : nativeRate;
    const channels = req.channels === 'stereo' ? 2 : 1;
    const needsFfmpeg =
      outputFormat !== 'wav' || Math.abs(pitch) >= 0.25 || targetRate !== nativeRate || channels === 2 || req.bitDepth === 24;

    if (!needsFfmpeg) {
      const saved = saveGeneratedAudioBuffer(rawWavBuf, 'piper', 'wav');
      return {
        outputUrl: saved.url,
        outputFormat: 'wav',
        durationSec,
        sampleRate: nativeRate,
        voiceName: voice.info.name,
      };
    }

    if (!detectHostFfmpegVersion()) {
      if (outputFormat !== 'wav') {
        throw new Error(`FFmpeg is required to export ${outputFormat.toUpperCase()} audio.`);
      }
      const saved = saveGeneratedAudioBuffer(rawWavBuf, 'piper', 'wav');
      return {
        outputUrl: saved.url,
        outputFormat: 'wav',
        durationSec,
        sampleRate: nativeRate,
        voiceName: voice.info.name,
      };
    }

    const filters: string[] = [];
    if (Math.abs(pitch) >= 0.25) {
      const factor = Math.pow(2, pitch / 12);
      const shiftedRate = Math.round(nativeRate * factor);
      const invFactor = Number((1 / factor).toFixed(4));
      filters.push(`asetrate=${shiftedRate}`);
      filters.push(`aresample=${targetRate}`);
      filters.push(`atempo=${Math.max(0.5, Math.min(2.0, invFactor))}`);
    }

    const ffArgs: string[] = ['-y', '-i', rawWavPath];
    if (filters.length > 0) {
      ffArgs.push('-af', filters.join(','));
    }
    ffArgs.push('-ar', String(targetRate), '-ac', String(channels));

    if (outputFormat === 'mp3') {
      ffArgs.push('-codec:a', 'libmp3lame', '-b:a', '320k');
    } else if (outputFormat === 'flac') {
      ffArgs.push('-codec:a', 'flac');
    } else {
      ffArgs.push('-codec:a', req.bitDepth === 24 ? 'pcm_s24le' : 'pcm_s16le');
    }
    ffArgs.push(finalOutPath);

    await execFileAsync('ffmpeg', ffArgs, { timeout: 30000 });
    const outBuf = fs.readFileSync(finalOutPath);
    const saved = saveGeneratedAudioBuffer(outBuf, 'piper', outputFormat);

    return {
      outputUrl: saved.url,
      outputFormat,
      durationSec,
      sampleRate: targetRate,
      voiceName: voice.info.name,
    };
  } finally {
    for (const p of [rawWavPath, finalOutPath]) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore cleanup error
      }
    }
  }
}
