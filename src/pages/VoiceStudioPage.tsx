import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Loader2,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Square,
  Volume2,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext';
import {
  EMOTION_CATALOG,
  ENGINE_CATALOG,
  GENDER_TRANSFORM_MODES,
  SUPPORTED_LANGUAGES,
} from '../shared/catalog';
import {
  countWordsAndChars,
  filterCompatibleVoices,
  getEngineById,
  MAX_SCRIPT_LENGTH,
} from '../shared/validation';
import { validateEmotionCompatibility } from '../shared/emotionEngine';
import { WaveformPlayer } from '../components/WaveformPlayer';
import type { AudioFormat, EngineId, GenderTransformMode } from '../shared/types';

export function VoiceStudioPage() {
  const {
    activeProject,
    updateActiveProjectScript,
    selectedEngine,
    setSelectedEngine,
    selectedLanguage,
    setSelectedLanguage,
    selectedVoiceId,
    setSelectedVoiceId,
    engines,
    voices,
    discoveredLanguages,
    piperModelsDir,
    voiceControls,
    updateVoiceControl,
    emotionConfig,
    updateEmotionConfig,
    audioEffects,
    exportConfig,
    updateExportConfig,
    health,
    activeJob,
    ttsOutputUrl,
    ttsOutputFormat,
    runTtsGeneration,
    previewVoice,
    rescanVoices,
    cancelActiveJob,
    setActiveNav,
    savePreset,
    pushNotice,
    demoMode,
  } = useStudio();

  const [genderFilter, setGenderFilter] = useState<'all' | 'Male' | 'Female' | 'Character'>('all');
  const [submitting, setSubmitting] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [rescanning, setRescanning] = useState(false);

  const liveEngines = engines.length > 0 ? engines : ENGINE_CATALOG;
  const ttsEngines = liveEngines.filter((e) => e.id !== 'rvc');
  const activeEngineId: EngineId = selectedEngine === 'rvc' ? 'cloud_neural' : selectedEngine;
  const activeEngineInfo =
    ttsEngines.find((e) => e.id === activeEngineId) ?? getEngineById(activeEngineId);

  const piperInstalledVoices = useMemo(
    () => voices.filter((v) => v.engine === 'piper' && !v.isDemoFixture),
    [voices]
  );

  // Merge catalog languages with any dynamically discovered Piper .onnx languages
  const supportedLangOptions = useMemo(() => {
    const knownMap = new Map<string, { code: string; name: string }>(
      SUPPORTED_LANGUAGES.map((l) => [l.code, l])
    );
    if (activeEngineInfo.id === 'piper' && discoveredLanguages.length > 0) {
      return discoveredLanguages.map((dl) => ({
        code: dl.code,
        name: knownMap.get(dl.code)?.name ?? dl.name,
        voiceCount: dl.voiceCount,
      }));
    }
    return activeEngineInfo.supportedLanguages.map((code) => ({
      code,
      name: knownMap.get(code)?.name ?? code.toUpperCase(),
      voiceCount: undefined as number | undefined,
    }));
  }, [activeEngineInfo.id, activeEngineInfo.supportedLanguages, discoveredLanguages]);

  // Keep selectedLanguage valid when discovered Piper languages change
  useEffect(() => {
    if (
      supportedLangOptions.length > 0 &&
      !supportedLangOptions.some((l) => l.code === selectedLanguage)
    ) {
      setSelectedLanguage(supportedLangOptions[0].code);
    }
  }, [supportedLangOptions, selectedLanguage, setSelectedLanguage]);

  const compatibleVoices = useMemo(
    () =>
      filterCompatibleVoices(
        voices,
        activeEngineInfo.id,
        selectedLanguage,
        genderFilter === 'all' ? undefined : genderFilter
      ),
    [voices, activeEngineInfo.id, selectedLanguage, genderFilter]
  );

  // Keep selectedVoiceId valid whenever engine, language, or gender filter changes
  useEffect(() => {
    if (compatibleVoices.length > 0 && !compatibleVoices.some((v) => v.id === selectedVoiceId)) {
      setSelectedVoiceId(compatibleVoices[0].id);
    }
  }, [compatibleVoices, selectedVoiceId, setSelectedVoiceId]);

  const effectiveVoiceId = compatibleVoices.some((v) => v.id === selectedVoiceId)
    ? selectedVoiceId
    : compatibleVoices[0]?.id ?? '';

  const stats = useMemo(() => countWordsAndChars(activeProject.scriptText), [activeProject.scriptText]);
  const enabledEffects = audioEffects.filter((e) => e.enabled);
  const supportedFormats: AudioFormat[] =
    activeEngineInfo.id === 'cloud_neural'
      ? ['wav']
      : health?.supportedExportFormats && health.supportedExportFormats.length > 0
        ? health.supportedExportFormats
        : ['wav'];
  const monitorUrl = ttsOutputUrl ?? (activeJob?.kind === 'tts' ? activeJob.outputUrl ?? null : null);
  const isPiperSelected = activeEngineInfo.id === 'piper';
  const piperRuntime = health?.piperRuntime;
  const isEngineReady =
    activeEngineInfo.id === 'cloud_neural'
      ? health?.cloudEngine === 'online'
      : isPiperSelected
        ? health?.pythonEngine === 'online' && Boolean(piperRuntime?.available) && piperInstalledVoices.length > 0
        : health?.pythonEngine === 'online' && activeEngineInfo.status === 'online';
  const emotionCompat = validateEmotionCompatibility(activeEngineInfo.id, emotionConfig);
  const isJobRunning = Boolean(activeJob && (activeJob.status === 'queued' || activeJob.status === 'processing'));

  const handleRescanVoices = async () => {
    setRescanning(true);
    try {
      await rescanVoices();
    } finally {
      setRescanning(false);
    }
  };

  const handleGenerate = async () => {
    if (!activeProject.scriptText.trim()) {
      pushNotice('error', 'Script Empty', 'Enter text in the script editor before generating audio.');
      return;
    }
    setSubmitting(true);
    try {
      await runTtsGeneration();
    } finally {
      setSubmitting(false);
    }
  };

  const handleVoicePreview = async () => {
    if (!effectiveVoiceId) {
      pushNotice(
        'warning',
        'No Compatible Voice Selected',
        'Select an available voice model or switch to VoiceForge Neural Cloud for instant voice previews.'
      );
      return;
    }
    setPreviewing(true);
    try {
      const sample = activeProject.scriptText.trim().slice(0, 140) || undefined;
      await previewVoice(effectiveVoiceId, activeEngineInfo.id, sample);
    } finally {
      setPreviewing(false);
    }
  };

  const handleSaveAsPreset = async () => {
    await savePreset({
      name: `${activeProject.name.slice(0, 40)} Preset`,
      category: 'Custom',
      description: `Saved from AI Voice Studio (${activeEngineInfo.name})`,
      engine: activeEngineInfo.id,
      voiceModel: effectiveVoiceId || `${activeEngineInfo.id}-default`,
      genderTransform: voiceControls.mode,
      pitch: voiceControls.pitchShift,
      formant: voiceControls.formantShift,
      speakingSpeed: voiceControls.speed,
      primaryEmotion: emotionConfig.primaryEmotion,
      emotionIntensity: emotionConfig.primaryIntensity,
      effects: enabledEffects.map((e) => ({ id: e.id, enabled: e.enabled, intensity: e.intensity })),
      tags: [activeEngineInfo.id, selectedLanguage],
    });
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F8FAFC]">AI Voice Studio — Text to Speech</h1>
          <p className="text-sm text-[#9CA3AF] mt-1">
            Multilingual neural synthesis workspace with engine-aware voice compatibility, expressive conditioning, and mastering export.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSaveAsPreset()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[#15181E] border border-[#262B36] text-[#E6E9F0] hover:bg-[#1B1F27] whitespace-nowrap"
          >
            <BookmarkPlus className="w-3.5 h-3.5 text-[#E59A3C]" />
            Save Preset
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('audio-editor')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[#15181E] border border-[#262B36] text-[#E6E9F0] hover:bg-[#1B1F27] whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            {monitorUrl ? 'Master in Audio Editor' : `Effects (${enabledEffects.length} active)`}
          </button>
        </div>
      </div>

      {/* Engine, Language, Gender & Voice Compatibility Bar */}
      <section aria-label="TTS Engine and Voice Configuration" className="studio-rack rounded-xl p-4 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          <div>
            <label htmlFor="tts-engine-select" className="block text-xs font-medium text-[#9CA3AF] mb-1">
              TTS Engine
            </label>
            <select
              id="tts-engine-select"
              value={activeEngineInfo.id}
              onChange={(e) => setSelectedEngine(e.target.value as EngineId)}
              className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
            >
              {ttsEngines.map((eng) => (
                <option key={eng.id} value={eng.id}>
                  {eng.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="tts-language-select" className="block text-xs font-medium text-[#9CA3AF] mb-1">
              Language ({supportedLangOptions.length} {isPiperSelected && discoveredLanguages.length > 0 ? 'discovered' : 'supported'})
            </label>
            <select
              id="tts-language-select"
              value={selectedLanguage}
              onChange={(e) => setSelectedLanguage(e.target.value)}
              className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
            >
              {supportedLangOptions.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.name} ({lang.code.toUpperCase()})
                  {lang.voiceCount !== undefined ? ` · ${lang.voiceCount}` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="tts-gender-filter" className="block text-xs font-medium text-[#9CA3AF] mb-1">
              Voice Gender Filter
            </label>
            <select
              id="tts-gender-filter"
              value={genderFilter}
              onChange={(e) => setGenderFilter(e.target.value as typeof genderFilter)}
              className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
            >
              <option value="all">All Compatible Voices</option>
              <option value="Male">Male</option>
              <option value="Female">Female</option>
              <option value="Character">Character</option>
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label htmlFor="tts-voice-select" className="block text-xs font-medium text-[#9CA3AF] whitespace-nowrap truncate">
                Voice Model
              </label>
              {isPiperSelected && (
                <button
                  type="button"
                  onClick={() => void handleRescanVoices()}
                  disabled={rescanning}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#E59A3C] hover:text-[#F0AA50] disabled:opacity-50 whitespace-nowrap shrink-0"
                  title="Rescan PIPER_MODELS_DIR for .onnx and .onnx.json voice models"
                >
                  <RefreshCw className={`w-3 h-3 ${rescanning ? 'animate-spin' : ''}`} />
                  {rescanning ? 'Scanning' : 'Rescan'}
                </button>
              )}
            </div>
            <div className="flex gap-1.5">
              <select
                id="tts-voice-select"
                value={effectiveVoiceId}
                onChange={(e) => setSelectedVoiceId(e.target.value)}
                disabled={compatibleVoices.length === 0}
                className="flex-1 min-w-0 bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC] disabled:opacity-50 focus:outline-none focus:border-[#E59A3C]"
              >
                {compatibleVoices.length === 0 ? (
                  <option value="">
                    {isEngineReady
                      ? 'No voice matches filter'
                      : isPiperSelected && health?.pythonEngine === 'online'
                        ? 'No .onnx models installed'
                        : demoMode
                          ? 'No demo voice for language'
                          : 'Local Python host offline'}
                  </option>
                ) : (
                  compatibleVoices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} {v.isDemoFixture ? '(Demo Fixture)' : ''}
                    </option>
                  ))
                )}
              </select>
              <button
                type="button"
                onClick={() => void handleVoicePreview()}
                disabled={previewing || compatibleVoices.length === 0}
                aria-label="Preview selected voice"
                title="Audition selected voice"
                className="px-2.5 rounded-lg bg-[#1B1F27] border border-[#262B36] text-[#E6E9F0] hover:bg-[#222732] disabled:opacity-40 shrink-0 flex items-center justify-center"
              >
                {previewing ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E59A3C]" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>

        {/* Engine Capability Truth Notice */}
        <div className="studio-well flex items-start gap-2.5 rounded-lg px-3 py-2.5 text-xs text-[#9CA3AF]">
          <AlertCircle className={`w-4 h-4 shrink-0 mt-0.5 ${isEngineReady ? 'text-emerald-400' : 'text-[#E59A3C]'}`} />
          <div className="space-y-0.5">
            <p className="text-[#E6E9F0] font-medium">
              {activeEngineInfo.name} ·{' '}
              {isEngineReady
                ? isPiperSelected
                  ? `Piper Online (${piperInstalledVoices.length} ONNX voice${piperInstalledVoices.length === 1 ? '' : 's'} · ${discoveredLanguages.length} lang${discoveredLanguages.length === 1 ? '' : 's'})`
                  : 'Engine Online'
                : isPiperSelected && health?.pythonEngine === 'online'
                  ? !piperRuntime?.available
                    ? 'Python Connected · Piper TTS Package Not Installed'
                    : 'Python Connected · 0 Piper .onnx Voices Discovered'
                  : 'Local Engine Offline'}{' '}
              · {activeEngineInfo.supportsNativeEmotion ? 'Native Expressive Conditioning' : 'Prosody Post-Adapter Mode'} · License:{' '}
              {activeEngineInfo.license}
            </p>
            <p>
              {isPiperSelected && health?.pythonEngine === 'online' && !isEngineReady
                ? !piperRuntime?.available
                  ? 'Install piper-tts (pip install piper-tts) or place the piper binary on PATH on your Python host to run real ONNX inference.'
                  : `Place official Piper .onnx + .onnx.json files inside ${piperModelsDir || 'python-voice-engine/models/piper'} and click Rescan Voices.`
                : activeEngineInfo.limitationsNote}
            </p>
          </div>
        </div>
      </section>

      {/* Multiline Script Editor */}
      <section aria-label="Script Editor" className="studio-rack rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="tts-script-editor" className="text-sm font-semibold text-[#F8FAFC]">
            Narration Script — {activeProject.name}
          </label>
          <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-[#9CA3AF]">
            <span data-testid="word-count">{stats.words} words</span>
            <span aria-hidden="true">·</span>
            <span data-testid="char-count">
              {stats.characters.toLocaleString()} / {MAX_SCRIPT_LENGTH.toLocaleString()} chars
            </span>
            <span aria-hidden="true">·</span>
            <span>Est. {stats.estimatedDurationSec}s</span>
          </div>
        </div>

        <textarea
          id="tts-script-editor"
          rows={7}
          maxLength={MAX_SCRIPT_LENGTH}
          value={activeProject.scriptText}
          onChange={(e) => updateActiveProjectScript(e.target.value)}
          placeholder="Type or paste narration script here. Punctuation, ellipses, and paragraph breaks guide pause pacing..."
          className="w-full bg-[#0B0D11] border border-[#262B36] rounded-lg p-3.5 text-sm leading-relaxed text-[#F8FAFC] placeholder:text-[#6B7280] focus:outline-none focus:border-[#E59A3C] resize-y"
        />

        {/* Inline Quick Controls Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-[#262B36]">
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <label htmlFor="tts-speed" className="text-[#9CA3AF]">Speaking Speed</label>
              <span className="font-mono tabular-nums text-[#F8FAFC]">{voiceControls.speed.toFixed(2)}x</span>
            </div>
            <input
              id="tts-speed"
              type="range"
              min={0.5}
              max={2.0}
              step={0.02}
              value={voiceControls.speed}
              onChange={(e) => updateVoiceControl('speed', Number(e.target.value))}
              className="w-full"
            />
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <label htmlFor="tts-pitch" className="text-[#9CA3AF]">Pitch Control</label>
              <span className="font-mono tabular-nums text-[#F8FAFC]">
                {voiceControls.pitchShift > 0 ? `+${voiceControls.pitchShift}` : voiceControls.pitchShift} st
              </span>
            </div>
            <input
              id="tts-pitch"
              type="range"
              min={-12}
              max={12}
              step={0.5}
              value={voiceControls.pitchShift}
              onChange={(e) => updateVoiceControl('pitchShift', Number(e.target.value))}
              className="w-full"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="tts-emotion" className="block text-xs text-[#9CA3AF]">
                Emotion ({emotionConfig.primaryIntensity}%)
              </label>
              {!emotionCompat.compatible && (
                <span className="text-[10px] font-mono text-amber-400">Unsupported</span>
              )}
            </div>
            <select
              id="tts-emotion"
              value={emotionConfig.primaryEmotion}
              disabled={!emotionCompat.compatible}
              onChange={(e) => updateEmotionConfig({ primaryEmotion: e.target.value })}
              className="w-full bg-[#0E1014] border border-[#262B36] rounded-md px-2.5 py-1.5 text-xs text-[#F8FAFC] disabled:opacity-50 focus:outline-none focus:border-[#E59A3C]"
            >
              {EMOTION_CATALOG.map((em) => (
                <option key={em.id} value={em.id}>
                  {em.label} ({em.category})
                </option>
              ))}
            </select>
            {!emotionCompat.compatible && (
              <p className="text-[11px] text-amber-300/90 leading-snug">
                {activeEngineInfo.name} does not generate natural emotions.{' '}
                <button
                  type="button"
                  onClick={() => setSelectedEngine('cloud_neural')}
                  className="underline text-[#E59A3C] hover:text-[#F0AA50]"
                >
                  Use Expressive Engine
                </button>
              </p>
            )}
          </div>

          <div className="space-y-1">
            <label htmlFor="tts-transform-mode" className="block text-xs text-[#9CA3AF]">
              Voice Transformation
            </label>
            <select
              id="tts-transform-mode"
              value={voiceControls.mode}
              onChange={(e) => updateVoiceControl('mode', e.target.value as GenderTransformMode)}
              className="w-full bg-[#0E1014] border border-[#262B36] rounded-md px-2.5 py-1.5 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
            >
              {GENDER_TRANSFORM_MODES.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Live Generation Progress Bar (shown for real async Piper / backend jobs) */}
        {isJobRunning && activeJob && (
          <div
            role="status"
            aria-live="polite"
            className="studio-well rounded-lg px-3.5 py-2.5 space-y-1.5 border border-[#E59A3C]/30"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[#E6E9F0] font-medium flex items-center gap-2 min-w-0">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E59A3C] shrink-0" />
                <span className="truncate">{activeJob.stage || 'Synthesizing audio...'}</span>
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

        {/* Action & Export Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#262B36]">
          <div className="flex flex-wrap items-center gap-3 text-xs text-[#9CA3AF]">
            <label htmlFor="tts-export-format" className="sr-only">
              Export format
            </label>
            <select
              id="tts-export-format"
              value={supportedFormats.includes(exportConfig.format) ? exportConfig.format : supportedFormats[0]}
              onChange={(e) => updateExportConfig({ format: e.target.value as typeof exportConfig.format })}
              className="bg-[#0E1014] border border-[#262B36] rounded-lg px-2.5 py-1.5 text-xs font-mono text-[#F8FAFC]"
            >
              {supportedFormats.map((fmt) => (
                <option key={fmt} value={fmt}>
                  {fmt.toUpperCase()}
                </option>
              ))}
            </select>
            <span className="font-mono tabular-nums">
              {exportConfig.sampleRate / 1000} kHz · {exportConfig.bitDepth}-bit · {exportConfig.channels}
            </span>
            <span>·</span>
            <span>
              {isPiperSelected && health?.pythonEngine === 'online' && !piperRuntime?.ffmpegAvailable
                ? 'WAV native (install FFmpeg for MP3)'
                : exportConfig.loudnessNormalization
                  ? `${exportConfig.targetLufs} LUFS`
                  : 'Raw gain'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {isJobRunning && (
              <button
                type="button"
                onClick={() => void cancelActiveJob()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-red-500/15 border border-red-500/40 text-red-300 hover:bg-red-500/25 transition-colors whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5" />
                Stop Processing
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleGenerate()}
              disabled={submitting || isJobRunning}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {submitting || isJobRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              {submitting || isJobRunning ? 'Synthesizing Audio...' : 'Generate Audio'}
            </button>
          </div>
        </div>
      </section>

      {/* Real WaveSurfer Preview Player */}
      <WaveformPlayer
        sourceUrl={monitorUrl}
        title="Synthesized Output Monitor"
        subtitle={
          monitorUrl
            ? `${activeEngineInfo.name} · Synthesized ${ttsOutputFormat.toUpperCase()} ready for playback & download`
            : isEngineReady
              ? `${activeEngineInfo.name} ready · Click Generate Audio to synthesize`
              : isPiperSelected && health?.pythonEngine === 'online'
                ? 'Piper TTS requires installed .onnx + .onnx.json voice models'
                : 'Selected local engine offline'
        }
        downloadFileName={`${activeProject.id}.${ttsOutputFormat}`}
        emptyMessage={
          isEngineReady
            ? `No synthesized audio yet. Edit your script above and click Generate Audio to render a real ${exportConfig.format.toUpperCase()} take.`
            : isPiperSelected && health?.pythonEngine === 'online'
              ? `Python FastAPI is connected, but no Piper ONNX voice models are ready yet. Place .onnx + .onnx.json files in ${piperModelsDir || 'models/piper'} and click Rescan Voices.`
              : 'Selected local Python engine is offline. Switch to VoiceForge Neural Cloud or connect your local Python FastAPI Piper server.'
        }
      />
    </div>
  );
}
