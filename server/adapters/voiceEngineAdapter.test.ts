import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePiperRuntime, normalizeRvcRuntime } from './voiceEngineAdapter';

test('normalizePiperRuntime supports both camelCase and snake_case telemetry keys', () => {
  const fromSnake = normalizePiperRuntime({
    available: true,
    backend: 'piper_python',
    ffmpeg_available: true,
    discovered_voices: 4,
    discovered_languages: ['en', 'hi'],
    models_dir: '/models/piper',
  });

  assert.deepEqual(fromSnake, {
    available: true,
    backend: 'piper_python',
    ffmpegAvailable: true,
    discoveredVoices: 4,
    discoveredLanguages: ['en', 'hi'],
    modelsDir: '/models/piper',
  });

  const fromCamel = normalizePiperRuntime({
    available: false,
    backend: 'none',
    ffmpegAvailable: false,
    discoveredVoices: 0,
    discoveredLanguages: [],
    modelsDir: '/opt/piper',
  });

  assert.deepEqual(fromCamel, {
    available: false,
    backend: 'none',
    ffmpegAvailable: false,
    discoveredVoices: 0,
    discoveredLanguages: [],
    modelsDir: '/opt/piper',
  });
});

test('normalizeRvcRuntime supports both camelCase and snake_case GPU telemetry keys', () => {
  const fromSnake = normalizeRvcRuntime({
    available: true,
    backend: 'rvc_python',
    discovered_models: 3,
    models_dir: '/models/rvc',
    gpu_available: true,
    gpu_name: 'NVIDIA RTX 4090',
    vram_used_gb: 2.4,
    vram_total_gb: 24,
    device: 'cuda:0',
    f0_methods: ['rmvpe', 'crepe'],
    ffmpeg_available: true,
  });

  assert.deepEqual(fromSnake, {
    available: true,
    backend: 'rvc_python',
    discoveredModels: 3,
    modelsDir: '/models/rvc',
    gpuAvailable: true,
    gpuName: 'NVIDIA RTX 4090',
    vramUsedGb: 2.4,
    vramTotalGb: 24,
    device: 'cuda:0',
    f0Methods: ['rmvpe', 'crepe'],
    ffmpegAvailable: true,
  });

  assert.equal(normalizeRvcRuntime(null), undefined);
  assert.equal(normalizePiperRuntime(undefined), undefined);
});
