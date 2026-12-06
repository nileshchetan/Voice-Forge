import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blendEmotionProsody,
  buildVoiceStyleDirective,
  countWordsAndChars,
  filterCompatibleVoices,
  formatTimecode,
  isGenderModeCompatibleWithEngine,
  isValidLanguageCode,
  rewriteEngineAudioUrl,
  sanitizePresetPayload,
  validateAudioUploadMeta,
  validateTtsRequest,
  validateVoiceConvertRequest,
} from './validation';
import {
  BUILT_IN_PRESETS,
  CLOUD_NEURAL_VOICES,
  DEFAULT_EMOTION_CONFIG,
  DEMO_VOICE_CATALOG,
  EMOTION_CATALOG,
} from './catalog';
import { createWavBufferFromPcm, parseWavHeader, stitchWavClips } from './wavUtils';

test('countWordsAndChars computes accurate character, word, and duration metrics', () => {
  assert.deepEqual(countWordsAndChars(''), { characters: 0, words: 0, estimatedDurationSec: 0 });
  const res = countWordsAndChars('Hello world from VoiceForge Studio');
  assert.equal(res.words, 5);
  assert.equal(res.characters, 34);
  assert.ok(res.estimatedDurationSec > 0);
});

test('validateTtsRequest rejects empty text and incompatible engine-language combinations', () => {
  const emptyRes = validateTtsRequest({ text: '   ', engine: 'piper', language: 'en', voiceId: 'v1' });
  assert.equal(emptyRes.valid, false);

  // OpenVoice does not list Hindi in its supportedLanguages
  const langRes = validateTtsRequest({ text: 'Namaste', engine: 'openvoice', language: 'hi', voiceId: 'v1' });
  assert.equal(langRes.valid, false);
  assert.match(langRes.errors[0], /does not support language/);

  const validRes = validateTtsRequest({
    text: 'Testing studio pipeline.',
    engine: 'piper',
    language: 'hi',
    voiceId: 'piper-hi-in-pratham-medium',
    speakingSpeed: 1.0,
    pitch: 0,
  });
  assert.equal(validRes.valid, true);

  const cloudRes = validateTtsRequest({
    text: 'Expressive studio narration test.',
    engine: 'cloud_neural',
    language: 'ja',
    voiceId: 'vf-cloud-kore',
    speakingSpeed: 1.05,
    pitch: -1,
  });
  assert.equal(cloudRes.valid, true);
});

test('isGenderModeCompatibleWithEngine enforces conversion model requirement for gender conversion', () => {
  const piperCheck = isGenderModeCompatibleWithEngine('male_to_female', 'piper');
  assert.equal(piperCheck.compatible, false);
  assert.match(piperCheck.reason ?? '', /RVC v2 or OpenVoice v2/);

  const rvcCheck = isGenderModeCompatibleWithEngine('male_to_female', 'rvc');
  assert.equal(rvcCheck.compatible, true);

  const cloudCheck = isGenderModeCompatibleWithEngine('male_to_female', 'cloud_neural');
  assert.equal(cloudCheck.compatible, true);
});

test('filterCompatibleVoices returns only voices matching selected engine and language including multilingual', () => {
  const piperEn = filterCompatibleVoices(DEMO_VOICE_CATALOG, 'piper', 'en');
  assert.ok(piperEn.length > 0);
  assert.ok(piperEn.every((v) => v.engine === 'piper' && v.language === 'en'));

  const cloudHindi = filterCompatibleVoices(CLOUD_NEURAL_VOICES, 'cloud_neural', 'hi');
  assert.equal(cloudHindi.length, CLOUD_NEURAL_VOICES.length);
});

test('buildVoiceStyleDirective translates emotion, blend, speed, and vocal traits into studio guidance', () => {
  const directive = buildVoiceStyleDirective({
    primaryEmotion: 'horror',
    secondaryEmotion: 'whispering',
    primaryIntensity: 85,
    emotionBlend: 40,
    speakingSpeed: 0.8,
    pitchShift: -3,
    genderTransform: 'deep_voice',
    breathiness: 60,
  });
  assert.match(directive, /strongly horror delivery/);
  assert.match(directive, /blended with whispering undertones/);
  assert.match(directive, /deep, rich baritone/);
  assert.match(directive, /slow, deliberate pacing/);
  assert.match(directive, /soft, breathy/);
});

test('wavUtils creates, parses, and stitches 24kHz PCM WAV buffers with exact silence padding', () => {
  const oneSecPcm = Buffer.alloc(24000 * 2); // 1 second @ 24kHz 16-bit mono
  const clipA = createWavBufferFromPcm(oneSecPcm, 24000, 1, 16);
  const clipB = createWavBufferFromPcm(oneSecPcm, 24000, 1, 16);
  const header = parseWavHeader(clipA);
  assert.ok(header);
  assert.equal(header.sampleRate, 24000);
  assert.equal(header.durationSec, 1);

  const stitched = stitchWavClips([
    { wav: clipA, pauseAfterMs: 500 },
    { wav: clipB, pauseAfterMs: 0 },
  ]);
  assert.equal(stitched.sampleRate, 24000);
  assert.equal(stitched.durationSec, 2.5);
  const stitchedHeader = parseWavHeader(stitched.wav);
  assert.equal(stitchedHeader?.durationSec, 2.5);
});

test('validateAudioUploadMeta allows WAV/MP3/FLAC/M4A under 50MB and blocks others', () => {
  assert.equal(validateAudioUploadMeta('take1.wav', 'audio/wav', 1024 * 500).valid, true);
  assert.equal(validateAudioUploadMeta('take1.flac', 'audio/flac', 1024 * 500).valid, true);
  assert.equal(validateAudioUploadMeta('exploit.exe', 'application/octet-stream', 1024).valid, false);
  assert.equal(validateAudioUploadMeta('huge.wav', 'audio/wav', 60 * 1024 * 1024).valid, false);
});

test('validateVoiceConvertRequest mandates explicit consent confirmation', () => {
  const withoutConsent = validateVoiceConvertRequest({
    sourceUploadId: 'upload_123',
    targetVoiceId: 'rvc-target-velvet-female',
    consentConfirmed: false,
    outputFormat: 'wav',
  });
  assert.equal(withoutConsent.valid, false);
  assert.match(withoutConsent.errors[0], /consent/i);

  const withConsent = validateVoiceConvertRequest({
    sourceUploadId: 'upload_123',
    targetVoiceId: 'rvc-target-velvet-female',
    consentConfirmed: true,
    outputFormat: 'flac',
  });
  assert.equal(withConsent.valid, true);
});

test('blendEmotionProsody calculates bounded blended prosody metrics', () => {
  const blended = blendEmotionProsody({
    ...DEFAULT_EMOTION_CONFIG,
    primaryEmotion: 'horror',
    secondaryEmotion: 'whispering',
    primaryIntensity: 90,
    secondaryIntensity: 60,
    emotionBlend: 50,
  });
  assert.ok(blended.speakingRate >= 0.5 && blended.speakingRate <= 2.0);
  assert.ok(blended.vocalEnergy < 55);
  assert.ok(blended.pauseDensity > 50);
});

test('catalog ships all 20 required professional presets and 40 emotions', () => {
  assert.equal(BUILT_IN_PRESETS.length, 20);
  assert.ok(EMOTION_CATALOG.length >= 40);
});

test('sanitizePresetPayload clamps numeric bounds and rejects empty name', () => {
  assert.equal(sanitizePresetPayload({ name: '' }).valid, false);
  const res = sanitizePresetPayload({
    name: 'Custom Noir',
    engine: 'xtts',
    pitch: 99,
    speakingSpeed: 5,
    tags: Array.from({ length: 15 }, (_, i) => `tag${i}`),
  });
  assert.equal(res.valid, true);
  assert.equal(res.preset?.pitch, 12);
  assert.equal(res.preset?.speakingSpeed, 2.0);
  assert.equal(res.preset?.tags.length, 10);
});

test('formatTimecode formats seconds accurately', () => {
  assert.equal(formatTimecode(0), '00:00.0');
  assert.equal(formatTimecode(65.4), '01:05.4');
  assert.equal(formatTimecode(-5), '00:00.0');
});

test('validateTtsRequest accepts dynamically discovered Piper ISO language codes and rejects malformed ones', () => {
  assert.equal(isValidLanguageCode('nl'), true);
  assert.equal(isValidLanguageCode('uk'), true);
  assert.equal(isValidLanguageCode('en-US'), true);
  assert.equal(isValidLanguageCode('../etc'), false);

  const dutchPiper = validateTtsRequest({
    text: 'Hallo wereld vanuit Piper.',
    engine: 'piper',
    language: 'nl',
    voiceId: 'piper-nl_nl-mls-medium',
  });
  assert.equal(dutchPiper.valid, true);

  const badLangPiper = validateTtsRequest({
    text: 'Test',
    engine: 'piper',
    language: 'invalid_lang_123',
    voiceId: 'piper-en_us-lessac-medium',
  });
  assert.equal(badLangPiper.valid, false);
});

test('rewriteEngineAudioUrl maps safe Python /audio/<id> URLs to Node proxy and rejects traversal', () => {
  assert.equal(rewriteEngineAudioUrl('/audio/piper_1a2b3c4d'), '/api/engine/audio/piper_1a2b3c4d');
  assert.equal(rewriteEngineAudioUrl('/audio/rvc_9f8e7d6c'), '/api/engine/audio/rvc_9f8e7d6c');
  assert.equal(rewriteEngineAudioUrl('/api/generated/gen_123'), '/api/generated/gen_123');
  assert.equal(rewriteEngineAudioUrl('/audio/../etc/passwd'), '/audio/../etc/passwd');
  assert.equal(rewriteEngineAudioUrl(undefined), undefined);
});

test('validateVoiceConvertRequest validates RVC pitch, F0 method, indexRate, and protect bounds', () => {
  const validRvc = validateVoiceConvertRequest({
    sourceUploadId: 'upl_aabbcc112233',
    targetVoiceId: 'rvc-velvet-female',
    consentConfirmed: true,
    outputFormat: 'mp3',
    pitch: 6,
    f0Method: 'rmvpe',
    indexRate: 0.75,
    filterRadius: 3,
    rmsMixRate: 0.25,
    protect: 0.33,
  });
  assert.equal(validRvc.valid, true);

  const badF0 = validateVoiceConvertRequest({
    sourceUploadId: 'upl_aabbcc112233',
    targetVoiceId: 'rvc-velvet-female',
    consentConfirmed: true,
    f0Method: 'rmvpe; rm -rf /',
  });
  assert.equal(badF0.valid, false);

  const badPitchAndProtect = validateVoiceConvertRequest({
    sourceUploadId: 'upl_aabbcc112233',
    targetVoiceId: 'rvc-velvet-female',
    consentConfirmed: true,
    pitch: 24,
    protect: 0.9,
  });
  assert.equal(badPitchAndProtect.valid, false);
  assert.equal(badPitchAndProtect.errors.length, 2);
});


