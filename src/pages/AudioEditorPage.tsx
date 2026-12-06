import React, { useRef, useState } from 'react';
import {
  AudioLines,
  Download,
  Layers,
  Loader2,
  RotateCcw,
  Save,
  Server,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext';
import { WaveformPlayer } from '../components/WaveformPlayer';
import { generateCalibrationWavBlob, renderWebAudioPreview } from '../utils/webAudioDsp';
import { validateAudioUploadMeta } from '../shared/validation';
import { apiClient } from '../services/apiClient';

export function AudioEditorPage() {
  const {
    uploadedAudio,
    setUploadedAudio,
    processedPreviewUrl,
    setProcessedPreviewUrl,
    ttsOutputUrl,
    dialogueOutputUrl,
    emotionOutputUrl,
    voiceControls,
    updateVoiceControl,
    resetVoiceControls,
    audioEffects,
    toggleEffect,
    setEffectIntensity,
    resetEffects,
    effectChains,
    applyEffectChain,
    saveCurrentEffectChain,
    exportConfig,
    updateExportConfig,
    runEffectsProcessing,
    runMastering,
    pushNotice,
  } = useStudio();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [newChainName, setNewChainName] = useState('');
  const [renderingPreview, setRenderingPreview] = useState(false);
  const [loadingSource, setLoadingSource] = useState(false);
  const [activeCategory, setActiveCategory] = useState<'All' | 'EQ & Cleanup' | 'Dynamics' | 'Spatial' | 'Color & Lo-Fi'>('All');

  const visibleEffects =
    activeCategory === 'All' ? audioEffects : audioEffects.filter((e) => e.category === activeCategory);

  const latestStudioRenderUrl = ttsOutputUrl || dialogueOutputUrl || emotionOutputUrl || null;
  const effectiveSourceUrl = uploadedAudio?.url ?? latestStudioRenderUrl;

  const handleUploadDirect = async (file: File) => {
    const check = validateAudioUploadMeta(file.name, file.type, file.size);
    if (!check.valid) {
      pushNotice('error', 'Audio Validation Failed', check.errors.join(' '));
      return;
    }
    setLoadingSource(true);
    try {
      const meta = await apiClient.uploadAudio(file);
      setUploadedAudio(meta);
      setProcessedPreviewUrl(null);
      pushNotice('success', 'Audio Loaded in Rack', `Loaded "${meta.originalName}" into Track A.`);
    } catch (err) {
      pushNotice('error', 'Upload Failed', err instanceof Error ? err.message : 'Unable to upload audio.');
    } finally {
      setLoadingSource(false);
    }
  };

  const handleLoadLatestRender = async () => {
    if (!latestStudioRenderUrl) return;
    setLoadingSource(true);
    try {
      const resp = await fetch(latestStudioRenderUrl);
      if (!resp.ok) throw new Error('Unable to fetch latest synthesized audio.');
      const blob = await resp.blob();
      const file = new File([blob], 'studio-render-master-input.wav', { type: 'audio/wav' });
      const meta = await apiClient.uploadAudio(file);
      setUploadedAudio(meta);
      setProcessedPreviewUrl(null);
      pushNotice('success', 'Studio Render Loaded', 'Loaded latest synthesized WAV into Track A for A/B DSP mastering.');
    } catch (err) {
      pushNotice('error', 'Load Failed', err instanceof Error ? err.message : 'Could not load render.');
    } finally {
      setLoadingSource(false);
    }
  };

  const handleRenderBrowserDspPreview = async () => {
    let sourceUrl = effectiveSourceUrl;
    if (!sourceUrl) {
      const blob = generateCalibrationWavBlob(4.0, 44100);
      const file = new File([blob], 'calibration-test-tone-440hz.wav', { type: 'audio/wav' });
      const meta = await apiClient.uploadAudio(file);
      setUploadedAudio(meta);
      sourceUrl = meta.url;
    }

    setRenderingPreview(true);
    try {
      const result = await renderWebAudioPreview(sourceUrl, voiceControls, audioEffects);
      setProcessedPreviewUrl(result.blobUrl);
      pushNotice(
        'success',
        'A/B Web Audio DSP Rendered',
        `Rendered real-time browser DSP preview (${result.durationSec.toFixed(1)}s at ${result.sampleRate / 1000} kHz). Toggle Track A (Before) vs Track B (After) in the player.`
      );
    } catch (err) {
      pushNotice('error', 'Preview Render Failed', err instanceof Error ? err.message : 'Unable to process audio buffer.');
    } finally {
      setRenderingPreview(false);
    }
  };

  const handleSaveChain = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChainName.trim()) return;
    saveCurrentEffectChain(newChainName);
    setNewChainName('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F8FAFC]">Audio Editor &amp; Mastering Rack</h1>
          <p className="text-sm text-[#9CA3AF] mt-1">
            12 vocal sculpting parameters, 14 DSP audio effects, custom chains, real Web Audio A/B auditioning, and backend FFmpeg/librosa mastering.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".wav,.mp3,.flac,.m4a,audio/wav,audio/mpeg,audio/flac,audio/mp4"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleUploadDirect(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={loadingSource}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[#15181E] border border-[#262B36] text-[#E6E9F0] hover:bg-[#1B1F27] whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Upload Audio
          </button>
          {latestStudioRenderUrl && (
            <button
              type="button"
              onClick={() => void handleLoadLatestRender()}
              disabled={loadingSource}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[#15181E] border border-[#343B4A] text-[#E59A3C] hover:bg-[#1B1F27] whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Load Latest Render
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              resetVoiceControls();
              resetEffects();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[#15181E] border border-[#262B36] text-[#E6E9F0] hover:bg-[#1B1F27] whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset All
          </button>
          <button
            type="button"
            onClick={() => void handleRenderBrowserDspPreview()}
            disabled={renderingPreview}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50] disabled:opacity-50 whitespace-nowrap"
          >
            {renderingPreview ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <AudioLines className="w-3.5 h-3.5" />}
            {renderingPreview ? 'Rendering DSP...' : 'Render A/B DSP Preview'}
          </button>
          <button
            type="button"
            onClick={() => void runEffectsProcessing()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#343B4A] text-[#F8FAFC] hover:bg-[#222732] whitespace-nowrap"
          >
            <Server className="w-3.5 h-3.5" />
            Process on Backend
          </button>
        </div>
      </div>

      {/* Real Before / After Waveform Comparison */}
      <WaveformPlayer
        sourceUrl={effectiveSourceUrl}
        processedUrl={processedPreviewUrl}
        title="Before / After Mastering Monitor"
        subtitle={
          processedPreviewUrl
            ? 'Track B ready — switch A/B to compare dry vs effected audio'
            : effectiveSourceUrl
              ? 'Track A loaded — click "Render A/B DSP Preview" to audition your active rack'
              : 'Upload audio, load a studio render, or click "Render A/B DSP Preview" to test with calibration WAV'
        }
        downloadFileName={uploadedAudio ? `mastered-${uploadedAudio.originalName}` : 'mastered-audio.wav'}
      />

      {/* Custom Effect Chains Bar */}
      <section aria-label="Custom Effect Chains" className="studio-rack rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-[#9CA3AF] flex items-center gap-1.5 mr-1">
            <Layers className="w-3.5 h-3.5 text-[#E59A3C]" />
            Effect Chains:
          </span>
          {effectChains.map((chain) => (
            <button
              key={chain.id}
              type="button"
              onClick={() => applyEffectChain(chain)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#0E1014] border border-[#262B36] text-[#E6E9F0] hover:border-[#E59A3C] transition-colors whitespace-nowrap"
            >
              {chain.name}
            </button>
          ))}
        </div>

        <form onSubmit={handleSaveChain} className="flex items-center gap-2">
          <label htmlFor="save-chain-input" className="sr-only">
            New effect chain name
          </label>
          <input
            id="save-chain-input"
            type="text"
            value={newChainName}
            onChange={(e) => setNewChainName(e.target.value)}
            placeholder="Save current chain as..."
            className="bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-1.5 text-xs text-[#F8FAFC] w-44 focus:outline-none focus:border-[#E59A3C]"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#343B4A] text-[#F8FAFC] hover:bg-[#222732]"
          >
            <Save className="w-3.5 h-3.5" />
            Save
          </button>
        </form>
      </section>

      {/* 12 Voice Editing Controls */}
      <section aria-label="Voice Editing Controls" className="studio-rack rounded-xl p-5 space-y-4">
        <h2 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-[#E59A3C]" />
          Voice Sculpting Controls (12 Parameters)
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-4">
          {[
            { key: 'pitchShift', label: 'Pitch', min: -12, max: 12, step: 0.5, unit: ' st' },
            { key: 'formantShift', label: 'Formant', min: -10, max: 10, step: 0.2, unit: '' },
            { key: 'speed', label: 'Speed', min: 0.5, max: 2.0, step: 0.02, unit: 'x' },
            { key: 'tempo', label: 'Tempo (Pitch-Locked)', min: 0.5, max: 2.0, step: 0.02, unit: 'x' },
            { key: 'voiceThickness', label: 'Voice Thickness', min: -100, max: 100, step: 1, unit: '%' },
            { key: 'vocalBrightness', label: 'Voice Brightness', min: -100, max: 100, step: 1, unit: '%' },
            { key: 'bass', label: 'Bass', min: -12, max: 12, step: 0.5, unit: ' dB' },
            { key: 'treble', label: 'Treble', min: -12, max: 12, step: 0.5, unit: ' dB' },
            { key: 'warmth', label: 'Warmth', min: 0, max: 100, step: 1, unit: '%' },
            { key: 'breathiness', label: 'Breathiness', min: 0, max: 100, step: 1, unit: '%' },
            { key: 'voiceClarity', label: 'Vocal Clarity', min: 0, max: 100, step: 1, unit: '%' },
            { key: 'naturalness', label: 'Naturalness', min: 0, max: 100, step: 1, unit: '%' },
          ].map((ctrl) => {
            const k = ctrl.key as keyof typeof voiceControls;
            const val = Number(voiceControls[k]);
            return (
              <div key={ctrl.key} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <label htmlFor={`ed-${ctrl.key}`} className="text-[#9CA3AF]">{ctrl.label}</label>
                  <span className="font-mono tabular-nums text-[#F8FAFC]">
                    {val > 0 && ctrl.min < 0 ? `+${val}` : val}{ctrl.unit}
                  </span>
                </div>
                <input
                  id={`ed-${ctrl.key}`}
                  type="range"
                  min={ctrl.min}
                  max={ctrl.max}
                  step={ctrl.step}
                  value={val}
                  onChange={(e) => updateVoiceControl(k, Number(e.target.value) as never)}
                  className="w-full"
                />
              </div>
            );
          })}
        </div>
      </section>

      {/* 14 Audio Effects Rack */}
      <section aria-label="Audio Effects Processors" className="studio-rack rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-[#F8FAFC]">
            Audio Effects Rack ({audioEffects.filter((e) => e.enabled).length} / {audioEffects.length} Enabled)
          </h2>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0B0D11] border border-[#262B36] rounded-lg">
            {(['All', 'EQ & Cleanup', 'Dynamics', 'Spatial', 'Color & Lo-Fi'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  activeCategory === cat ? 'bg-[#222732] text-[#E59A3C]' : 'text-[#9CA3AF] hover:text-[#F8FAFC]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {visibleEffects.map((fx) => (
            <div
              key={fx.id}
              className={`rounded-lg border p-3.5 space-y-2.5 transition-colors ${
                fx.enabled ? 'bg-[#1B1F27] border-[#E59A3C]/50' : 'bg-[#0E1014] border-[#262B36]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-[#F8FAFC]">{fx.label}</h3>
                  <p className="text-[11px] text-[#6B7280] mt-0.5">
                    {fx.category} · {fx.backendLibrary}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={fx.enabled}
                  aria-label={`Toggle ${fx.label}`}
                  onClick={() => toggleEffect(fx.id)}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    fx.enabled ? 'bg-[#E59A3C]' : 'bg-[#262B36]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[#0E1014] transition-transform ${
                      fx.enabled ? 'translate-x-4.5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <p className="text-[11px] text-[#9CA3AF] leading-relaxed">{fx.description}</p>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <label htmlFor={`fx-int-${fx.id}`} className="text-[#9CA3AF]">Intensity</label>
                  <span className="font-mono tabular-nums text-[#F8FAFC]">{fx.intensity}%</span>
                </div>
                <input
                  id={`fx-int-${fx.id}`}
                  type="range"
                  min={0}
                  max={100}
                  value={fx.intensity}
                  disabled={!fx.enabled}
                  onChange={(e) => setEffectIntensity(fx.id, Number(e.target.value))}
                  className="w-full"
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Mastering & Loudness Normalization Console */}
      <section aria-label="Mastering Output Settings" className="studio-rack rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-6">
          <label className="flex items-center gap-2 text-xs text-[#F8FAFC] cursor-pointer">
            <input
              type="checkbox"
              checked={exportConfig.loudnessNormalization}
              onChange={(e) => updateExportConfig({ loudnessNormalization: e.target.checked })}
              className="accent-[#E59A3C]"
            />
            Loudness Normalization ({exportConfig.targetLufs} LUFS)
          </label>
          <label className="flex items-center gap-2 text-xs text-[#F8FAFC] cursor-pointer">
            <input
              type="checkbox"
              checked={exportConfig.peakLimiting}
              onChange={(e) => updateExportConfig({ peakLimiting: e.target.checked })}
              className="accent-[#E59A3C]"
            />
            True-Peak Limiter ({exportConfig.ceilingDb} dBTP)
          </label>
        </div>

        <button
          type="button"
          onClick={() => void runMastering()}
          className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#1B1F27] border border-[#343B4A] text-[#F8FAFC] hover:bg-[#222732] whitespace-nowrap"
        >
          Run Backend Mastering Pass
        </button>
      </section>
    </div>
  );
}
