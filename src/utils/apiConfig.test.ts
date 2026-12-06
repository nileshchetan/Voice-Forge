import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createStaticOfflineHealth,
  normalizeApiBaseUrl,
  resolveApiUrl,
} from './apiConfig';

test('normalizeApiBaseUrl handles empty, trailing slashes, and rejects unsafe schemes', () => {
  assert.equal(normalizeApiBaseUrl(''), '');
  assert.equal(normalizeApiBaseUrl('   '), '');
  assert.equal(normalizeApiBaseUrl('https://voiceforge.example.com/'), 'https://voiceforge.example.com');
  assert.equal(
    normalizeApiBaseUrl('https://voiceforge.example.com/studio///'),
    'https://voiceforge.example.com/studio'
  );
  assert.equal(normalizeApiBaseUrl('http://localhost:3000/'), 'http://localhost:3000');

  assert.throws(() => normalizeApiBaseUrl('javascript:alert(1)'), /Only http:\/\/ and https:\/\//);
  assert.throws(() => normalizeApiBaseUrl('ftp://example.com'), /Only http:\/\/ and https:\/\//);
  assert.throws(() => normalizeApiBaseUrl('not a url'), /valid http:\/\/ or https:\/\//);
});

test('resolveApiUrl prefixes relative API paths when base URL is configured and preserves absolute/blob URLs', () => {
  assert.equal(resolveApiUrl('/api/health', ''), '/api/health');
  assert.equal(
    resolveApiUrl('/api/health', 'https://api.voiceforge.app/'),
    'https://api.voiceforge.app/api/health'
  );
  assert.equal(
    resolveApiUrl('api/generated/clip.wav', 'https://api.voiceforge.app'),
    'https://api.voiceforge.app/api/generated/clip.wav'
  );
  assert.equal(
    resolveApiUrl('blob:https://user.github.io/1234', 'https://api.voiceforge.app'),
    'blob:https://user.github.io/1234'
  );
  assert.equal(
    resolveApiUrl('https://cdn.example.com/audio.wav', 'https://api.voiceforge.app'),
    'https://cdn.example.com/audio.wav'
  );
});

test('createStaticOfflineHealth returns an honest offline status object', () => {
  const health = createStaticOfflineHealth();
  assert.equal(health.nodeServer, 'offline');
  assert.equal(health.cloudEngine, 'offline');
  assert.equal(health.pythonEngine, 'offline');
  assert.equal(health.activeBackend, 'offline');
  assert.ok(health.error && health.error.includes('GitHub Pages'));
});
