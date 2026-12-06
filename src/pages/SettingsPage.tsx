import React, { useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Sliders,
  UserCheck,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext';
import { useAuth } from '../context/AuthContext';
import type { AudioChannels, AudioFormat, BitDepth } from '../shared/types';

export function SettingsPage() {
  const {
    apiBaseUrl,
    saveApiBaseUrl,
    health,
    timeoutMs,
    setTimeoutMs,
    testBackendConnection,
    exportConfig,
    updateExportConfig,
    resetExportConfig,
    demoMode,
    setDemoMode,
    voiceCloningConsent,
    setVoiceCloningConsent,
  } = useStudio();
  const { user, signInWithGoogle, signOutUser, authError } = useAuth();

  const [testing, setTesting] = useState(false);
  const [apiUrlInput, setApiUrlInput] = useState(apiBaseUrl);
  const [savingApiUrl, setSavingApiUrl] = useState(false);

  const handleTest = async () => {
    setTesting(true);
    try {
      await testBackendConnection(timeoutMs);
    } finally {
      setTesting(false);
    }
  };

  const handleSaveApiUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingApiUrl(true);
    try {
      await saveApiBaseUrl(apiUrlInput);
    } finally {
      setSavingApiUrl(false);
    }
  };

  const supportedFormats = health?.supportedExportFormats ?? ['wav'];
  const supportedSampleRates = health?.supportedSampleRates ?? [44100, 48000];
  const supportedBitDepths = health?.supportedBitDepths ?? [16, 24];
  const isCloudOnline = health?.cloudEngine === 'online';
  const isPythonOnline = health?.pythonEngine === 'online';

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#F8FAFC]">Workstation Settings &amp; Backend Integration</h1>
        <p className="text-sm text-[#9CA3AF] mt-1">
          Configure hybrid Cloud Neural + Python FastAPI GPU connectivity, broadcast export standards, privacy safeguards, and Firebase cloud sync.
        </p>
      </div>

      {/* Hybrid Speech Engine Connection Manager */}
      <section aria-label="AI Engine Connection" className="studio-rack rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Server className="w-4 h-4 text-[#E59A3C]" />
            <h2 className="text-sm font-semibold text-[#F8FAFC]">Hybrid AI Engine Connectivity</h2>
          </div>
          <span
            className={`text-xs font-mono font-medium ${
              isPythonOnline || isCloudOnline ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {isPythonOnline && isCloudOnline
              ? `Hybrid Online (GPU ${health?.latencyMs ?? 0} ms)`
              : isCloudOnline
                ? 'Cloud Neural Active · Local GPU Offline'
                : isPythonOnline
                  ? `Python GPU Connected (${health?.latencyMs ?? 0} ms)`
                  : 'AI Backend Offline'}
          </span>
        </div>

        {/* Two-Engine Status Breakdown */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="studio-well rounded-lg p-3.5 space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#F8FAFC] flex items-center gap-1.5">
                <Cloud className="w-3.5 h-3.5 text-[#E59A3C]" />
                VoiceForge Neural Cloud
              </span>
              <span className={`font-mono ${isCloudOnline ? 'text-emerald-400' : 'text-[#9CA3AF]'}`}>
                {isCloudOnline ? 'Online' : 'Offline'}
              </span>
            </div>
            <p className="text-[11px] text-[#9CA3AF] leading-relaxed">
              Server-side expressive multilingual TTS, speech-to-speech transformation, and dialogue rendering managed securely on the Node.js runtime.
            </p>
          </div>

          <div className="studio-well rounded-lg p-3.5 space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#F8FAFC] flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-[#38BDF8]" />
                Local Python FastAPI GPU Host
              </span>
              <span className={`font-mono ${isPythonOnline ? 'text-emerald-400' : 'text-amber-400'}`}>
                {isPythonOnline ? `Connected (${health?.latencyMs ?? 0} ms)` : 'Offline'}
              </span>
            </div>
            <p className="text-[11px] text-[#9CA3AF] leading-relaxed">
              Optional companion GPU worker (<code className="font-mono text-[#E6E9F0]">python-voice-engine/main.py</code>) for local Piper ONNX, RVC v2, OpenVoice v2, and XTTS checkpoints.
            </p>
            {isPythonOnline && health?.piperRuntime && (
              <p className="text-[11px] font-mono text-[#E6E9F0] pt-1">
                Piper: {health.piperRuntime.available ? `${health.piperRuntime.backend} (${health.piperRuntime.discoveredVoices} voices)` : 'Not installed'} · FFmpeg:{' '}
                {health.piperRuntime.ffmpegAvailable ? 'WAV/MP3/FLAC' : 'WAV only'}
              </p>
            )}
            {isPythonOnline && health?.rvcRuntime && (
              <p className="text-[11px] font-mono text-[#E6E9F0]">
                RVC v2: {health.rvcRuntime.available ? `${health.rvcRuntime.discoveredModels} .pth models` : 'Not installed'} · GPU:{' '}
                {health.rvcRuntime.gpuAvailable ? (health.rvcRuntime.gpuName || health.rvcRuntime.device.toUpperCase()) : 'CPU mode'}
              </p>
            )}
          </div>
        </div>

        <p className="text-xs text-[#9CA3AF] leading-relaxed">
          For security, <code className="font-mono text-[#E6E9F0]">VOICE_ENGINE_BASE_URL</code> and optional{' '}
          <code className="font-mono text-[#E6E9F0]">VOICE_ENGINE_API_KEY</code> are read exclusively on the Node.js server and never exposed to browser code.
        </p>

        <div className="studio-well rounded-lg p-3.5 text-xs font-mono text-[#9CA3AF] space-y-1 overflow-x-auto">
          <p className="text-[#E6E9F0]"># Companion Python FastAPI Setup (.env on Node server)</p>
          <p>VOICE_ENGINE_BASE_URL=&quot;http://127.0.0.1:8000&quot;</p>
          <p>VOICE_ENGINE_TIMEOUT_MS=&quot;{timeoutMs}&quot;</p>
          <p className="pt-1 text-[#6B7280]"># Start FastAPI GPU host: uvicorn main:app --host 0.0.0.0 --port 8000</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
          <div>
            <label htmlFor="settings-timeout" className="block text-xs text-[#9CA3AF] mb-1">
              Local Engine Request Timeout (ms)
            </label>
            <input
              id="settings-timeout"
              type="number"
              min={1000}
              max={60000}
              step={1000}
              value={timeoutMs}
              onChange={(e) => setTimeoutMs(Number(e.target.value))}
              className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs font-mono text-[#F8FAFC]"
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => void handleTest()}
              disabled={testing}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50] disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
              {testing ? 'Testing Connection...' : 'Test Connection'}
            </button>
          </div>
        </div>

        <form onSubmit={handleSaveApiUrl} className="studio-well rounded-lg p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="settings-api-url" className="text-xs font-medium text-[#F8FAFC]">
              Remote VoiceForge API Server URL <span className="text-[#9CA3AF] font-normal">(Optional — for GitHub Pages / static hosting)</span>
            </label>
            <span className="text-[11px] font-mono text-[#9CA3AF]">
              {apiBaseUrl ? 'Custom Server' : 'Same-Origin (/api)'}
            </span>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id="settings-api-url"
              type="url"
              value={apiUrlInput}
              onChange={(e) => setApiUrlInput(e.target.value)}
              placeholder="https://your-voiceforge-server.example.com (leave blank for same-origin)"
              className="flex-1 bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs font-mono text-[#F8FAFC] placeholder:text-[#6B7280]"
            />
            <button
              type="submit"
              disabled={savingApiUrl}
              className="px-3.5 py-2 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#343B4A] text-[#F8FAFC] hover:bg-[#222732] disabled:opacity-50 whitespace-nowrap"
            >
              {savingApiUrl ? 'Saving...' : 'Save Server URL'}
            </button>
          </div>
          <p className="text-[11px] text-[#9CA3AF] leading-relaxed">
            GitHub Pages serves static frontend assets only. Leave blank when running on Node.js, or enter your hosted VoiceForge Node.js server URL (with <code className="font-mono text-[#E6E9F0]">ALLOWED_ORIGINS</code> configured) to enable full TTS and DSP remotely.
          </p>
        </form>

        {health?.error && !isPythonOnline && (
          <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
            Backend Status ({new Date(health.lastCheckedAt).toLocaleTimeString()}): {health.error}
          </p>
        )}
      </section>

      {/* Professional Export & Mastering Defaults */}
      <section aria-label="Export and Mastering Settings" className="studio-rack rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-4 h-4 text-[#E59A3C]" />
            <h2 className="text-sm font-semibold text-[#F8FAFC]">Professional Export &amp; Mastering Defaults</h2>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono text-[#9CA3AF]">
              Active formats: {supportedFormats.join(', ').toUpperCase()}
            </span>
            <button
              type="button"
              onClick={resetExportConfig}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-[#1B1F27] border border-[#262B36] text-[#9CA3AF] hover:text-[#F8FAFC] whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              Reset Defaults
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div>
            <label htmlFor="exp-format" className="block text-xs text-[#9CA3AF] mb-1">Format</label>
            <select
              id="exp-format"
              value={supportedFormats.includes(exportConfig.format) ? exportConfig.format : supportedFormats[0]}
              onChange={(e) => updateExportConfig({ format: e.target.value as AudioFormat })}
              className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs font-mono text-[#F8FAFC]"
            >
              {supportedFormats.map((fmt) => (
                <option key={fmt} value={fmt}>{fmt.toUpperCase()}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="exp-bit" className="block text-xs text-[#9CA3AF] mb-1">Bit Depth</label>
            <select
              id="exp-bit"
              value={exportConfig.bitDepth}
              onChange={(e) => updateExportConfig({ bitDepth: Number(e.target.value) as BitDepth })}
              className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs font-mono text-[#F8FAFC]"
            >
              {supportedBitDepths.map((b) => (
                <option key={b} value={b}>{b}-bit PCM</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="exp-sr" className="block text-xs text-[#9CA3AF] mb-1">Sample Rate</label>
            <select
              id="exp-sr"
              value={exportConfig.sampleRate}
              onChange={(e) => updateExportConfig({ sampleRate: Number(e.target.value) as 44100 | 48000 })}
              className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs font-mono text-[#F8FAFC]"
            >
              {supportedSampleRates.map((sr) => (
                <option key={sr} value={sr}>{sr / 1000} kHz</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="exp-ch" className="block text-xs text-[#9CA3AF] mb-1">Channels</label>
            <select
              id="exp-ch"
              value={exportConfig.channels}
              onChange={(e) => updateExportConfig({ channels: e.target.value as AudioChannels })}
              className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC]"
            >
              <option value="mono">Mono</option>
              <option value="stereo">Stereo</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#262B36]">
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <label htmlFor="exp-lufs" className="text-[#9CA3AF]">Target Loudness (LUFS)</label>
              <span className="font-mono tabular-nums text-[#F8FAFC]">{exportConfig.targetLufs} LUFS</span>
            </div>
            <input
              id="exp-lufs"
              type="range"
              min={-24}
              max={-10}
              step={1}
              value={exportConfig.targetLufs}
              onChange={(e) => updateExportConfig({ targetLufs: Number(e.target.value) })}
              className="w-full"
            />
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <label htmlFor="exp-ceil" className="text-[#9CA3AF]">True-Peak Limiter Ceiling</label>
              <span className="font-mono tabular-nums text-[#F8FAFC]">{exportConfig.ceilingDb.toFixed(1)} dBTP</span>
            </div>
            <input
              id="exp-ceil"
              type="range"
              min={-3.0}
              max={-0.1}
              step={0.1}
              value={exportConfig.ceilingDb}
              onChange={(e) => updateExportConfig({ ceilingDb: Number(e.target.value) })}
              className="w-full"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
          <div>
            <label htmlFor="exp-meta-artist" className="block text-xs text-[#9CA3AF] mb-1">Metadata Artist / Studio</label>
            <input
              id="exp-meta-artist"
              type="text"
              value={exportConfig.metadataArtist}
              onChange={(e) => updateExportConfig({ metadataArtist: e.target.value })}
              className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC]"
            />
          </div>
          <div>
            <label htmlFor="exp-meta-notes" className="block text-xs text-[#9CA3AF] mb-1">Metadata Comment / License Tag</label>
            <input
              id="exp-meta-notes"
              type="text"
              value={exportConfig.metadataNotes}
              onChange={(e) => updateExportConfig({ metadataNotes: e.target.value })}
              placeholder="Optional export metadata"
              className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC]"
            />
          </div>
        </div>
      </section>

      {/* Firebase Auth & Cloud Sync + Privacy Controls */}
      <section aria-label="Account and Security Controls" className="studio-rack rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-4 h-4 text-[#E59A3C]" />
          <h2 className="text-sm font-semibold text-[#F8FAFC]">Account, Data Isolation &amp; Voice Ethics</h2>
        </div>

        <div className="studio-well flex flex-wrap items-center justify-between gap-4 rounded-lg p-4">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-[#F8FAFC] flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-[#E59A3C]" />
              {user ? `Signed in as ${user.displayName || user.email}` : 'Not Signed In (Local Session Only)'}
            </p>
            <p className="text-xs text-[#9CA3AF]">
              Sign in with Google to sync projects, presets, and audio history metadata privately in Firestore with per-user security isolation.
            </p>
            {authError && <p className="text-xs text-red-400 pt-1">{authError}</p>}
          </div>

          {user ? (
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="px-4 py-2 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#262B36] text-red-300 hover:bg-[#222732] whitespace-nowrap"
            >
              Sign Out
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50] whitespace-nowrap"
            >
              Sign In with Google
            </button>
          )}
        </div>

        <div className="space-y-3 pt-2">
          <label className="flex items-center justify-between gap-4 text-xs text-[#E6E9F0] cursor-pointer">
            <span>
              <strong className="block">Demo Mode (UI Exploration Fixtures)</strong>
              <span className="text-[#9CA3AF]">Displays clearly labeled placeholder voice slots when Python backend is offline. Never simulates local GPU audio generation.</span>
            </span>
            <input
              type="checkbox"
              checked={demoMode}
              onChange={(e) => setDemoMode(e.target.checked)}
              className="accent-[#E59A3C]"
            />
          </label>

          <label className="flex items-center justify-between gap-4 text-xs text-[#E6E9F0] cursor-pointer pt-2 border-t border-[#262B36]">
            <span>
              <strong className="block">Voice Cloning Consent Default Confirmation</strong>
              <span className="text-[#9CA3AF]">Confirm compliance with authorized voice usage policy before running voice transformation.</span>
            </span>
            <input
              type="checkbox"
              checked={voiceCloningConsent}
              onChange={(e) => setVoiceCloningConsent(e.target.checked)}
              className="accent-[#E59A3C]"
            />
          </label>
        </div>

        <div className="text-[11px] text-[#6B7280] flex items-center gap-1.5 pt-2 border-t border-[#262B36]">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          <span>Uploads are magic-byte validated (50 MB max), confined to temporary storage, and automatically purged after 30 minutes.</span>
        </div>
      </section>
    </div>
  );
}
