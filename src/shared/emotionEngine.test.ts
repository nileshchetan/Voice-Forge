import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExpressiveStyleDirective,
  computeBlendedEmotionProsody,
  computeTransitionEnvelope,
  getCoreEmotions,
  getEmotionDefinition,
  getEngineEmotionCapability,
  listAllEmotionAdapters,
  validateEmotionCompatibility,
  validateEmotionRequest,
} from './emotionEngine';
import { DEFAULT_EMOTION_CONFIG } from './catalog';

test('getCoreEmotions includes all 11 required studio emotions with vocal cues', () => {
  const core = getCoreEmotions();
  const labels = core.map((e) => e.label);
  const required = [
    'Happy',
    'Sad',
    'Angry',
    'Fear',
    'Horror',
    'Romantic',
    'Emotional',
    'Dramatic',
    'Calm',
    'Excited',
    'Professional Broadcasting',
  ];
  assert.equal(core.length, required.length);
  for (const label of required) {
    assert.ok(labels.includes(label), `Missing core emotion: ${label}`);
  }
  for (const emo of core) {
    assert.ok(emo.description && emo.description.length > 10);
    assert.ok(emo.vocalCues && emo.vocalCues.length > 10);
  }
  // Legacy alias support
  assert.equal(getEmotionDefinition('fearful')?.id, 'fear');
});

test('validateEmotionCompatibility rejects unsupported TTS models honestly', () => {
  const piperCheck = validateEmotionCompatibility('piper', { primaryEmotion: 'horror' });
  assert.equal(piperCheck.compatible, false);
  assert.equal(piperCheck.supportLevel, 'unsupported_natural_emotion');
  assert.match(piperCheck.reason || '', /cannot generate natural emotional/i);

  const rvcCheck = validateEmotionCompatibility('rvc', { primaryEmotion: 'romantic' });
  assert.equal(rvcCheck.compatible, false);
  assert.equal(rvcCheck.supportLevel, 'source_preserved_only');

  const cloudCheck = validateEmotionCompatibility('cloud_neural', { primaryEmotion: 'dramatic' });
  assert.equal(cloudCheck.compatible, true);
  assert.equal(cloudCheck.supportLevel, 'native_expressive');

  const xttsCheck = validateEmotionCompatibility('xtts', { primaryEmotion: 'emotional' });
  assert.equal(xttsCheck.compatible, true);

  const openVoiceCheck = validateEmotionCompatibility('openvoice', { primaryEmotion: 'happy' });
  assert.equal(openVoiceCheck.compatible, true);
});

test('listAllEmotionAdapters returns all 5 adapters with honest natural emotion flags', () => {
  const adapters = listAllEmotionAdapters();
  assert.equal(adapters.length, 5);
  const piper = getEngineEmotionCapability('piper');
  assert.equal(piper.supportsNaturalEmotion, false);
  assert.equal(piper.supportsEmotionBlending, false);
  assert.ok(piper.honestyWarning);
});

test('computeBlendedEmotionProsody accurately blends primary, secondary, and intensities', () => {
  const pureExcited = computeBlendedEmotionProsody({
    ...DEFAULT_EMOTION_CONFIG,
    primaryEmotion: 'excited',
    secondaryEmotion: 'sad',
    primaryIntensity: 100,
    secondaryIntensity: 100,
    emotionBlend: 0,
  });

  const blended = computeBlendedEmotionProsody({
    ...DEFAULT_EMOTION_CONFIG,
    primaryEmotion: 'excited',
    secondaryEmotion: 'sad',
    primaryIntensity: 80,
    secondaryIntensity: 90,
    emotionBlend: 80,
  });

  assert.ok(pureExcited.speakingRate > blended.speakingRate, 'blending sad slows excited rate');
  assert.ok(pureExcited.vocalEnergy > blended.vocalEnergy, 'blending sad softens excited energy');
  assert.ok(blended.pauseDensity > pureExcited.pauseDensity, 'blending sad increases pause density');
});

test('computeTransitionEnvelope shapes distinct smooth, linear, dramatic, and stepped envelopes', () => {
  const base = { primaryIntensity: 85, secondaryIntensity: 80, emotionBlend: 60 };
  const linear = computeTransitionEnvelope({ ...base, transitionCurve: 'linear' }, 9);
  const dramatic = computeTransitionEnvelope({ ...base, transitionCurve: 'dramatic' }, 9);
  const stepped = computeTransitionEnvelope({ ...base, transitionCurve: 'stepped' }, 9);

  assert.equal(linear.length, 9);
  assert.equal(linear[0].secondaryLevel, 0);
  assert.ok(linear[8].secondaryLevel > 0);
  // Dramatic swell rises slower early than linear
  assert.ok(dramatic[2].secondaryLevel < linear[2].secondaryLevel);
  // Stepped holds plateau between adjacent samples
  assert.equal(stepped[0].secondaryLevel, stepped[1].secondaryLevel);
});

test('buildExpressiveStyleDirective encodes primary, secondary blend, curve, and prosody controls', () => {
  const directive = buildExpressiveStyleDirective({
    primaryEmotion: 'horror',
    secondaryEmotion: 'fear',
    primaryIntensity: 90,
    secondaryIntensity: 75,
    emotionBlend: 65,
    transitionCurve: 'dramatic',
    consistency: 88,
    prosody: {
      pitchContour: -22,
      speakingRate: 0.8,
      vocalEnergy: 32,
      pauseDensity: 78,
      intonationVariance: 80,
      wordEmphasis: 84,
    },
  });

  assert.match(directive, /strongly horror delivery/i);
  assert.match(directive, /fear undertones/i);
  assert.match(directive, /dramatic emotional swell/i);
  assert.match(directive, /deepened low pitch contour/i);
  assert.match(directive, /dramatic pauses/i);
  assert.match(directive, /emphatic stress/i);
});

test('validateEmotionRequest rejects unknown emotions, out-of-range intensities, and bad curves', () => {
  const invalid = validateEmotionRequest({
    engine: 'cloud_neural',
    text: 'Test script line',
    emotion: {
      primaryEmotion: 'not_a_real_emotion',
      secondaryEmotion: 'also_fake',
      primaryIntensity: 150,
      emotionBlend: -10,
      transitionCurve: 'chaotic',
      prosody: {
        pitchContour: 99,
        speakingRate: 4.5,
      },
    },
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.length >= 6);

  const valid = validateEmotionRequest({
    engine: 'cloud_neural',
    text: 'Good evening, this is VoiceForge News.',
    emotion: {
      primaryEmotion: 'professional_broadcasting',
      secondaryEmotion: 'calm',
      primaryIntensity: 70,
      secondaryIntensity: 30,
      emotionBlend: 25,
      consistency: 85,
      transitionCurve: 'smooth',
      prosody: {
        pitchContour: 2,
        speakingRate: 1.02,
        vocalEnergy: 74,
        pauseDensity: 36,
        intonationVariance: 54,
        wordEmphasis: 70,
      },
    },
  });
  assert.equal(valid.valid, true);
});
