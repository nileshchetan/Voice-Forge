import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  CheckCircle2,
  Cpu,
  Download,
  FileAudio,
  FileText,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext';
import { GENDER_TRANSFORM_MODES } from '../shared/catalog';
import { validateAudioUploadMeta } from '../shared/validation';
import { apiClient } from '../services/apiClient';
import { generateCalibrationWavBlob } from '../utils/webAudioDsp';
import { WaveformPlayer } from '../components/WaveformPlayer';
import type { AudioFormat, EngineId, GenderTransformMode, RvcF0Method } from '../shared/types';

const F0_METHOD_OPTIONS: Array<{ id: RvcF0Method; label: string; hint: string }> = [
  { id: 'rmvpe', label: 'RMVPE (Recommended)', hint: 'Best vocal pitch accuracy & artifact suppression' },
  { id: 'fcpe', label: 'FCPE (Low Latency)', hint: 'Fast neural F0 tracking on GPU' },
  { id: 'harvest', label: 'Harvest (Smooth)', hint: 'Clean pitch contour for singing & deep speech' },
  { id: 'crepe', label: 'CREPE (High Precision)', hint: 'Detailed pitch extraction (higher GPU load)' },
  { id: 'pm', label: 'PM (Fast CPU)', hint: 'Lightweight Parselmouth pitch extractor' },
];

const PITCH_QUICK_PRESETS = [
  { label: '-12 Oct', value: -12 },
  { label: '-5 Deep', value: -5 },
  { label: '0 Neutral', value: 0 },
  { label: '+5 Bright', value: 5 },
  { label: '+12 Oct', value: 12 },
];

export function VoiceTransformerPage() {
  const {
    uploadedAudio,
    setUploadedAudio,
    processedPreviewUrl,
    setProcessedPreviewUrl,
    conversionOutputFormat,
    lastConversionJob,
    conversionTranscript,
    voiceControls,
    updateVoiceControl,
    resetVoiceControls,
    voiceCloningConsent,
    setVoiceCloningConsent,
    exportConfig,
    updateExportConfig,
    voices,
    rvcModelsDir,
    health,
    hardware,
    activeJob,
    runVoiceConversion,
    cancelActiveJob,
    rescanVoices,
    setActiveNav,
    pushNotice,
    demoMode,
  } = useStudio();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [converting, setConverting] = useState(false);
  const [rescanning, setRescanning] = useState(false);

  const [conversionEngine, setConversionEngine] = useState<EngineId>('rvc');
  const [targetVoiceId, setTargetVoiceId] = useState('');

  // RVC v2 specific pitch & inference settings
  const [f0Method, setF0Method] = useState<RvcF0Method>('rmvpe');
  const [indexRate, setIndexRate] = useState<number>(0.75);
  const [filterRadius, setFilterRadius] = useState<number>(3);
  const [rmsMixRate, setRmsMixRate] = useState<number>(0.25);
  const [protect, setProtect] = useState<number>(0.33);

  // Audio preprocessing / mastering options
  const [vadEnabled, setVadEnabled] = useState(true);
  const [noiseReduction, setNoiseReduction] = useState(true);
  const [resample48k, setResample48k] = useState(true);
  const [normalizeOut, setNormalizeOut] = useState(true);

  const rvcInstalledVoices = useMemo(
    () => voices.filter((v) => v.engine === 'rvc' && !v.isDemoFixture),
    [voices]
  );

  // Show only real voices (plus clearly labeled Demo Mode slots if Demo Mode is ON)
  const conversionVoices = useMemo(
    () => voices.filter((v) => v.engine === conversionEngine),
    [voices, conversionEngine]
  );

  useEffect(() => {
    if (conversionVoices.length > 0 && !conversionVoices.some((v) => v.id === targetVoiceId)) {
      setTargetVoiceId(conversionVoices[0].id);
    } else if (conversionVoices.length === 0 && targetVoiceId) {
      setTargetVoiceId('');
    }
  }, [conversionVoices, targetVoiceId]);

  const effectiveTargetVoiceId = conversionVoices.some((v) => v.id === targetVoiceId)
    ? targetVoiceId
    : conversionVoices[0]?.id ?? '';

  const selectedTargetVoice = conversionVoices.find((v) => v.id === effectiveTargetVoiceId) ?? null;

  const isPythonOnline = health?.pythonEngine === 'online';
  const rvcRuntime = health?.rvcRuntime;
  const isRvcReady = Boolean(isPythonOnline && rvcRuntime?.available && rvcInstalledVoices.length > 0);
  const isSelectedEngineOnline =
    conversionEngine === 'cloud_neural'
      ? health?.cloudEngine === 'online'
      : conversionEngine === 'rvc'
        ? isRvcReady
        : isPythonOnline;

  const isConversionJobRunning = Boolean(
    activeJob &&
      activeJob.kind === 'conversion' &&
      (activeJob.status === 'queued' || activeJob.status === 'processing')
  );

  const gpuAvailable = Boolean(rvcRuntime?.gpuAvailable ?? hardware?.gpuAvailable);
  const gpuName = rvcRuntime?.gpuName ?? hardware?.gpuName ?? null;
  const vramUsedGb = rvcRuntime?.vramUsedGb ?? hardware?.vramUsedGb ?? null;
  const vramTotalGb = rvcRuntime?.vramTotalGb ?? hardware?.vramTotalGb ?? null;
  const vramPct =
    vramUsedGb !== null && vramTotalGb !== null && vramTotalGb > 0
      ? Math.min(100, Math.round((vramUsedGb / vramTotalGb) * 100))
      : null;

  const supportedFormats: AudioFormat[] =
    conversionEngine === 'cloud_neural'
      ? ['wav']
      : health?.supportedExportFormats && health.supportedExportFormats.length > 0
        ? health.supportedExportFormats
        : ['wav', 'mp3', 'flac'];

  const effectiveFormat: AudioFormat = supportedFormats.includes(exportConfig.format)
    ? exportConfig.format
    : supportedFormats[0];

  const convertedBaseName = uploadedAudio
    ? uploadedAudio.originalName.replace(/\.[^/.]+$/, '')
    : 'voiceforge-converted';
  const downloadFileName = `converted-${convertedBaseName}.${conversionOutputFormat}`;

  const handleUploadFile = async (file: File) => {
    const check = validateAudioUploadMeta(file.name, file.type, file.size);
    if (!check.valid) {
      pushNotice('error', 'Audio Validation Failed', check.errors.join(' '));
      return;
    }
    setUploading(true);
    try {
      const meta = await apiClient.uploadAudio(file);
      setUploadedAudio(meta);
      setProcessedPreviewUrl(null);
      pushNotice('success', 'Source Audio Loaded', `Uploaded "${meta.originalName}" (${(meta.sizeBytes / 1024).toFixed(1)} KB).`);
    } catch (err) {
      pushNotice('error', 'Upload Failed', err instanceof Error ? err.message : 'Unable to upload audio file.');
    } finally {
      setUploading(false);
    }
  };

  const handleLoadCalibrationTone = async () => {
    setUploading(true);
    try {
      const blob = generateCalibrationWavBlob(4.0, 44100);
      const file = new File([blob], 'calibration-test-tone-440hz.wav', { type: 'audio/wav' });
      const meta = await apiClient.uploadAudio(file);
      setUploadedAudio(meta);
      setProcessedPreviewUrl(null);
      pushNotice(
        'info',
        'Calibration Test WAV Loaded',
        'Loaded a synthetic 4-second calibration WAV tone to test WaveSurfer playback and upload routing (not AI speech).'
      );
    } catch (err) {
      pushNotice('error', 'Failed to Load Test WAV', err instanceof Error ? err.message : 'Upload error.');
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveUpload = async () => {
    if (!uploadedAudio) return;
    await apiClient.deleteUpload(uploadedAudio.id).catch(() => {});
    setUploadedAudio(null);
    setProcessedPreviewUrl(null);
    pushNotice('info', 'Temporary Audio Deleted', 'Source audio removed from temporary server storage.');
  };

  const handleRescanModels = async () => {
    setRescanning(true);
    try {
      await rescanVoices();
    } finally {
      setRescanning(false);
    }
  };

  const handleConvert = async () => {
    if (!uploadedAudio) {
      pushNotice('error', 'Source Audio Missing', 'Upload a WAV, MP3, FLAC, or M4A recording first.');
      return;
    }
    if (!voiceCloningConsent) {
      pushNotice(
        'error',
        'Consent Confirmation Required',
        'You must confirm you own the rights or explicit consent to transform or clone the source and target voices.'
      );
      return;
    }
    if (!effectiveTargetVoiceId) {
      pushNotice(
        'warning',
        'No Target Voice Available',
        conversionEngine === 'rvc'
          ? `No installed RVC v2 (.pth) voice models were found in ${rvcModelsDir || 'models/rvc'}. Place .pth checkpoints on your Python GPU host and click Rescan Models, or switch to VoiceForge Neural Cloud.`
          : 'Select a target voice model before converting.'
      );
      return;
    }

    setConverting(true);
    try {
      await runVoiceConversion(effectiveTargetVoiceId, conversionEngine, {
        f0Method,
        indexRate,
        filterRadius,
        rmsMixRate,
        protect,
        outputFormat: effectiveFormat,
        resample48k,
        noiseReduction,
        normalizeOut,
        vadEnabled,
      });
    } finally {
      setConverting(false);
    }
  };

  const handleDownloadConverted = () => {
    if (!processedPreviewUrl) return;
    const a = document.createElement('a');
    a.href = processedPreviewUrl;
    a.download = downloadFileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const activeMode = GENDER_TRANSFORM_MODES.find((m) => m.id === voiceControls.mode) ?? GENDER_TRANSFORM_MODES[0];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F8FAFC]">
            Voice Transformer — RVC v2 &amp; Audio-to-Audio Conversion
          </h1>
          <p className="text-sm text-[#9CA3AF] mt-1">
            Real RVC v2 neural voice conversion with .pth/.index model discovery, RMVPE pitch tracking, GPU acceleration status, and downloadable WAV/MP3/FLAC output.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleRescanModels()}
            disabled={rescanning}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[#15181E] border border-[#262B36] text-[#E6E9F0] hover:bg-[#1B1F27] disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#E59A3C] ${rescanning ? 'animate-spin' : ''}`} />
            {rescanning ? 'Scanning...' : 'Rescan RVC Models'}
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('audio-editor')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[#15181E] border border-[#262B36] text-[#E6E9F0] hover:bg-[#1B1F27] whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#E59A3C]" />
            Open in Audio Editor
          </button>
          <button
            type="button"
            onClick={resetVoiceControls}
            className="px-3.5 py-2 rounded-lg text-xs font-medium bg-[#15181E] border border-[#262B36] text-[#E6E9F0] hover:bg-[#1B1F27] whitespace-nowrap"
          >
            Reset Sliders
          </button>
        </div>
      </div>

      {/* Model Availability & GPU Accelerator Status Bar */}
      <section aria-label="RVC Model Availability and GPU Status" className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="studio-rack rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#F8FAFC]">
              <HardDrive className="w-4 h-4 text-[#E59A3C]" />
              <span>RVC v2 Model Availability</span>
            </div>
            <span
              className={`text-xs font-mono ${
                isRvcReady ? 'text-emerald-400' : isPythonOnline ? 'text-amber-400' : 'text-[#9CA3AF]'
              }`}
            >
              {isRvcReady
                ? `${rvcInstalledVoices.length} Model${rvcInstalledVoices.length === 1 ? '' : 's'} Ready`
                : isPythonOnline
                  ? rvcRuntime?.available
                    ? '0 .pth Checkpoints Installed'
                    : 'RVC Runtime Not Installed'
                  : 'Python Backend Offline'}
            </span>
          </div>
          <p className="text-xs text-[#9CA3AF] leading-relaxed">
            {isRvcReady ? (
              <>
                Backend <span className="font-mono text-[#E6E9F0]">{rvcRuntime?.backend}</span> connected ·{' '}
                <span className="font-mono text-[#E6E9F0]">
                  {rvcInstalledVoices.filter((v) => v.hasIndex).length}/{rvcInstalledVoices.length}
                </span>{' '}
                paired with FAISS <code className="font-mono text-[#E6E9F0]">.index</code> · Directory:{' '}
                <code className="font-mono text-[#E6E9F0]">{rvcModelsDir || rvcRuntime?.modelsDir || 'models/rvc'}</code>
              </>
            ) : isPythonOnline ? (
              !rvcRuntime?.available ? (
                <>
                  Python FastAPI host is online, but <code className="font-mono text-[#E6E9F0]">rvc-python</code> or{' '}
                  <code className="font-mono text-[#E6E9F0]">rvc-cli</code> is not installed. Run{' '}
                  <code className="font-mono text-[#E6E9F0]">pip install rvc-python faiss-cpu</code> on your GPU host.
                </>
              ) : (
                <>
                  Place trained RVC v2 <code className="font-mono text-[#E6E9F0]">.pth</code> (and optional{' '}
                  <code className="font-mono text-[#E6E9F0]">.index</code>) files inside{' '}
                  <code className="font-mono text-[#E6E9F0]">{rvcModelsDir || rvcRuntime?.modelsDir || 'models/rvc'}</code>{' '}
                  and click Rescan RVC Models.
                </>
              )
            ) : (
              <>
                Local Python FastAPI host is disconnected. Start <code className="font-mono text-[#E6E9F0]">python-voice-engine/main.py</code>{' '}
                and configure <code className="font-mono text-[#E6E9F0]">VOICE_ENGINE_BASE_URL</code>, or switch Conversion Engine to VoiceForge Neural Cloud.
              </>
            )}
          </p>
        </div>

        <div className="studio-rack rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#F8FAFC]">
              <Cpu className="w-4 h-4 text-[#38BDF8]" />
              <span>GPU &amp; Accelerator Status</span>
            </div>
            <span
              className={`text-xs font-mono ${
                gpuAvailable ? 'text-emerald-400' : isPythonOnline ? 'text-amber-400' : 'text-[#9CA3AF]'
              }`}
            >
              {gpuAvailable
                ? `${rvcRuntime?.device?.toUpperCase() || 'CUDA'} Active`
                : isPythonOnline
                  ? 'CPU Fallback Mode'
                  : 'GPU Unavailable'}
            </span>
          </div>

          <div className="text-xs text-[#9CA3AF] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#E6E9F0] font-medium truncate">
                {gpuAvailable && gpuName
                  ? gpuName
                  : isPythonOnline
                    ? 'No CUDA/MPS GPU detected on Python host (CPU inference will be slower)'
                    : 'Connect local Python FastAPI GPU server to inspect CUDA & VRAM'}
              </span>
              {vramUsedGb !== null && vramTotalGb !== null && (
                <span className="font-mono tabular-nums text-[#E6E9F0] shrink-0">
                  {vramUsedGb.toFixed(1)} / {vramTotalGb.toFixed(1)} GB VRAM
                </span>
              )}
            </div>
            {vramPct !== null && (
              <div className="w-full h-1.5 rounded-full bg-[#1B1F27] overflow-hidden">
                <div
                  className="h-full bg-[#38BDF8] transition-all duration-300"
                  style={{ width: `${Math.max(4, vramPct)}%` }}
                />
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 1. Source Audio Upload */}
      <section aria-label="Source Audio Upload" className="studio-rack rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#F8FAFC]">1. Source Audio Input</h2>
            <p className="text-xs text-[#9CA3AF]">
              Supported formats: WAV, MP3, FLAC, M4A · Max size 50 MB · Magic-byte verified · Forwarded securely to Python RVC backend on conversion.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleLoadCalibrationTone()}
            disabled={uploading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#343B4A] text-[#E6E9F0] hover:bg-[#222732] whitespace-nowrap"
          >
            <AudioLines className="w-3.5 h-3.5 text-[#E59A3C]" />
            Load Test Tone (Calibration WAV)
          </button>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const file = e.dataTransfer.files?.[0];
            if (file) void handleUploadFile(file);
          }}
          className={`border-2 border-dashed rounded-xl p-6 text-center transition-colors ${
            dragging ? 'border-[#E59A3C] bg-[#E59A3C]/5' : 'border-[#262B36] bg-[#0B0D11]'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".wav,.mp3,.flac,.m4a,audio/wav,audio/mpeg,audio/flac,audio/mp4"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleUploadFile(file);
              e.target.value = '';
            }}
          />
          <Upload className="w-6 h-6 text-[#9CA3AF] mx-auto mb-2" />
          <p className="text-sm font-medium text-[#F8FAFC]">
            {uploading ? 'Validating & uploading audio...' : 'Drag and drop WAV, MP3, FLAC, or M4A audio here'}
          </p>
          <p className="text-xs text-[#6B7280] mt-1">or browse from your local workstation</p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="mt-3 px-4 py-2 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#343B4A] text-[#F8FAFC] hover:bg-[#222732]"
          >
            Select Audio File
          </button>
        </div>

        {uploadedAudio && (
          <div className="studio-well flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3">
            <div className="flex items-center gap-3 min-w-0">
              <FileAudio className="w-5 h-5 text-[#E59A3C] shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#F8FAFC] truncate">{uploadedAudio.originalName}</p>
                <p className="text-xs font-mono tabular-nums text-[#9CA3AF]">
                  {uploadedAudio.format} · {(uploadedAudio.sizeBytes / 1024).toFixed(1)} KB · ID: {uploadedAudio.id}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleRemoveUpload()}
              aria-label={`Delete uploaded file ${uploadedAudio.originalName}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-red-400 hover:bg-red-500/10 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete File
            </button>
          </div>
        )}
      </section>

      {/* Real WaveSurfer Before / After Monitor + Explicit Download Output Strip */}
      <WaveformPlayer
        sourceUrl={uploadedAudio?.url ?? null}
        processedUrl={processedPreviewUrl}
        title="Source & Converted Audio Waveform"
        subtitle={
          processedPreviewUrl
            ? `Converted ${conversionOutputFormat.toUpperCase()} ready · Toggle A/B to compare`
            : uploadedAudio
              ? uploadedAudio.originalName
              : 'Upload audio above to inspect waveform'
        }
        downloadFileName={downloadFileName}
      />

      {processedPreviewUrl && (
        <section
          aria-label="Converted Output Download"
          className="studio-rack rounded-xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 border border-emerald-500/30"
        >
          <div className="flex items-center gap-3 min-w-0">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#F8FAFC] truncate">
                Converted Output Ready — {downloadFileName}
              </p>
              <p className="text-[11px] font-mono text-[#9CA3AF]">
                {lastConversionJob?.voiceName || selectedTargetVoice?.name || 'Converted Voice'} ·{' '}
                {conversionOutputFormat.toUpperCase()}
                {lastConversionJob?.sampleRate ? ` · ${(lastConversionJob.sampleRate / 1000).toFixed(1)} kHz` : ''}
                {lastConversionJob?.durationSec ? ` · ${lastConversionJob.durationSec}s` : ''}
                {lastConversionJob?.deviceUsed ? ` · ${lastConversionJob.deviceUsed}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDownloadConverted}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50] whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Download {conversionOutputFormat.toUpperCase()}
          </button>
        </section>
      )}

      {conversionTranscript && (
        <section aria-label="Detected Speech Transcript" className="studio-rack rounded-xl p-4 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#F8FAFC]">
            <FileText className="w-3.5 h-3.5 text-[#E59A3C]" />
            Detected Source Transcript (Re-Synthesized into Target Identity)
          </div>
          <p className="text-xs text-[#9CA3AF] leading-relaxed">{conversionTranscript}</p>
        </section>
      )}

      {/* 2. Target Voice, Pitch Settings & Conversion Controls */}
      <section aria-label="RVC and Gender Transformation Settings" className="studio-rack rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#F8FAFC]">2. Target Voice, Pitch &amp; RVC v2 Inference</h2>
            <p className="text-xs text-[#9CA3AF]">
              Select your target voice checkpoint, configure F0 pitch transposition, and run real GPU-accelerated voice conversion.
            </p>
          </div>
          <span className={`text-xs font-mono ${isSelectedEngineOnline ? 'text-emerald-400' : 'text-amber-400'}`}>
            {isSelectedEngineOnline
              ? `${conversionEngine === 'rvc' ? 'RVC v2 Ready' : 'Selected Adapter Online'}`
              : conversionEngine === 'rvc'
                ? isPythonOnline
                  ? 'Install RVC .pth Weights'
                  : 'Python GPU Host Offline'
                : 'Adapter Offline'}
          </span>
        </div>

        {/* Conversion Engine, Target Voice & Output Format */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label htmlFor="vc-engine" className="block text-xs font-medium text-[#9CA3AF] mb-1">
              Conversion Engine
            </label>
            <select
              id="vc-engine"
              value={conversionEngine}
              onChange={(e) => setConversionEngine(e.target.value as EngineId)}
              className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
            >
              <option value="rvc">
                Local RVC v2 ({isRvcReady ? `${rvcInstalledVoices.length} Models` : isPythonOnline ? 'Setup Needed' : 'Offline'})
              </option>
              <option value="cloud_neural">
                VoiceForge Neural Cloud ({health?.cloudEngine === 'online' ? 'Online' : 'Offline'})
              </option>
              <option value="openvoice">
                Local OpenVoice v2 ({isPythonOnline ? 'Not Installed' : 'Offline'})
              </option>
            </select>
          </div>

          <div>
            <label htmlFor="vc-target-voice" className="block text-xs font-medium text-[#9CA3AF] mb-1">
              Target Voice Identity
            </label>
            <select
              id="vc-target-voice"
              value={effectiveTargetVoiceId}
              onChange={(e) => setTargetVoiceId(e.target.value)}
              disabled={conversionVoices.length === 0}
              className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC] disabled:opacity-50 focus:outline-none focus:border-[#E59A3C]"
            >
              {conversionVoices.length === 0 ? (
                <option value="">
                  {conversionEngine === 'rvc'
                    ? isPythonOnline
                      ? 'No .pth models discovered'
                      : demoMode
                        ? 'No demo RVC slot'
                        : 'Python GPU host offline'
                    : 'No compatible target voice'}
                </option>
              ) : (
                conversionVoices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.gender}){v.hasIndex ? ' · FAISS' : ''}{v.isDemoFixture ? ' · Demo Slot' : ''}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label htmlFor="vc-output-format" className="block text-xs font-medium text-[#9CA3AF] mb-1">
              Downloadable Output Format
            </label>
            <select
              id="vc-output-format"
              value={effectiveFormat}
              onChange={(e) => updateExportConfig({ format: e.target.value as AudioFormat })}
              className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs font-mono text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
            >
              {supportedFormats.map((fmt) => (
                <option key={fmt} value={fmt}>
                  {fmt === 'wav'
                    ? 'WAV (Uncompressed PCM)'
                    : fmt === 'flac'
                      ? 'FLAC (Lossless)'
                      : 'MP3 (320 kbps Broadcast)'}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Dedicated RVC Pitch & Neural Inference Panel */}
        {conversionEngine === 'rvc' && (
          <div className="studio-well rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#F8FAFC]">
                RVC v2 Pitch &amp; Timbre Index Settings
              </h3>
              <div className="flex flex-wrap items-center gap-1.5">
                {PITCH_QUICK_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => updateVoiceControl('pitchShift', preset.value)}
                    className={`px-2 py-1 rounded-md text-[11px] font-mono transition-colors ${
                      voiceControls.pitchShift === preset.value
                        ? 'bg-[#E59A3C] text-[#0E1014] font-semibold'
                        : 'bg-[#15181E] border border-[#262B36] text-[#9CA3AF] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4">
              <div className="space-y-1">
                <div className="flex justify-between text-xs">
                  <label htmlFor="rvc-pitch-shift" className="text-[#9CA3AF]">Pitch Transpose (f0up_key)</label>
                  <span className="font-mono tabular-nums text-[#F8FAFC]">
                    {voiceControls.pitchShift > 0 ? `+${voiceControls.pitchShift}` : voiceControls.pitchShift} st
                  </span>
                </div>
                <input
                  id="rvc-pitch-shift"
                  type="range"
                  min={-12}
                  max={12}
                  step={1}
                  value={Math.round(voiceControls.pitchShift)}
                  onChange={(e) => updateVoiceControl('pitchShift', Number(e.target.value))}
                  className="w-full"
                />
                <p className="text-[11px] text-[#6B7280]">Use +12 for Male→Female, -12 for Female→Male, 0 for same register.</p>
              </div>

              <div className="space-y-1">
                <label htmlFor="rvc-f0-method" className="block text-xs text-[#9CA3AF]">
                  F0 Pitch Extraction Algorithm
                </label>
                <select
                  id="rvc-f0-method"
                  value={f0Method}
                  onChange={(e) => setF0Method(e.target.value as RvcF0Method)}
                  className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-2.5 py-1.5 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
                >
                  {F0_METHOD_OPTIONS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-[#6B7280]">
                  {F0_METHOD_OPTIONS.find((m) => m.id === f0Method)?.hint}
                </p>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-xs">
                  <label htmlFor="rvc-index-rate" className="text-[#9CA3AF]">FAISS Index Ratio</label>
                  <span className="font-mono tabular-nums text-[#F8FAFC]">{indexRate.toFixed(2)}</span>
                </div>
                <input
                  id="rvc-index-rate"
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={indexRate}
                  onChange={(e) => setIndexRate(Number(e.target.value))}
                  className="w-full"
                />
                <p className="text-[11px] text-[#6B7280]">
                  {selectedTargetVoice?.hasIndex
                    ? 'Paired .index active — higher values emphasize target speaker timbre.'
                    : 'Applies automatically when target checkpoint includes a .index file.'}
                </p>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-xs">
                  <label htmlFor="rvc-protect" className="text-[#9CA3AF]">Consonant Protection</label>
                  <span className="font-mono tabular-nums text-[#F8FAFC]">{protect.toFixed(2)}</span>
                </div>
                <input
                  id="rvc-protect"
                  type="range"
                  min={0}
                  max={0.5}
                  step={0.01}
                  value={protect}
                  onChange={(e) => setProtect(Number(e.target.value))}
                  className="w-full"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-xs">
                  <label htmlFor="rvc-filter-radius" className="text-[#9CA3AF]">Median Pitch Filter Radius</label>
                  <span className="font-mono tabular-nums text-[#F8FAFC]">{filterRadius}</span>
                </div>
                <input
                  id="rvc-filter-radius"
                  type="range"
                  min={0}
                  max={7}
                  step={1}
                  value={filterRadius}
                  onChange={(e) => setFilterRadius(Number(e.target.value))}
                  className="w-full"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-xs">
                  <label htmlFor="rvc-rms-mix" className="text-[#9CA3AF]">Volume Envelope Mix</label>
                  <span className="font-mono tabular-nums text-[#F8FAFC]">{rmsMixRate.toFixed(2)}</span>
                </div>
                <input
                  id="rvc-rms-mix"
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={rmsMixRate}
                  onChange={(e) => setRmsMixRate(Number(e.target.value))}
                  className="w-full"
                />
              </div>
            </div>
          </div>
        )}

        {/* 12 Mode Preset Grid */}
        <div className="space-y-2.5 pt-2 border-t border-[#262B36]">
          <h3 className="text-xs font-semibold text-[#E6E9F0]">Gender &amp; Character Transformation Presets</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {GENDER_TRANSFORM_MODES.map((m) => {
              const active = voiceControls.mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    updateVoiceControl('mode', m.id as GenderTransformMode);
                    updateVoiceControl('pitchShift', m.recommendedPitch);
                    updateVoiceControl('formantShift', m.recommendedFormant);
                    updateVoiceControl('voiceThickness', m.recommendedThickness);
                  }}
                  className={`text-left p-3 rounded-lg border transition-colors ${
                    active
                      ? 'bg-[#E59A3C]/12 border-[#E59A3C] text-[#F8FAFC]'
                      : 'bg-[#0E1014] border-[#262B36] text-[#9CA3AF] hover:border-[#343B4A] hover:text-[#E6E9F0]'
                  }`}
                >
                  <p className="text-xs font-semibold text-[#F8FAFC]">{m.label}</p>
                  <p className="text-[11px] text-[#9CA3AF] mt-1 line-clamp-2">{m.description}</p>
                </button>
              );
            })}
          </div>
        </div>

        {activeMode.requiresConversionModel && conversionEngine !== 'cloud_neural' && !isSelectedEngineOnline && (
          <div className="flex items-start gap-2.5 bg-amber-500/10 border border-amber-500/30 rounded-lg p-3 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
            <span>
              <strong>{activeMode.label}</strong> on local GPU requires an installed RVC v2 (.pth + .index) checkpoint on the connected Python FastAPI server. Switch Conversion Engine to VoiceForge Neural Cloud for immediate cloud speech-to-speech transformation.
            </span>
          </div>
        )}

        {/* 13 Advanced Vocal Transformation Sliders */}
        <div className="pt-3 border-t border-[#262B36] space-y-3">
          <h3 className="text-xs font-semibold text-[#E6E9F0]">Advanced Acoustic &amp; Formant Controls</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3.5">
            {[
              { key: 'pitchShift', label: 'Pitch Shift', min: -12, max: 12, step: 0.5, unit: ' st' },
              { key: 'formantShift', label: 'Formant Shift', min: -10, max: 10, step: 0.2, unit: '' },
              { key: 'voiceThickness', label: 'Voice Thickness', min: -100, max: 100, step: 1, unit: '%' },
              { key: 'vocalBrightness', label: 'Vocal Brightness', min: -100, max: 100, step: 1, unit: '%' },
              { key: 'bass', label: 'Bass', min: -12, max: 12, step: 0.5, unit: ' dB' },
              { key: 'treble', label: 'Treble', min: -12, max: 12, step: 0.5, unit: ' dB' },
              { key: 'warmth', label: 'Warmth', min: 0, max: 100, step: 1, unit: '%' },
              { key: 'breathiness', label: 'Breathiness', min: 0, max: 100, step: 1, unit: '%' },
              { key: 'vocalRoughness', label: 'Vocal Roughness', min: 0, max: 100, step: 1, unit: '%' },
              { key: 'vocalSmoothness', label: 'Vocal Smoothness', min: 0, max: 100, step: 1, unit: '%' },
              { key: 'nasalTone', label: 'Nasal Tone', min: 0, max: 100, step: 1, unit: '%' },
              { key: 'voiceClarity', label: 'Voice Clarity', min: 0, max: 100, step: 1, unit: '%' },
              { key: 'naturalness', label: 'Naturalness', min: 0, max: 100, step: 1, unit: '%' },
            ].map((item) => {
              const k = item.key as keyof typeof voiceControls;
              const val = Number(voiceControls[k]);
              return (
                <div key={item.key} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <label htmlFor={`vt-${item.key}`} className="text-[#9CA3AF]">{item.label}</label>
                    <span className="font-mono tabular-nums text-[#F8FAFC]">
                      {val > 0 && item.min < 0 ? `+${val}` : val}{item.unit}
                    </span>
                  </div>
                  <input
                    id={`vt-${item.key}`}
                    type="range"
                    min={item.min}
                    max={item.max}
                    step={item.step}
                    value={val}
                    onChange={(e) => updateVoiceControl(k, Number(e.target.value) as never)}
                    className="w-full"
                  />
                </div>
              );
            })}
          </div>
        </div>

        {/* Preprocessing Pipeline Options */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-[#262B36]">
          {[
            { id: 'pipe-sr', label: '48 kHz Sample-Rate Match', checked: resample48k, set: setResample48k },
            { id: 'pipe-vad', label: 'Voice Activity Detection', checked: vadEnabled, set: setVadEnabled },
            { id: 'pipe-nr', label: 'Pre-Inference Noise Reduction', checked: noiseReduction, set: setNoiseReduction },
            { id: 'pipe-norm', label: 'Output LUFS Normalization', checked: normalizeOut, set: setNormalizeOut },
          ].map((opt) => (
            <label
              key={opt.id}
              htmlFor={opt.id}
              className="studio-well flex items-center gap-2 rounded-lg px-3 py-2 text-xs text-[#E6E9F0] cursor-pointer"
            >
              <input
                id={opt.id}
                type="checkbox"
                checked={opt.checked}
                onChange={(e) => opt.set(e.target.checked)}
                className="accent-[#E59A3C]"
              />
              <span>{opt.label}</span>
            </label>
          ))}
        </div>

        {/* Live Conversion Progress Bar */}
        {isConversionJobRunning && activeJob && (
          <div
            role="status"
            aria-live="polite"
            className="studio-well rounded-lg px-3.5 py-2.5 space-y-1.5 border border-[#E59A3C]/30"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[#E6E9F0] font-medium flex items-center gap-2 min-w-0">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E59A3C] shrink-0" />
                <span className="truncate">{activeJob.stage || 'Running RVC voice conversion...'}</span>
              </span>
              <span className="font-mono tabular-nums text-[#E59A3C] shrink-0">
                {Math.max(0, Math.min(100, Math.round(activeJob.progress)))}%
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-[#1B1F27] overflow-hidden">
              <div
                className="h-full bg-[#E59A3C] transition-all duration-300"
                style={{ width: `${Math.max(5, Math.min(100, Math.round(activeJob.progress)))}%` }}
              />
            </div>
          </div>
        )}

        {/* Mandatory Voice Cloning Consent & Action */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-[#262B36]">
          <label htmlFor="vc-consent-check" className="flex items-start gap-2.5 max-w-xl cursor-pointer">
            <input
              id="vc-consent-check"
              type="checkbox"
              checked={voiceCloningConsent}
              onChange={(e) => setVoiceCloningConsent(e.target.checked)}
              className="mt-0.5 accent-[#E59A3C]"
            />
            <span className="text-xs text-[#9CA3AF] leading-relaxed">
              <ShieldCheck className="w-3.5 h-3.5 text-[#E59A3C] inline mr-1 -mt-0.5" />
              <strong className="text-[#F8FAFC]">Voice Rights &amp; Consent Confirmation:</strong> I confirm I hold explicit permission to process this voice recording and will not impersonate or clone any individual without authorization.
            </span>
          </label>

          <div className="flex items-center gap-2">
            {isConversionJobRunning && (
              <button
                type="button"
                onClick={() => void cancelActiveJob()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg text-xs font-medium bg-red-500/15 border border-red-500/40 text-red-300 hover:bg-red-500/25 transition-colors whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5" />
                Stop Conversion
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleConvert()}
              disabled={converting || isConversionJobRunning}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {converting || isConversionJobRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
              {converting || isConversionJobRunning
                ? conversionEngine === 'cloud_neural'
                  ? 'Transforming via Neural Cloud...'
                  : 'Converting via RVC v2...'
                : 'Convert Voice'}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
