import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { UploadedAudioInfo, VoicePreset } from '../../src/shared/types';
import { BUILT_IN_PRESETS } from '../../src/shared/catalog';
import { isValidDocumentId } from '../../src/shared/validation';

const UPLOADS_DIR = path.resolve(process.cwd(), 'tmp_uploads');
const DATA_DIR = path.resolve(process.cwd(), 'data');
const PRESETS_FILE = path.join(DATA_DIR, 'custom-presets.json');

const UPLOAD_TTL_MS = 30 * 60 * 1000; // 30 minutes automatic temporary cleanup

export function ensureStorageDirs(): void {
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function getUploadsDir(): string {
  ensureStorageDirs();
  return UPLOADS_DIR;
}

const uploadRegistry = new Map<string, { meta: UploadedAudioInfo; filePath: string; expiresAt: number }>();

/**
 * Verifies audio magic bytes so renamed non-audio payloads are rejected.
 */
export function verifyAudioMagicBytes(buffer: Buffer, ext: string): boolean {
  if (buffer.length < 12) return false;
  const header4 = buffer.subarray(0, 4).toString('ascii');
  const header8 = buffer.subarray(4, 12).toString('ascii');

  if (ext === '.wav') {
    return header4 === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WAVE';
  }
  if (ext === '.flac') {
    return header4 === 'fLaC';
  }
  if (ext === '.mp3') {
    const isId3 = buffer.subarray(0, 3).toString('ascii') === 'ID3';
    const isFrameSync = buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0;
    return isId3 || isFrameSync;
  }
  if (ext === '.m4a') {
    return header8.includes('ftyp');
  }
  return false;
}

export function resolveConfinedUploadPath(filename: string): string | null {
  ensureStorageDirs();
  const baseName = path.basename(filename);
  const resolved = path.resolve(UPLOADS_DIR, baseName);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

export function registerUploadedAudio(file: {
  originalName: string;
  storedFileName: string;
  sizeBytes: number;
  ext: string;
}): UploadedAudioInfo {
  ensureStorageDirs();
  const id = `upl_${crypto.randomBytes(8).toString('hex')}`;
  const fullPath = resolveConfinedUploadPath(file.storedFileName);
  if (!fullPath) {
    throw new Error('Invalid upload path.');
  }

  const meta: UploadedAudioInfo = {
    id,
    originalName: file.originalName.slice(0, 180),
    format: file.ext.replace('.', '').toUpperCase(),
    sizeBytes: file.sizeBytes,
    url: `/api/uploads/${id}`,
    uploadedAt: new Date().toISOString(),
  };

  uploadRegistry.set(id, {
    meta,
    filePath: fullPath,
    expiresAt: Date.now() + UPLOAD_TTL_MS,
  });

  return meta;
}

export function getUploadedAudioRecord(id: string) {
  if (!isValidDocumentId(id)) return null;
  const record = uploadRegistry.get(id);
  if (!record) return null;
  if (!record.filePath.startsWith(UPLOADS_DIR + path.sep)) return null;
  if (!fs.existsSync(record.filePath)) {
    uploadRegistry.delete(id);
    return null;
  }
  return record;
}

export function deleteUploadedAudio(id: string): boolean {
  if (!isValidDocumentId(id)) return false;
  const record = uploadRegistry.get(id);
  if (!record) return false;
  if (record.filePath.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(record.filePath)) {
    try {
      fs.unlinkSync(record.filePath);
    } catch {
      // ignore unlink errors
    }
  }
  uploadRegistry.delete(id);
  return true;
}

export function saveGeneratedAudioBuffer(
  audioBuffer: Buffer,
  prefix = 'gen',
  format: 'wav' | 'mp3' | 'flac' = 'wav'
): { id: string; url: string; filePath: string; sizeBytes: number } {
  ensureStorageDirs();
  const safePrefix = prefix.replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'gen';
  const safeExt = format === 'mp3' ? 'mp3' : format === 'flac' ? 'flac' : 'wav';
  const id = `${safePrefix}_${crypto.randomBytes(8).toString('hex')}`;
  const storedFileName = `${id}.${safeExt}`;
  const fullPath = resolveConfinedUploadPath(storedFileName);
  if (!fullPath) {
    throw new Error('Invalid generated audio path.');
  }

  fs.writeFileSync(fullPath, audioBuffer);

  const meta: UploadedAudioInfo = {
    id,
    originalName: `${id}.${safeExt}`,
    format: safeExt.toUpperCase(),
    sizeBytes: audioBuffer.length,
    url: `/api/generated/${id}`,
    uploadedAt: new Date().toISOString(),
  };

  uploadRegistry.set(id, {
    meta,
    filePath: fullPath,
    expiresAt: Date.now() + UPLOAD_TTL_MS,
  });

  return {
    id,
    url: meta.url,
    filePath: fullPath,
    sizeBytes: audioBuffer.length,
  };
}

export function getGeneratedAudioRecord(id: string) {
  return getUploadedAudioRecord(id);
}

export function cleanupExpiredUploads(): number {
  const now = Date.now();
  let removed = 0;
  for (const [id, record] of uploadRegistry.entries()) {
    if (record.expiresAt <= now) {
      deleteUploadedAudio(id);
      removed++;
    }
  }
  return removed;
}

// --- Server-Side Preset Persistence (merged with 20 built-in presets) ---

function readCustomPresets(): VoicePreset[] {
  ensureStorageDirs();
  if (!fs.existsSync(PRESETS_FILE)) return [];
  try {
    const raw = fs.readFileSync(PRESETS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as VoicePreset[]) : [];
  } catch {
    return [];
  }
}

function writeCustomPresets(presets: VoicePreset[]): void {
  ensureStorageDirs();
  fs.writeFileSync(PRESETS_FILE, JSON.stringify(presets, null, 2), 'utf8');
}

export function listAllPresets(): VoicePreset[] {
  const custom = readCustomPresets();
  return [...custom, ...BUILT_IN_PRESETS];
}

export function createCustomPreset(data: Omit<VoicePreset, 'id' | 'builtIn'>): VoicePreset {
  const custom = readCustomPresets();
  const created: VoicePreset = {
    ...data,
    id: `preset_${crypto.randomBytes(6).toString('hex')}`,
    builtIn: false,
    updatedAt: new Date().toISOString(),
  };
  custom.unshift(created);
  writeCustomPresets(custom);
  return created;
}

export function updateCustomPreset(id: string, data: Omit<VoicePreset, 'id' | 'builtIn'>): VoicePreset | null {
  if (!isValidDocumentId(id)) return null;
  const custom = readCustomPresets();
  const idx = custom.findIndex((p) => p.id === id);
  if (idx === -1) return null;
  const updated: VoicePreset = {
    ...data,
    id,
    builtIn: false,
    updatedAt: new Date().toISOString(),
  };
  custom[idx] = updated;
  writeCustomPresets(custom);
  return updated;
}

export function deleteCustomPreset(id: string): boolean {
  if (!isValidDocumentId(id)) return false;
  const custom = readCustomPresets();
  const next = custom.filter((p) => p.id !== id);
  if (next.length === custom.length) return false;
  writeCustomPresets(next);
  return true;
}
