import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  AudioLines,
  Bookmark,
  CheckCircle2,
  Cpu,
  FolderOpen,
  HardDrive,
  Mic,
  RefreshCw,
  Server,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext';

export function DashboardPage() {
  const {
    health,
    hardware,
    models,
    presets,
    recentPresetIds,
    projects,
    activeProject,
    selectProject,
    audioHistory,
    jobs,
    setActiveNav,
    applyPreset,
    testBackendConnection,
    demoMode,
    setDemoMode,
  } = useStudio();

  const isPythonOnline = health?.pythonEngine === 'online';
  const isCloudOnline = health?.cloudEngine === 'online';
  const isAnyOnline = isPythonOnline || isCloudOnline;

  const installedModels = models.filter((m) => m.installStatus === 'installed');
  const loadedModels = models.filter((m) => m.loadStatus === 'loaded');
  const generatedCount = audioHistory.filter(
    (h) => (h.kind === 'tts' || h.kind === 'dialogue') && !h.isDemoFixture
  ).length;
  const convertedCount = audioHistory.filter((h) => h.kind === 'conversion' && !h.isDemoFixture).length;
  const recentPresets = recentPresetIds
    .map((id) => presets.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));

  const statusHeadline =
    isPythonOnline && isCloudOnline
      ? 'Hybrid AI Engine Online (Cloud Neural + Local GPU)'
      : isCloudOnline
        ? 'VoiceForge Neural Cloud Online · Local Python GPU Offline'
        : isPythonOnline
          ? 'Local Python GPU Voice Engine Connected'
          : 'AI Backend Offline';

  const statusBody =
    isPythonOnline && isCloudOnline
      ? `Built-in VoiceForge Neural Cloud is active alongside Python FastAPI GPU server (${health?.engineVersion ?? 'Active'}) · Latency ${health?.latencyMs ?? 0} ms.`
      : isCloudOnline
        ? 'Built-in VoiceForge Neural Cloud is active for instant multilingual TTS, expressive emotion auditioning, speech-to-speech re-synthesis, and multi-speaker dialogue rendering. Optional local Python FastAPI GPU models (Piper, RVC v2, OpenVoice, XTTS) remain offline until connected.'
        : isPythonOnline
          ? `Connected to Python FastAPI server (${health?.engineVersion ?? 'Active'}) · Latency ${health?.latencyMs ?? 0} ms.`
          : 'No active speech synthesis backend detected. Configure the companion Python FastAPI service on VOICE_ENGINE_BASE_URL for neural TTS and RVC conversion. Browser audio upload, WaveSurfer inspection, and Web Audio DSP preview remain fully available.';

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F8FAFC]">Production Dashboard</h1>
          <p className="text-sm text-[#9CA3AF] mt-1">
            Workstation telemetry, active project status, and hybrid AI voice engine connectivity.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void testBackendConnection()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-[#15181E] border border-[#262B36] text-[#E6E9F0] hover:bg-[#1B1F27] transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Check AI Backend
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('voice-studio')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50] transition-colors whitespace-nowrap"
          >
            <Mic className="w-3.5 h-3.5" />
            Open AI Voice Studio
          </button>
        </div>
      </div>

      {/* Honest AI Backend Status Strip */}
      <section
        aria-label="AI Engine Connection Status"
        className={`studio-rack rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 ${
          isAnyOnline ? 'border-emerald-500/30' : 'border-red-500/30'
        }`}
      >
        <div className="flex items-start gap-3 min-w-0">
          {isAnyOnline ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
          )}
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[#F8FAFC]">{statusHeadline}</h2>
            <p className="text-xs text-[#9CA3AF] mt-0.5 leading-relaxed">{statusBody}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isPythonOnline && !demoMode && (
            <button
              type="button"
              onClick={() => setDemoMode(true)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#343B4A] text-amber-300 hover:bg-[#222732] transition-colors whitespace-nowrap"
            >
              Enable Demo Mode
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveNav('settings')}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#262B36] text-[#E6E9F0] hover:bg-[#222732] transition-colors whitespace-nowrap"
          >
            Configure Connection
          </button>
        </div>
      </section>

      {/* Primary KPI Strip (Real Numbers Only) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard
          label="Total Generated Audio"
          value={String(generatedCount)}
          detail={
            isAnyOnline
              ? generatedCount > 0
                ? 'Session TTS & dialogue renders'
                : 'Engine ready — generate first take'
              : 'AI Backend Offline'
          }
        />
        <MetricCard
          label="Total Converted Audio"
          value={String(convertedCount)}
          detail={
            isAnyOnline
              ? convertedCount > 0
                ? 'Voice transformations completed'
                : 'Ready for audio-to-audio conversion'
              : 'AI Backend Offline'
          }
        />
        <MetricCard
          label="Available Voice Models"
          value={String(installedModels.length)}
          detail={
            installedModels.length > 0
              ? `${loadedModels.length} active · ${models.length - installedModels.length} local offline`
              : 'AI Backend Offline · 0 installed locally'
          }
        />
        <MetricCard
          label="Processing Queue"
          value={String(jobs.filter((j) => j.status === 'processing' || j.status === 'queued').length)}
          detail={`${jobs.length} recent job records`}
        />
      </div>

      {/* Hardware Telemetry Grid (Real Host CPU/RAM + Honest GPU/VRAM) */}
      <section aria-label="Hardware Telemetry" className="studio-rack rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#F8FAFC]">System &amp; Accelerator Telemetry</h2>
            <p className="text-xs text-[#9CA3AF]">
              Source:{' '}
              {hardware?.hostSource === 'python_gpu_server'
                ? 'Python GPU Host'
                : health?.nodeServer === 'offline'
                  ? 'Static Frontend Host (No Node.js API Server Connected)'
                  : 'Node.js Application Server (Real OS Metrics)'}
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-[#9CA3AF]">
            {hardware
              ? `${hardware.cpuCores} logical cores`
              : health?.nodeServer === 'offline'
                ? 'Server Offline'
                : 'Sampling...'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <TelemetryBar
            icon={Cpu}
            label="CPU Usage"
            valueText={hardware ? `${hardware.cpuUsagePercent}%` : health?.nodeServer === 'offline' ? 'Offline' : '—'}
            subtext={
              hardware?.cpuModel
                ? hardware.cpuModel.slice(0, 32)
                : health?.nodeServer === 'offline'
                  ? 'Connect Node.js API server'
                  : 'Reading host CPU'
            }
            percent={hardware?.cpuUsagePercent ?? 0}
            unavailable={!hardware}
          />
          <TelemetryBar
            icon={HardDrive}
            label="RAM Usage"
            valueText={
              hardware
                ? `${hardware.ramUsedGb} / ${hardware.ramTotalGb} GB`
                : health?.nodeServer === 'offline'
                  ? 'Offline'
                  : '—'
            }
            subtext={
              hardware
                ? `${hardware.ramUsagePercent}% allocated`
                : health?.nodeServer === 'offline'
                  ? 'Connect Node.js API server'
                  : 'Reading host RAM'
            }
            percent={hardware?.ramUsagePercent ?? 0}
            unavailable={!hardware}
          />
          <TelemetryBar
            icon={Server}
            label="Local GPU Usage"
            valueText={
              hardware?.gpuAvailable && hardware.gpuUsagePercent !== null
                ? `${hardware.gpuUsagePercent}%`
                : 'Unavailable'
            }
            subtext={hardware?.gpuAvailable ? hardware.gpuName || 'CUDA Accelerator' : 'Local Python GPU Host Offline'}
            percent={hardware?.gpuUsagePercent ?? 0}
            unavailable={!hardware?.gpuAvailable}
          />
          <TelemetryBar
            icon={Server}
            label="Local VRAM Usage"
            valueText={
              hardware?.gpuAvailable && hardware.vramTotalGb !== null
                ? `${hardware.vramUsedGb ?? 0} / ${hardware.vramTotalGb} GB`
                : 'Unavailable'
            }
            subtext={hardware?.gpuAvailable ? 'Active model memory' : 'Requires Python GPU host'}
            percent={
              hardware?.gpuAvailable && hardware.vramTotalGb
                ? Math.round(((hardware.vramUsedGb ?? 0) / hardware.vramTotalGb) * 100)
                : 0
            }
            unavailable={!hardware?.gpuAvailable}
          />
        </div>
      </section>

      {/* Two-Column Production Overview */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Recent Projects & Recently Used Presets */}
        <div className="space-y-6">
          <section className="studio-rack rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-[#E59A3C]" />
                Recent Projects
              </h2>
              <button
                type="button"
                onClick={() => setActiveNav('voice-studio')}
                className="text-xs text-[#E59A3C] hover:text-[#F0AA50] inline-flex items-center gap-1"
              >
                Studio <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="divide-y divide-[#262B36]">
              {projects.slice(0, 4).map((proj) => (
                <div key={proj.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#F8FAFC] truncate">{proj.name}</p>
                    <p className="text-xs text-[#9CA3AF] truncate mt-0.5">
                      {proj.engine.replace(/_/g, ' ').toUpperCase()} · {proj.language.toUpperCase()} · {proj.description || 'Active workspace'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      selectProject(proj.id);
                      setActiveNav('voice-studio');
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      proj.id === activeProject.id
                        ? 'bg-[#E59A3C]/15 text-[#E59A3C] border border-[#E59A3C]/40'
                        : 'bg-[#1B1F27] text-[#E6E9F0] border border-[#262B36] hover:bg-[#222732]'
                    }`}
                  >
                    {proj.id === activeProject.id ? 'Active' : 'Open'}
                  </button>
                </div>
              ))}
            </div>
          </section>

          <section className="studio-rack rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
                <Bookmark className="w-4 h-4 text-[#E59A3C]" />
                Recently Used Presets
              </h2>
              <button
                type="button"
                onClick={() => setActiveNav('preset-library')}
                className="text-xs text-[#E59A3C] hover:text-[#F0AA50] inline-flex items-center gap-1"
              >
                All {presets.length} Presets <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="divide-y divide-[#262B36]">
              {recentPresets.slice(0, 4).map((preset) => (
                <div key={preset.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#F8FAFC] truncate">{preset.name}</p>
                    <p className="text-xs text-[#9CA3AF] truncate mt-0.5">
                      {preset.category} · {preset.engine.replace(/_/g, ' ').toUpperCase()} · {preset.primaryEmotion.replace(/_/g, ' ')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => applyPreset(preset, true)}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#262B36] text-[#E6E9F0] hover:bg-[#222732] whitespace-nowrap shrink-0 transition-colors"
                  >
                    Load
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Recent Audio Files & Processing Queue */}
        <div className="space-y-6">
          <section className="studio-rack rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
                <AudioLines className="w-4 h-4 text-[#E59A3C]" />
                Recent Audio Files
              </h2>
              <button
                type="button"
                onClick={() => setActiveNav('audio-history')}
                className="text-xs text-[#E59A3C] hover:text-[#F0AA50] inline-flex items-center gap-1"
              >
                History <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {audioHistory.length === 0 ? (
              <div className="py-7 text-center space-y-2.5 border border-dashed border-[#262B36] rounded-lg px-4">
                <p className="text-sm font-medium text-[#E6E9F0]">No audio renders recorded yet</p>
                <p className="text-xs text-[#9CA3AF]">
                  {isCloudOnline
                    ? 'Generate your first neural narration in AI Voice Studio, or upload a recording in Voice Transformer.'
                    : 'Connect your Python AI Voice Engine to synthesize or convert real audio files, or upload audio in Voice Transformer.'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setActiveNav('voice-studio')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50]"
                  >
                    Open AI Voice Studio
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveNav('voice-transformer')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#262B36] text-[#E6E9F0] hover:bg-[#222732]"
                  >
                    Voice Transformer
                  </button>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-[#262B36]">
                {audioHistory.slice(0, 5).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveNav('audio-history')}
                    className="w-full text-left py-3 flex items-center justify-between gap-3 hover:bg-[#1B1F27]/50 -mx-2 px-2 rounded-lg transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#F8FAFC] truncate">{item.title}</p>
                      <p className="text-xs text-[#9CA3AF] font-mono tabular-nums mt-0.5">
                        {item.engine.replace(/_/g, ' ').toUpperCase()} · {item.format.toUpperCase()} · {item.durationSec}s · {item.sampleRate / 1000} kHz
                      </p>
                    </div>
                    <span className="text-xs text-[#E59A3C] whitespace-nowrap font-medium">
                      {item.isDemoFixture ? 'Demo Fixture' : 'Monitor'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="studio-rack rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#F8FAFC]">Processing Queue &amp; Job Log</h2>
            {jobs.length === 0 ? (
              <p className="text-xs text-[#9CA3AF] py-4">
                Queue is idle. Submitted TTS, voice transformation, dialogue mixdown, and mastering jobs appear here with live stage status.
              </p>
            ) : (
              <div className="divide-y divide-[#262B36]">
                {jobs.slice(0, 5).map((job) => (
                  <div key={job.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-mono text-[#F8FAFC] truncate">
                        {job.id} · {job.kind.toUpperCase()}
                      </p>
                      <p className="text-xs text-[#9CA3AF] truncate mt-0.5">{job.error || job.stage}</p>
                    </div>
                    <span
                      className={`text-xs font-medium whitespace-nowrap ${
                        job.status === 'completed'
                          ? 'text-emerald-400'
                          : job.status === 'failed'
                            ? 'text-red-400'
                            : 'text-amber-400'
                      }`}
                    >
                      {job.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function MetricCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="studio-rack rounded-xl p-4 space-y-1">
      <p className="text-xs text-[#9CA3AF]">{label}</p>
      <p className="text-2xl font-semibold font-mono tabular-nums text-[#F8FAFC]">{value}</p>
      <p className="text-xs text-[#6B7280]">{detail}</p>
    </div>
  );
}

function TelemetryBar({
  icon: Icon,
  label,
  valueText,
  subtext,
  percent,
  unavailable = false,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  valueText: string;
  subtext: string;
  percent: number;
  unavailable?: boolean;
}) {
  return (
    <div className="studio-well rounded-lg p-3.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-[#9CA3AF] flex items-center gap-1.5">
          <Icon className="w-3.5 h-3.5 text-[#6B7280]" />
          {label}
        </span>
        <span className={`text-xs font-mono tabular-nums font-medium ${unavailable ? 'text-[#6B7280]' : 'text-[#F8FAFC]'}`}>
          {valueText}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-[#1B1F27] overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-300 ${
            unavailable ? 'bg-[#262B36]' : percent > 85 ? 'bg-red-500' : 'bg-[#E59A3C]'
          }`}
          style={{ width: `${unavailable ? 0 : Math.min(100, Math.max(0, percent))}%` }}
        />
      </div>
      <p className="text-[11px] text-[#6B7280] truncate">{subtext}</p>
    </div>
  );
}
