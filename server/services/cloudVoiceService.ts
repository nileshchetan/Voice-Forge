import fs from 'node:fs';
import { GoogleGenAI } from '@google/genai';
import { CLOUD_NEURAL_VOICES } from '../../src/shared/catalog';
import { buildVoiceStyleDirective } from '../../src/shared/validation';
import { parseWavHeader, stitchWavClips } from '../../src/shared/wavUtils';
import type { EmotionConfig, GenderTransformMode, VoiceTransformControls } from '../../src/shared/types';
import { saveGeneratedAudioBuffer } from './storageService';

type PrebuiltVoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

const VOICE_ID_TO_PREBUILT: Record<string, PrebuiltVoiceName> = {
  'vf-cloud-kore': 'Kore',
  'vf-cloud-puck': 'Puck',
  'vf-cloud-charon': 'Charon',
  'vf-cloud-fenrir': 'Fenrir',
  'vf-cloud-zephyr': 'Zephyr',
  kore: 'Kore',
  puck: 'Puck',
  charon: 'Charon',
  fenrir: 'Fenrir',
  zephyr: 'Zephyr',
};

let sharedAiClient: GoogleGenAI | null = null;
let sharedTtsAiClient: GoogleGenAI | null = null;
let cachedApiKey = '';

function getApiKey(): string {
  return (process.env.GEMINI_API_KEY || '').trim();
}

export function isCloudVoiceAvailable(): boolean {
  return getApiKey().length > 0;
}

function getAiClients(): { ai: GoogleGenAI; ttsAi: GoogleGenAI } {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error(
      'Cloud Neural Speech Engine is unavailable because GEMINI_API_KEY is not configured in server secrets.'
    );
  }
  if (!sharedAiClient || !sharedTtsAiClient || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    sharedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    // speechMetadata and speechConfig require v1beta on @google/genai >= 3.0.0
    sharedTtsAiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return { ai: sharedAiClient, ttsAi: sharedTtsAiClient };
}

export function resolveCloudVoiceName(voiceId?: string, genderTransform?: GenderTransformMode): {
  prebuiltName: PrebuiltVoiceName;
  displayName: string;
} {
  if (genderTransform === 'male_to_female' || genderTransform === 'female_to_female_character') {
    return { prebuiltName: 'Kore', displayName: 'Kore (Studio Female)' };
  }
  if (genderTransform === 'female_to_male' || genderTransform === 'deep_voice') {
    return { prebuiltName: 'Charon', displayName: 'Charon (Deep Baritone)' };
  }
  if (genderTransform === 'character_voice' || genderTransform === 'elderly_voice') {
    return { prebuiltName: 'Fenrir', displayName: 'Fenrir (Dramatic Character)' };
  }

  const normalized = (voiceId || '').trim().toLowerCase();
  const matched = VOICE_ID_TO_PREBUILT[normalized];
  if (matched) {
    const info = CLOUD_NEURAL_VOICES.find((v) => v.id === `vf-cloud-${matched.toLowerCase()}`);
    return { prebuiltName: matched, displayName: info?.name ?? matched };
  }

  // Fallback mapping when a legacy/preset voice ID is passed
  if (normalized.includes('claire') || normalized.includes('lessac') || normalized.includes('ananya') || normalized.includes('female') || normalized.includes('siwis') || normalized.includes('minji')) {
    return { prebuiltName: 'Kore', displayName: 'Kore (Studio Female)' };
  }
  if (normalized.includes('marcus') || normalized.includes('titan') || normalized.includes('deep')) {
    return { prebuiltName: 'Charon', displayName: 'Charon (Deep Baritone)' };
  }
  if (normalized.includes('specter') || normalized.includes('arthur') || normalized.includes('villain')) {
    return { prebuiltName: 'Fenrir', displayName: 'Fenrir (Dramatic Character)' };
  }
  if (normalized.includes('ryan') || normalized.includes('dave') || normalized.includes('pratham') || normalized.includes('haruto')) {
    return { prebuiltName: 'Puck', displayName: 'Puck (Dynamic Male)' };
  }

  return { prebuiltName: 'Kore', displayName: 'Kore (Studio Female)' };
}

export interface CloudTtsParams {
  text: string;
  voiceId?: string;
  language?: string;
  speakingSpeed?: number;
  pitch?: number;
  genderTransform?: GenderTransformMode;
  emotion?: Partial<EmotionConfig>;
  voiceControls?: Partial<VoiceTransformControls>;
  useFlagshipVoiceDesign?: boolean;
}

export interface CloudAudioResult {
  id: string;
  outputUrl: string;
  durationSec: number;
  sampleRate: 24000;
  sizeBytes: number;
  voiceName: string;
  modelUsed: string;
  styleUsed: string;
}

async function generateSingleWavBuffer(params: {
  text: string;
  prebuiltName: PrebuiltVoiceName;
  style: string;
  useFlagship: boolean;
}): Promise<{ wavBuffer: Buffer; modelUsed: string }> {
  const { ttsAi } = getAiClients();
  const modelUsed = params.useFlagship ? 'gemini-3.8-flash-tts' : 'gemini-3.8-flash-lite-tts';

  const response = await ttsAi.models.generateContent({
    model: modelUsed,
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: params.text.trim(),
            speechMetadata: {
              style: params.style,
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: params.prebuiltName,
          },
        },
      },
    },
  });

  const parts = response.candidates?.[0]?.content?.parts ?? [];
  const audioPart = parts.find((p) => p.inlineData?.data);
  const base64Audio = audioPart?.inlineData?.data;

  if (!base64Audio) {
    throw new Error('Neural speech model returned no audio data. Please check your script text and try again.');
  }

  const wavBuffer = Buffer.from(base64Audio, 'base64');
  if (wavBuffer.length <= 44) {
    throw new Error('Neural speech model returned an empty audio stream.');
  }
  return { wavBuffer, modelUsed };
}

export async function synthesizeCloudSpeech(params: CloudTtsParams): Promise<CloudAudioResult> {
  const { prebuiltName, displayName } = resolveCloudVoiceName(params.voiceId, params.genderTransform);
  const styleUsed = buildVoiceStyleDirective({
    language: params.language,
    primaryEmotion: params.emotion?.primaryEmotion,
    secondaryEmotion: params.emotion?.secondaryEmotion,
    primaryIntensity: params.emotion?.primaryIntensity,
    secondaryIntensity: params.emotion?.secondaryIntensity,
    emotionBlend: params.emotion?.emotionBlend,
    transitionCurve: params.emotion?.transitionCurve,
    consistency: params.emotion?.consistency,
    prosody: params.emotion?.prosody,
    speakingSpeed: params.speakingSpeed ?? params.voiceControls?.speed,
    pitchShift: params.pitch ?? params.voiceControls?.pitchShift,
    genderTransform: params.genderTransform ?? params.voiceControls?.mode,
    warmth: params.voiceControls?.warmth,
    breathiness: params.voiceControls?.breathiness,
    vocalRoughness: params.voiceControls?.vocalRoughness,
  });

  // Use flagship Voice Design model when stylized gender/character transformation is requested
  const needsVoiceDesign =
    Boolean(params.useFlagshipVoiceDesign) ||
    (params.genderTransform !== undefined &&
      params.genderTransform !== 'none' &&
      params.genderTransform !== 'natural_voice' &&
      params.genderTransform !== 'adult_voice');

  const { wavBuffer, modelUsed } = await generateSingleWavBuffer({
    text: params.text,
    prebuiltName,
    style: styleUsed,
    useFlagship: needsVoiceDesign,
  });

  const header = parseWavHeader(wavBuffer);
  const saved = saveGeneratedAudioBuffer(wavBuffer, 'tts');

  return {
    id: saved.id,
    outputUrl: saved.url,
    durationSec: header?.durationSec ?? 0,
    sampleRate: 24000,
    sizeBytes: wavBuffer.length,
    voiceName: displayName,
    modelUsed,
    styleUsed,
  };
}

function extToMimeType(ext: string): string {
  const lower = ext.toLowerCase();
  if (lower === '.mp3') return 'audio/mp3';
  if (lower === '.flac') return 'audio/flac';
  if (lower === '.m4a') return 'audio/mp4';
  return 'audio/wav';
}

export async function convertVoiceCloud(params: {
  sourceFilePath: string;
  sourceExt: string;
  targetVoiceId?: string;
  genderTransform?: GenderTransformMode;
  pitch?: number;
  voiceControls?: Partial<VoiceTransformControls>;
  emotion?: Partial<EmotionConfig>;
}): Promise<CloudAudioResult & { transcript: string }> {
  const { ai } = getAiClients();
  const audioBytes = fs.readFileSync(params.sourceFilePath);
  const base64Source = audioBytes.toString('base64');

  const transcribeResp = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: extToMimeType(params.sourceExt),
            data: base64Source,
          },
        },
        {
          text: 'Transcribe the exact spoken words in this audio recording faithfully without commentary. If there is no speech (only music or tone), reply strictly with: [NO_SPEECH_DETECTED]',
        },
      ],
    },
  });

  const transcript = (transcribeResp.text ?? '').trim();
  if (!transcript || transcript.includes('[NO_SPEECH_DETECTED]')) {
    throw new Error(
      'No spoken words were detected in the uploaded audio file. Upload a clear voice recording (not a test tone) for Cloud Neural Voice Re-Synthesis, or use Audio Editor DSP preview.'
    );
  }

  const synth = await synthesizeCloudSpeech({
    text: transcript,
    voiceId: params.targetVoiceId,
    genderTransform: params.genderTransform,
    pitch: params.pitch,
    voiceControls: params.voiceControls,
    emotion: params.emotion,
    useFlagshipVoiceDesign: true,
  });

  return {
    ...synth,
    transcript,
  };
}

export interface DialogueRenderCue {
  speakerName: string;
  voiceId: string;
  genderTransform?: GenderTransformMode;
  text: string;
  emotion?: string;
  emotionIntensity?: number;
  speakingSpeed?: number;
  pitch?: number;
  pauseAfterMs: number;
}

export async function renderDialogueCloud(cues: DialogueRenderCue[]): Promise<CloudAudioResult> {
  const validCues = cues.filter((c) => c.text.trim().length > 0).slice(0, 12);
  if (validCues.length === 0) {
    throw new Error('Add at least one non-empty dialogue line before rendering.');
  }

  const clips: Array<{ wav: Buffer; pauseAfterMs: number }> = [];
  for (const cue of validCues) {
    const { prebuiltName } = resolveCloudVoiceName(cue.voiceId, cue.genderTransform);
    const style = buildVoiceStyleDirective({
      primaryEmotion: cue.emotion,
      primaryIntensity: cue.emotionIntensity,
      speakingSpeed: cue.speakingSpeed,
      pitchShift: cue.pitch,
      genderTransform: cue.genderTransform,
    });
    const { wavBuffer } = await generateSingleWavBuffer({
      text: cue.text,
      prebuiltName,
      style,
      useFlagship: true,
    });
    clips.push({ wav: wavBuffer, pauseAfterMs: cue.pauseAfterMs });
  }

  const stitched = stitchWavClips(clips);
  const saved = saveGeneratedAudioBuffer(stitched.wav, 'dlg');

  return {
    id: saved.id,
    outputUrl: saved.url,
    durationSec: stitched.durationSec,
    sampleRate: 24000,
    sizeBytes: stitched.wav.length,
    voiceName: `${validCues.length} Dialogue Cues`,
    modelUsed: 'gemini-3.8-flash-tts',
    styleUsed: 'Multi-character stitched WAV master',
  };
}
