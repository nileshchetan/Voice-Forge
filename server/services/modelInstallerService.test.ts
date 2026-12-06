import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VERIFIED_PIPER_SOURCES,
  runLocalModelAction,
  detectHostFfmpegVersion,
} from './modelInstallerService';

test('VERIFIED_PIPER_SOURCES only allows verified rhasspy/piper-voices Hugging Face URLs', () => {
  const keys = Object.keys(VERIFIED_PIPER_SOURCES);
  assert.equal(keys.length, 4);
  for (const src of Object.values(VERIFIED_PIPER_SOURCES)) {
    assert.ok(src.onnxUrl.startsWith('https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/'));
    assert.ok(src.configUrl.startsWith('https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/'));
    assert.ok(!src.fileStem.includes('..') && !src.fileStem.includes('/'));
  }
});

test('runLocalModelAction checks Piper compatibility accurately and rejects GPU-only models with setup guidance', () => {
  const piperCheck = runLocalModelAction('piper-hi-in-pratham-medium', 'check_compatibility');
  assert.equal(piperCheck.statusCode, 200);
  assert.equal(piperCheck.payload.compatible, true);

  const rvcInstall = runLocalModelAction('rvc-v2-rmvpe-core', 'install');
  assert.equal(rvcInstall.statusCode, 422);
  assert.equal(rvcInstall.payload.requiresLocalGpuHost, true);
  assert.ok(typeof rvcInstall.payload.setupCommand === 'string' && rvcInstall.payload.setupCommand.includes('uvicorn'));

  const unknown = runLocalModelAction('nonexistent-model', 'install');
  assert.equal(unknown.statusCode, 404);
});

test('FFmpeg DSP suite check detects real host FFmpeg availability', () => {
  const ver = detectHostFfmpegVersion();
  const res = runLocalModelAction('dsp-mastering-ffmpeg-pedalboard', 'install');
  if (ver) {
    assert.equal(res.statusCode, 200);
    assert.equal(res.payload.status, 'installed');
  } else {
    assert.equal(res.statusCode, 503);
  }
});
