import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { detectHostFfmpegVersion } from './modelInstallerService';
import { saveGeneratedAudioBuffer } from './storageService';

const execFileAsync = promisify(execFile);

function clampFloat(val: unknown, lo: number, hi: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

export function buildLocalDspFilterChain(
  voiceControls: Record<string, unknown>,
  effects: Array<Record<string, unknown>>
): string[] {
  const filters: string[] = [];
  const enabledMap = new Map<string, Record<string, unknown>>();
  for (const fx of effects) {
    if (fx && typeof fx === 'object' && fx.enabled === true && typeof fx.id === 'string') {
      enabledMap.set(fx.id, fx);
    }
  }

  const bass = clampFloat(voiceControls.bass, -12, 12, 0);
  const treble = clampFloat(voiceControls.treble, -12, 12, 0);
  if (Math.abs(bass) >= 0.25) filters.push(`bass=g=${bass.toFixed(2)}:f=180`);
  if (Math.abs(treble) >= 0.25) filters.push(`treble=g=${treble.toFixed(2)}:f=7800`);

  const nr = enabledMap.get('noise_reduction');
  if (nr) {
    const intensity = clampFloat(nr.intensity, 0, 100, 40);
    const nf = -20 - (intensity / 100) * 30;
    filters.push(`afftdn=nf=${nf.toFixed(1)}`);
  }

  const deess = enabledMap.get('deesser');
  if (deess) {
    const intensity = clampFloat(deess.intensity, 0, 100, 45);
    const gain = -(intensity / 100) * 7.5;
    filters.push(`equalizer=f=6800:t=q:w=2.4:g=${gain.toFixed(2)}`);
  }

  if (enabledMap.has('telephone')) {
    filters.push('highpass=f=320,lowpass=f=3200');
  } else if (enabledMap.has('walkie_talkie')) {
    filters.push('highpass=f=450,lowpass=f=2800');
  } else if (enabledMap.has('radio')) {
    filters.push('highpass=f=180,lowpass=f=5200');
  }

  const comp = enabledMap.get('compression');
  if (comp) {
    const intensity = clampFloat(comp.intensity, 0, 100, 50);
    const ratio = 2 + (intensity / 100) * 6;
    filters.push(`acompressor=threshold=-18dB:ratio=${ratio.toFixed(2)}:attack=5:release=120`);
  }

  const echo = enabledMap.get('echo') ?? enabledMap.get('delay');
  if (echo) {
    const intensity = clampFloat(echo.intensity, 0, 100, 35) / 100;
    const delayMs = enabledMap.has('echo') ? 220 : 130;
    const decay = Math.max(0.1, Math.min(0.6, intensity * 0.55));
    filters.push(`aecho=0.8:0.85:${delayMs}:${decay.toFixed(2)}`);
  }

  if (enabledMap.has('limiter')) {
    filters.push('alimiter=limit=0.92');
  }

  return filters;
}

function readWavDurationSec(wavBuf: Buffer): number {
  if (wavBuf.length < 44) return 0;
  const byteRate = wavBuf.readUInt32LE(28);
  if (!byteRate) return 0;
  return Number((Math.max(0, wavBuf.length - 44) / byteRate).toFixed(2));
}

async function runFfmpegChain(
  sourceFilePath: string,
  filters: string[],
  format: 'wav' | 'mp3' | 'flac',
  sampleRate: 44100 | 48000,
  prefix: string
): Promise<{ outputUrl: string; outputFormat: 'wav' | 'mp3' | 'flac'; durationSec: number; sampleRate: 44100 | 48000 }> {
  if (!detectHostFfmpegVersion()) {
    throw new Error('FFmpeg is not installed on this server.');
  }

  const tmpOut = path.join(os.tmpdir(), `vf_${prefix}_${crypto.randomBytes(8).toString('hex')}.${format}`);
  const args: string[] = ['-y', '-i', sourceFilePath];
  if (filters.length > 0) {
    args.push('-af', filters.join(','));
  }
  args.push('-ar', String(sampleRate));
  if (format === 'mp3') {
    args.push('-codec:a', 'libmp3lame', '-b:a', '320k');
  } else if (format === 'flac') {
    args.push('-codec:a', 'flac');
  } else {
    args.push('-codec:a', 'pcm_s16le');
  }
  args.push(tmpOut);

  try {
    await execFileAsync('ffmpeg', args, { timeout: 45000 });
    const buf = fs.readFileSync(tmpOut);
    const saved = saveGeneratedAudioBuffer(buf, prefix, format);
    const durationSec = format === 'wav' ? readWavDurationSec(buf) : 0;
    return {
      outputUrl: saved.url,
      outputFormat: format,
      durationSec,
      sampleRate,
    };
  } finally {
    try {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    } catch {
      // ignore cleanup error
    }
  }
}

export async function applyLocalAudioEffects(params: {
  sourceFilePath: string;
  voiceControls?: Record<string, unknown>;
  effects?: Array<Record<string, unknown>>;
}): Promise<{
  outputUrl: string;
  outputFormat: 'wav' | 'mp3' | 'flac';
  durationSec: number;
  sampleRate: 44100 | 48000;
  activeFilterCount: number;
}> {
  const filters = buildLocalDspFilterChain(params.voiceControls ?? {}, params.effects ?? []);
  const res = await runFfmpegChain(params.sourceFilePath, filters, 'wav', 48000, 'dsp');
  return {
    ...res,
    activeFilterCount: filters.length,
  };
}

export async function runLocalAudioMastering(params: {
  sourceFilePath: string;
  format: 'wav' | 'mp3' | 'flac';
  sampleRate: 44100 | 48000;
  loudnessNormalization: boolean;
  targetLufs: number;
  peakLimiting: boolean;
  ceilingDb: number;
}): Promise<{
  outputUrl: string;
  outputFormat: 'wav' | 'mp3' | 'flac';
  durationSec: number;
  sampleRate: 44100 | 48000;
}> {
  const lufs = clampFloat(params.targetLufs, -24, -10, -16);
  const ceiling = clampFloat(params.ceilingDb, -6, 0, -1);
  const filters: string[] = [];
  if (params.loudnessNormalization) {
    filters.push(`loudnorm=I=${lufs.toFixed(1)}:TP=${ceiling.toFixed(1)}:LRA=11`);
  }
  if (params.peakLimiting) {
    const linearLimit = Math.max(0.5, Math.min(1.0, Math.pow(10, ceiling / 20)));
    filters.push(`alimiter=limit=${linearLimit.toFixed(3)}`);
  }
  return runFfmpegChain(params.sourceFilePath, filters, params.format, params.sampleRate, 'mst');
}
