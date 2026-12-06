import type { AudioEffectState, VoiceTransformControls } from '../shared/types';

/**
 * Generates a real 16-bit PCM WAV calibration tone (harmonic vocal-range sweep + chords)
 * strictly for testing the WaveSurfer waveform renderer and real-time Web Audio DSP chain
 * when users do not have a local recording handy. Never presented as AI-generated speech.
 */
export function generateCalibrationWavBlob(durationSec = 4.0, sampleRate = 44100): Blob {
  const numSamples = Math.floor(durationSec * sampleRate);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    // Rhythmic syllable-like envelope across 4 seconds for realistic waveform amplitude inspection
    const phraseEnv = Math.sin(Math.PI * (t / durationSec));
    const syllableEnv = 0.45 + 0.55 * Math.pow(Math.max(0, Math.sin(2 * Math.PI * 2.2 * t)), 1.4);
    const f0 = 165 + 45 * Math.sin(2 * Math.PI * 0.45 * t);
    const sig =
      0.42 * Math.sin(2 * Math.PI * f0 * t) +
      0.22 * Math.sin(2 * Math.PI * f0 * 2 * t) +
      0.12 * Math.sin(2 * Math.PI * f0 * 3 * t) +
      0.06 * Math.sin(2 * Math.PI * f0 * 5 * t);
    const sample = Math.max(-1, Math.min(1, sig * phraseEnv * syllableEnv * 0.72));
    view.setInt16(44 + i * 2, Math.round(sample * 32767), true);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const k = Math.max(0, amount);
  const samples = 2048;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const deg = Math.PI / 180;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

/**
 * Renders an offline processed AudioBuffer using real Web Audio API DSP nodes
 * so users can audition A/B comparisons of EQ, compression, saturation, delay,
 * radio, telephone, and walkie-talkie chains directly on their uploaded audio.
 */
export async function renderWebAudioPreview(
  sourceUrl: string,
  voiceControls: VoiceTransformControls,
  effects: AudioEffectState[]
): Promise<{ blobUrl: string; durationSec: number; sampleRate: number }> {
  const response = await fetch(sourceUrl);
  if (!response.ok) {
    throw new Error(`Unable to fetch source audio (HTTP ${response.status}). Re-upload or regenerate the track.`);
  }
  const arrayBuffer = await response.arrayBuffer();

  const tempCtx = new AudioContext();
  const decoded = await tempCtx.decodeAudioData(arrayBuffer.slice(0));
  await tempCtx.close();

  const offlineCtx = new OfflineAudioContext(
    decoded.numberOfChannels,
    decoded.length,
    decoded.sampleRate
  );

  const source = offlineCtx.createBufferSource();
  source.buffer = decoded;

  let currentNode: AudioNode = source;

  const findFx = (id: AudioEffectState['id']) => effects.find((e) => e.id === id);

  // Bass / Warmth Low-Shelf
  const lowShelf = offlineCtx.createBiquadFilter();
  lowShelf.type = 'lowshelf';
  lowShelf.frequency.value = 180;
  const eqFx = findFx('equalizer');
  const eqGainScale = eqFx?.enabled ? eqFx.intensity / 50 : 0.4;
  lowShelf.gain.value = (voiceControls.bass + (voiceControls.warmth - 25) * 0.08 + voiceControls.voiceThickness * 0.04) * eqGainScale;
  currentNode.connect(lowShelf);
  currentNode = lowShelf;

  // Clarity / Presence Peaking Filter
  const presence = offlineCtx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 3100;
  presence.Q.value = 1.1;
  presence.gain.value = (voiceControls.voiceClarity - 50) * 0.08 + voiceControls.vocalBrightness * 0.04;
  currentNode.connect(presence);
  currentNode = presence;

  // Treble High-Shelf
  const highShelf = offlineCtx.createBiquadFilter();
  highShelf.type = 'highshelf';
  highShelf.frequency.value = 7800;
  highShelf.gain.value = voiceControls.treble * eqGainScale;
  currentNode.connect(highShelf);
  currentNode = highShelf;

  // De-Esser notch attenuation
  const deesser = findFx('deesser');
  if (deesser?.enabled) {
    const deessFilter = offlineCtx.createBiquadFilter();
    deessFilter.type = 'peaking';
    deessFilter.frequency.value = 6800;
    deessFilter.Q.value = 2.6;
    deessFilter.gain.value = -(deesser.intensity / 100) * 8;
    currentNode.connect(deessFilter);
    currentNode = deessFilter;
  }

  // Bandpass Lo-Fi effects (Telephone, Walkie-Talkie, Radio)
  const telephone = findFx('telephone');
  const walkie = findFx('walkie_talkie');
  const radio = findFx('radio');
  if (telephone?.enabled || walkie?.enabled || radio?.enabled) {
    const bp = offlineCtx.createBiquadFilter();
    bp.type = 'bandpass';
    if (telephone?.enabled) {
      bp.frequency.value = 1450;
      bp.Q.value = 1.8;
    } else if (walkie?.enabled) {
      bp.frequency.value = 1750;
      bp.Q.value = 2.4;
    } else {
      bp.frequency.value = 1900;
      bp.Q.value = 0.85;
    }
    currentNode.connect(bp);
    currentNode = bp;
  }

  // Saturation / Distortion
  const saturation = findFx('saturation');
  const distortion = findFx('distortion');
  if (saturation?.enabled || distortion?.enabled) {
    const shaper = offlineCtx.createWaveShaper();
    const drive =
      (saturation?.enabled ? saturation.intensity * 0.6 : 0) +
      (distortion?.enabled ? distortion.intensity * 1.8 : 0);
    shaper.curve = makeDistortionCurve(drive);
    shaper.oversample = '2x';
    currentNode.connect(shaper);
    currentNode = shaper;
  }

  // Compressor / Limiter
  const compFx = findFx('compression');
  const limFx = findFx('limiter');
  if (compFx?.enabled || limFx?.enabled) {
    const comp = offlineCtx.createDynamicsCompressor();
    comp.threshold.value = compFx?.enabled ? -14 - (compFx.intensity / 100) * 18 : -6;
    comp.ratio.value = limFx?.enabled ? 12 : 4 + ((compFx?.intensity ?? 40) / 100) * 6;
    comp.attack.value = 0.005;
    comp.release.value = 0.14;
    currentNode.connect(comp);
    currentNode = comp;
  }

  // Delay / Echo / Reverb simple wet-dry mix
  const delayFx = findFx('delay');
  const echoFx = findFx('echo');
  const reverbFx = findFx('reverb');
  if (delayFx?.enabled || echoFx?.enabled || reverbFx?.enabled) {
    const dryGain = offlineCtx.createGain();
    const wetGain = offlineCtx.createGain();
    const delayNode = offlineCtx.createDelay(1.0);
    delayNode.delayTime.value = echoFx?.enabled ? 0.24 : delayFx?.enabled ? 0.14 : 0.055;

    const feedback = offlineCtx.createGain();
    const wetIntensity = Math.max(
      delayFx?.enabled ? delayFx.intensity : 0,
      echoFx?.enabled ? echoFx.intensity : 0,
      reverbFx?.enabled ? reverbFx.intensity : 0
    );
    feedback.gain.value = Math.min(0.62, (wetIntensity / 100) * 0.52);
    wetGain.gain.value = (wetIntensity / 100) * 0.45;
    dryGain.gain.value = 1.0;

    const merger = offlineCtx.createGain();
    currentNode.connect(dryGain);
    dryGain.connect(merger);

    currentNode.connect(delayNode);
    delayNode.connect(feedback);
    feedback.connect(delayNode);
    delayNode.connect(wetGain);
    wetGain.connect(merger);

    currentNode = merger;
  }

  currentNode.connect(offlineCtx.destination);
  source.start(0);

  const rendered = await offlineCtx.startRendering();
  const wavBlob = audioBufferToWavBlob(rendered);
  const blobUrl = URL.createObjectURL(wavBlob);
  return {
    blobUrl,
    durationSec: rendered.duration,
    sampleRate: rendered.sampleRate,
  };
}

function audioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const length = buffer.length * numChannels * 2;
  const out = new ArrayBuffer(44 + length);
  const view = new DataView(out);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + length, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, length, true);

  const channelData: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channelData.push(buffer.getChannelData(c));
  }

  let offset = 44;
  for (let i = 0; i < buffer.length; i++) {
    for (let c = 0; c < numChannels; c++) {
      const s = Math.max(-1, Math.min(1, channelData[c][i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([out], { type: 'audio/wav' });
}
