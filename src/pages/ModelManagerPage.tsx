import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  HardDriveDownload,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext';
import type { ModelCategory } from '../shared/types';

const CATEGORIES: Array<'All' | ModelCategory> = [
  'All',
  'TTS',
  'Voice Conversion',
  'Voice Cloning',
  'Expressive Speech',
  'Audio Processing',
];

interface CardFeedback {
  ok: boolean;
  message: string;
  requiresLocalGpuHost?: boolean;
  setupCommand?: string;
  targetDir?: string;
}

export function ModelManagerPage() {
  const { models, health, refreshBackendState, runModelAction } = useStudio();
  const [category, setCategory] = useState<'All' | ModelCategory>('All');
  const [busyModelId, setBusyModelId] = useState<string | null>(null);
  const [cardFeedback, setCardFeedback] = useState<Record<string, CardFeedback>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const isPythonOnline = health?.pythonEngine === 'online';
  const isCloudOnline = health?.cloudEngine === 'online';
  const filtered = useMemo(
    () => (category === 'All' ? models : models.filter((m) => m.category === category)),
    [models, category]
  );

  const handleAction = async (
    id: string,
    action: 'install' | 'remove' | 'load' | 'unload' | 'check_compatibility'
  ) => {
    setBusyModelId(id);
    try {
      const result = await runModelAction(id, action);
      setCardFeedback((prev) => ({
        ...prev,
        [id]: result,
      }));
    } finally {
      setBusyModelId(null);
    }
  };

  const handleCopyCommand = async (id: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F8FAFC]">Model Manager</h1>
          <p className="text-sm text-[#9CA3AF] mt-1">
            Inspect active Cloud Neural models, download verified MIT Piper ONNX checkpoints directly to disk, and manage local GPU weights.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void refreshBackendState()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-[#15181E] border border-[#262B36] text-[#E6E9F0] hover:bg-[#1B1F27] whitespace-nowrap"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Model List
        </button>
      </div>

      {/* Honest Hybrid / Native Piper / GPU Banner */}
      {!isPythonOnline && (
        <div
          className={`studio-rack rounded-xl p-4 flex items-start gap-3 text-xs text-[#9CA3AF] ${
            isCloudOnline || health?.piperRuntime?.available ? 'border-emerald-500/30' : 'border-red-500/30'
          }`}
        >
          {isCloudOnline || health?.piperRuntime?.available ? (
            <Cloud className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          )}
          <div>
            <p className="text-[#F8FAFC] font-semibold">
              {health?.piperRuntime?.available
                ? 'VoiceForge Neural Cloud + Built-In Piper ONNX & FFmpeg Active'
                : isCloudOnline
                  ? 'Cloud Managed Models Active · Piper ONNX Checkpoints Ready for Direct Download'
                  : 'Local Python GPU Service Disconnected'}
            </p>
            <p className="mt-0.5 leading-relaxed">
              {health?.piperRuntime?.available
                ? 'Piper ONNX inference and FFmpeg DSP run natively on this server — install any Piper voice below and synthesize immediately in AI Voice Studio (zero manual uvicorn setup required). Heavy CUDA models (RVC v2, OpenVoice v2, XTTS v2) still require an external NVIDIA GPU host running python-voice-engine.'
                : 'VoiceForge Neural Cloud models run server-side with zero VRAM required. Heavy CUDA models (RVC v2, OpenVoice v2, XTTS v2) require an external Python FastAPI GPU server.'}
            </p>
          </div>
        </div>
      )}

      {/* Category Filter */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#15181E] border border-[#262B36] rounded-lg w-fit">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategory(cat)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              category === cat ? 'bg-[#222732] text-[#E59A3C]' : 'text-[#9CA3AF] hover:text-[#F8FAFC]'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Models List */}
      <div className="space-y-3.5">
        {filtered.map((model) => {
          const busy = busyModelId === model.id;
          const isDownloading = model.installStatus === 'downloading';
          const isCloudManaged = model.engine === 'cloud_neural';
          const feedback = cardFeedback[model.id];

          return (
            <article key={model.id} className="studio-rack rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1 max-w-2xl">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-[#F8FAFC]">{model.name}</h2>
                    <span className="text-xs text-[#9CA3AF]">· {model.category}</span>
                    <span className="text-xs font-mono tabular-nums text-[#9CA3AF]">
                      · {isCloudManaged ? 'Cloud Managed' : `${model.sizeMb} MB`}
                    </span>
                  </div>
                  <p className="text-xs text-[#9CA3AF]">
                    Languages: <span className="font-mono text-[#E6E9F0]">{model.supportedLanguages.join(', ').toUpperCase()}</span>
                  </p>
                  <p className="text-xs text-[#6B7280]">
                    Features: {model.supportedFeatures.join(' · ')}
                  </p>
                </div>

                {/* Status Column */}
                <div className="text-right text-xs font-mono space-y-1 shrink-0">
                  <p
                    className={
                      model.installStatus === 'installed'
                        ? 'text-emerald-400 font-medium'
                        : model.installStatus === 'downloading'
                          ? 'text-sky-400 font-medium'
                          : model.installStatus === 'error'
                            ? 'text-red-400 font-medium'
                            : 'text-amber-400 font-medium'
                    }
                  >
                    {isCloudManaged
                      ? model.installStatus === 'installed'
                        ? 'Status: Cloud Active'
                        : 'Status: Cloud Inactive'
                      : isDownloading
                        ? `Installing: ${model.downloadProgress}%`
                        : `Install: ${model.installStatus.replace(/_/g, ' ')}`}
                  </p>
                  <p className={model.loadStatus === 'loaded' ? 'text-emerald-400' : 'text-[#9CA3AF]'}>
                    {isCloudManaged ? 'Runtime: Server-side API' : `Memory: ${model.loadStatus}`}
                  </p>
                  <p className="text-[#6B7280]">
                    {isCloudManaged
                      ? '0 GB local VRAM required'
                      : `Min ${model.compatibility.minVramGb} GB VRAM · ${model.compatibility.minRamGb} GB RAM`}
                  </p>
                </div>
              </div>

              {/* Live Streaming Download Progress Bar */}
              {isDownloading && (
                <div className="studio-well rounded-lg px-3.5 py-3 space-y-2 border border-sky-500/30">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-sky-300">
                      <HardDriveDownload className="w-3.5 h-3.5 animate-pulse" />
                      {model.statusNote || 'Downloading verified model weights...'}
                    </span>
                    <span className="font-mono tabular-nums text-[#F8FAFC] shrink-0">
                      {model.downloadProgress}%
                      {typeof model.downloadedMb === 'number' && model.downloadedMb > 0
                        ? ` (${model.downloadedMb} / ${model.sizeMb} MB)`
                        : ''}
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-[#15181E] overflow-hidden">
                    <div
                      className="h-full bg-[#E59A3C] transition-all duration-300"
                      style={{ width: `${Math.max(4, Math.min(100, model.downloadProgress))}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Persistent Status Note (e.g., Disk Checkpoint Ready or Host FFmpeg Verified) */}
              {!isDownloading && model.statusNote && (
                <div
                  className={`rounded-lg px-3.5 py-2.5 text-xs border ${
                    model.installStatus === 'error'
                      ? 'bg-red-500/10 border-red-500/30 text-red-200'
                      : 'bg-emerald-500/5 border-emerald-500/20 text-[#D1D5DB]'
                  }`}
                >
                  {model.statusNote}
                </div>
              )}

              {/* Inline Action Feedback / GPU Setup Panel */}
              {feedback && !isDownloading && (
                <div
                  role="status"
                  className={`rounded-lg px-3.5 py-3 text-xs space-y-2 border ${
                    feedback.ok
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-100'
                      : 'bg-amber-500/10 border-amber-500/30 text-amber-100'
                  }`}
                >
                  <p className="leading-relaxed">{feedback.message}</p>
                  {feedback.setupCommand && (
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0B0D11] border border-[#262B36] rounded-md px-3 py-2">
                      <code className="text-[11px] font-mono text-[#E6E9F0] break-all flex items-center gap-1.5">
                        <Terminal className="w-3.5 h-3.5 text-[#E59A3C] shrink-0" />
                        {feedback.setupCommand}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyCommand(model.id, feedback.setupCommand!)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium bg-[#1B1F27] border border-[#343B4A] text-[#F8FAFC] hover:bg-[#222732] shrink-0"
                      >
                        {copiedId === model.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-400" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            Copy Command
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* License & Compatibility Metadata */}
              <div className="studio-well rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5">
                  <p className="text-[#E6E9F0]">
                    License: <span className="font-mono">{model.license.spdx}</span> ·{' '}
                    <span className={model.license.commercialUseAllowed ? 'text-emerald-400' : 'text-amber-400'}>
                      {model.license.commercialUseAllowed
                        ? 'Commercial use permitted (verify voice rights)'
                        : 'Verify commercial license before commercial deployment'}
                    </span>
                  </p>
                  <p className="text-[11px] text-[#6B7280]">{model.license.notes}</p>
                </div>

                <a
                  href={model.license.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-[#E59A3C] hover:text-[#F0AA50] whitespace-nowrap shrink-0"
                >
                  Trusted Source <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              {/* Controls Row */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-xs text-[#9CA3AF] font-mono">
                  Host Compatibility: {model.compatibility.compatibleWithHost.replace(/_/g, ' ')}
                </span>

                {isCloudManaged ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {model.installStatus === 'installed' ? 'Cloud Managed · Ready' : 'Cloud Managed · Offline'}
                  </span>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy || isDownloading}
                      onClick={() => void handleAction(model.id, 'check_compatibility')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#262B36] text-[#E6E9F0] hover:bg-[#222732] disabled:opacity-40"
                    >
                      <Cpu className="w-3.5 h-3.5" />
                      Check Compatibility
                    </button>

                    {model.installStatus !== 'installed' ? (
                      <button
                        type="button"
                        disabled={busy || isDownloading}
                        onClick={() => void handleAction(model.id, 'install')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50] disabled:opacity-60"
                      >
                        {busy || isDownloading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        {isDownloading ? `Installing ${model.downloadProgress}%...` : busy ? 'Starting...' : 'Install Model'}
                      </button>
                    ) : (
                      <>
                        {model.loadStatus !== 'loaded' ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleAction(model.id, 'load')}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-40"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Load
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleAction(model.id, 'unload')}
                            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#262B36] text-[#E6E9F0] hover:bg-[#222732]"
                          >
                            Unload
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleAction(model.id, 'remove')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-red-400 hover:bg-red-500/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
