/**
 * Pure WAV buffer utilities (24 kHz mono 16-bit PCM standard for neural TTS outputs).
 * Used server-side for duration calculation and multi-character dialogue stitching.
 */

export interface WavHeaderInfo {
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  dataOffset: number;
  dataLength: number;
  durationSec: number;
}

export function parseWavHeader(buf: Buffer): WavHeaderInfo | null {
  if (buf.length < 44) return null;
  if (buf.subarray(0, 4).toString('ascii') !== 'RIFF') return null;
  if (buf.subarray(8, 12).toString('ascii') !== 'WAVE') return null;

  let offset = 12;
  let sampleRate = 24000;
  let numChannels = 1;
  let bitsPerSample = 16;
  let dataOffset = 44;
  let dataLength = Math.max(0, buf.length - 44);

  while (offset + 8 <= buf.length) {
    const chunkId = buf.subarray(offset, offset + 4).toString('ascii');
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkId === 'fmt ' && offset + 24 <= buf.length) {
      numChannels = buf.readUInt16LE(offset + 10);
      sampleRate = buf.readUInt32LE(offset + 12);
      bitsPerSample = buf.readUInt16LE(offset + 22);
    } else if (chunkId === 'data') {
      dataOffset = offset + 8;
      dataLength = Math.min(chunkSize, buf.length - dataOffset);
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  const bytesPerSec = Math.max(1, sampleRate * numChannels * (bitsPerSample / 8));
  const durationSec = Math.round((dataLength / bytesPerSec) * 10) / 10;

  return {
    sampleRate,
    numChannels,
    bitsPerSample,
    dataOffset,
    dataLength,
    durationSec,
  };
}

export function createWavBufferFromPcm(
  pcmData: Buffer,
  sampleRate = 24000,
  numChannels = 1,
  bitsPerSample = 16
): Buffer {
  const header = Buffer.alloc(44);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;

  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcmData.length, 40);

  return Buffer.concat([header, pcmData]);
}

/**
 * Stitches multiple unary WAV clips into a single valid WAV file with exact PCM silence pauses.
 */
export function stitchWavClips(
  clips: Array<{ wav: Buffer; pauseAfterMs: number }>
): { wav: Buffer; durationSec: number; sampleRate: number } {
  if (clips.length === 0) {
    throw new Error('At least one WAV clip is required for stitching.');
  }

  const firstMeta = parseWavHeader(clips[0].wav);
  const sampleRate = firstMeta?.sampleRate ?? 24000;
  const numChannels = firstMeta?.numChannels ?? 1;
  const bitsPerSample = firstMeta?.bitsPerSample ?? 16;
  const bytesPerSampleFrame = numChannels * (bitsPerSample / 8);

  const pcmSegments: Buffer[] = [];

  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    const meta = parseWavHeader(clip.wav);
    const pcm = meta
      ? clip.wav.subarray(meta.dataOffset, meta.dataOffset + meta.dataLength)
      : clip.wav.subarray(44);
    pcmSegments.push(pcm);

    if (i < clips.length - 1 && clip.pauseAfterMs > 0) {
      const clampedPauseMs = Math.min(5000, Math.max(0, Math.round(clip.pauseAfterMs)));
      const silenceFrames = Math.round((sampleRate * clampedPauseMs) / 1000);
      pcmSegments.push(Buffer.alloc(silenceFrames * bytesPerSampleFrame));
    }
  }

  const combinedPcm = Buffer.concat(pcmSegments);
  const wav = createWavBufferFromPcm(combinedPcm, sampleRate, numChannels, bitsPerSample);
  const bytesPerSec = Math.max(1, sampleRate * bytesPerSampleFrame);
  const durationSec = Math.round((combinedPcm.length / bytesPerSec) * 10) / 10;

  return { wav, durationSec, sampleRate };
}
