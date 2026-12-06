import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext';
import { EMOTION_CATALOG } from '../shared/catalog';
import {
  buildExpressiveStyleDirective,
  computeTransitionEnvelope,
  getCoreEmotions,
  getEmotionDefinition,
  listAllEmotionAdapters,
  validateEmotionCompatibility,
} from '../shared/emotionEngine';
import { WaveformPlayer } from '../components/WaveformPlayer';
import type { EmotionCategory, EmotionConfig, EngineId } from '../shared/types';

type PaletteTab = 'Core 11' | EmotionCategory;
const PALETTE_TABS: PaletteTab[] = ['Core 11', 'Positive', 'Negative', 'Cinematic', 'Professional', 'Other'];

export function EmotionStudioPage() {
  const {
    activeProject,
    selectedEngine,
    setSelectedEngine,
    engines,
    emotionConfig,
    updateEmotionConfig,
    updateProsody,
    resyncEmotionProsody,
    resetEmotionConfig,
    emotionOutputUrl,
    lastEmotionStyleUsed,
    runEmotionProcessing,
    setActiveNav,
    health,
    voiceControls,
  } = useStudio();

  const [activeTab, setActiveTab] = useState<PaletteTab>('Core 11');
  const [applying, setApplying] = useState(false);
  const [auditionText, setAuditionText] = useState(
    'Hold the signal steady. Every breath carries the weight of the story we are about to tell.'
  );

  const adapters = useMemo(() => listAllEmotionAdapters({ health, engines }), [health, engines]);
  const activeAdapter = adapters.find((a) => a.engineId === selectedEngine) ?? adapters[0];
  const compatibility = useMemo(
    () => validateEmotionCompatibility(selectedEngine, emotionConfig),
    [selectedEngine, emotionConfig]
  );

  const coreEmotions = useMemo(() => getCoreEmotions(), []);
  const displayedEmotions = useMemo(
    () => (activeTab === 'Core 11' ? coreEmotions : EMOTION_CATALOG.filter((e) => e.category === activeTab)),
    [activeTab, coreEmotions]
  );

  const primaryDef = getEmotionDefinition(emotionConfig.primaryEmotion);
  const secondaryDef = getEmotionDefinition(emotionConfig.secondaryEmotion);
  const hasSecondaryBlend =
    Boolean(secondaryDef && secondaryDef.id !== primaryDef?.id && emotionConfig.emotionBlend > 0 && emotionConfig.secondaryIntensity > 0);

  const liveDirective = useMemo(
    () =>
      buildExpressiveStyleDirective({
        primaryEmotion: emotionConfig.primaryEmotion,
        secondaryEmotion: emotionConfig.secondaryEmotion,
        primaryIntensity: emotionConfig.primaryIntensity,
        secondaryIntensity: emotionConfig.secondaryIntensity,
        emotionBlend: emotionConfig.emotionBlend,
        transitionCurve: emotionConfig.transitionCurve,
        consistency: emotionConfig.consistency,
        prosody: emotionConfig.prosody,
        pitchShift: voiceControls.pitchShift,
        warmth: voiceControls.warmth,
        breathiness: voiceControls.breathiness,
        vocalRoughness: voiceControls.vocalRoughness,
      }),
    [emotionConfig, voiceControls.pitchShift, voiceControls.warmth, voiceControls.breathiness, voiceControls.vocalRoughness]
  );

  const canAuditionWithSelected = compatibility.compatible && activeAdapter.available;

  const handleSwapEmotions = () => {
    updateEmotionConfig({
      primaryEmotion: emotionConfig.secondaryEmotion || emotionConfig.primaryEmotion,
      secondaryEmotion: emotionConfig.primaryEmotion,
      primaryIntensity: emotionConfig.secondaryIntensity || emotionConfig.primaryIntensity,
      secondaryIntensity: emotionConfig.primaryIntensity,
    });
  };

  const handleClearSecondary = () => {
    updateEmotionConfig({
      secondaryEmotion: emotionConfig.primaryEmotion,
      secondaryIntensity: 0,
      emotionBlend: 0,
    });
  };

  const handleDispatchEmotion = async () => {
    setApplying(true);
    try {
      const sample = auditionText.trim() || activeProject.scriptText.slice(0, 260);
      await runEmotionProcessing(sample, selectedEngine);
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F8FAFC]">Advanced Emotion Engine</h1>
          <p className="text-sm text-[#9CA3AF] mt-1">
            Core studio emotions, primary &amp; secondary emotion blending, prosody shaping, expressive model adapters, and honest compatibility validation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={resetEmotionConfig}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[#15181E] border border-[#262B36] text-[#E6E9F0] hover:bg-[#1B1F27] whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Defaults
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('voice-studio')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#343B4A] text-[#F8FAFC] hover:bg-[#222732] whitespace-nowrap"
          >
            Use in Voice Studio <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Expressive Model Adapter & Honest Compatibility Validation */}
      <section aria-label="Expressive Model Adapter Compatibility" className="studio-rack rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#F8FAFC]">Expressive Model Adapters &amp; Compatibility</h2>
            <p className="text-xs text-[#9CA3AF] mt-0.5">
              VoiceForge validates whether the selected synthesis model genuinely generates natural emotions and never fakes emotion on neutral TTS models.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="emotion-engine-select" className="text-xs text-[#9CA3AF] whitespace-nowrap">
              Target Engine
            </label>
            <select
              id="emotion-engine-select"
              value={selectedEngine}
              onChange={(e) => setSelectedEngine(e.target.value as EngineId)}
              className="bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-1.5 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
            >
              {adapters.map((adapter) => (
                <option key={adapter.engineId} value={adapter.engineId}>
                  {adapter.engineName} {adapter.supportsNaturalEmotion ? '(Expressive)' : '(No Natural Emotion)'}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Active Engine Compatibility Verdict Banner */}
        {compatibility.compatible ? (
          <div
            role="status"
            className="studio-well rounded-lg px-3.5 py-3 flex flex-wrap items-start justify-between gap-3 border border-emerald-500/25"
          >
            <div className="flex items-start gap-2.5 text-xs">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="text-[#F8FAFC] font-medium">
                  {activeAdapter.adapterName} ·{' '}
                  <span className={activeAdapter.available ? 'text-emerald-400' : 'text-amber-300'}>
                    {activeAdapter.available ? 'Native Expressive Ready' : 'Expressive Compatible (Local Host Offline / Uninstalled)'}
                  </span>
                </p>
                <p className="text-[#9CA3AF]">{activeAdapter.summary}</p>
              </div>
            </div>
            {!activeAdapter.available && health?.cloudEngine === 'online' && (
              <button
                type="button"
                onClick={() => setSelectedEngine('cloud_neural')}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#343B4A] text-[#F8FAFC] hover:bg-[#222732] whitespace-nowrap"
              >
                Switch to Cloud Neural
              </button>
            )}
          </div>
        ) : (
          <div
            role="alert"
            className="rounded-lg px-3.5 py-3 flex flex-wrap items-start justify-between gap-3 bg-amber-500/10 border border-amber-500/35"
          >
            <div className="flex items-start gap-2.5 text-xs max-w-3xl">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-amber-200 font-semibold">
                  Natural Emotions Unsupported — {activeAdapter.engineName}
                </p>
                <p className="text-amber-100/85 leading-relaxed">{compatibility.reason}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedEngine('cloud_neural')}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50] whitespace-nowrap shrink-0"
            >
              Switch to Expressive Engine
            </button>
          </div>
        )}

        {/* 5-Engine Adapter Capability Matrix */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {adapters.map((adapter) => {
            const isSelected = adapter.engineId === selectedEngine;
            return (
              <button
                key={adapter.engineId}
                type="button"
                onClick={() => setSelectedEngine(adapter.engineId)}
                className={`text-left rounded-lg border p-3 transition-colors space-y-1.5 ${
                  isSelected
                    ? 'bg-[#1A1F29] border-[#E59A3C]'
                    : 'bg-[#0E1014] border-[#262B36] hover:border-[#343B4A]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-semibold text-[#F8FAFC] truncate">
                    {adapter.engineId === 'cloud_neural'
                      ? 'Cloud Neural'
                      : adapter.engineId === 'xtts'
                        ? 'XTTS v2'
                        : adapter.engineId === 'openvoice'
                          ? 'OpenVoice v2'
                          : adapter.engineId === 'piper'
                            ? 'Piper ONNX'
                            : 'RVC v2'}
                  </span>
                  <span
                    className={`text-[10px] font-mono ${
                      adapter.supportsNaturalEmotion
                        ? adapter.available
                          ? 'text-emerald-400'
                          : 'text-[#9CA3AF]'
                        : 'text-amber-400'
                    }`}
                  >
                    {adapter.supportsNaturalEmotion
                      ? adapter.available
                        ? 'Online'
                        : 'Offline'
                      : 'Unsupported'}
                  </span>
                </div>
                <p className="text-[11px] text-[#9CA3AF] leading-snug">
                  {adapter.supportsNaturalEmotion
                    ? 'Native natural emotions & blending'
                    : adapter.supportLevel === 'source_preserved_only'
                      ? 'Preserves source audio emotion only'
                      : 'Neutral TTS — no natural emotion'}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Core 11 + Extended 41 Emotion Palette */}
      <section aria-label="Emotion Library" className="studio-rack rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Emotion category filter"
            className="flex flex-wrap items-center gap-1 p-1 bg-[#0B0D11] border border-[#262B36] rounded-lg"
          >
            {PALETTE_TABS.map((tab) => (
              <button
                key={tab}
                role="tab"
                type="button"
                aria-selected={activeTab === tab}
                onClick={() => setActiveTab(tab)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  activeTab === tab
                    ? 'bg-[#222732] text-[#E59A3C]'
                    : 'text-[#9CA3AF] hover:text-[#F8FAFC]'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#9CA3AF]">
            <span>
              Primary: <strong className="text-[#E59A3C]">{primaryDef?.label ?? emotionConfig.primaryEmotion}</strong> ({emotionConfig.primaryIntensity}%)
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Secondary:{' '}
              <strong className="text-[#38BDF8]">
                {hasSecondaryBlend ? secondaryDef?.label : 'None'}
              </strong>
              {hasSecondaryBlend ? ` (${emotionConfig.emotionBlend}% blend)` : ''}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
          {displayedEmotions.map((emo) => {
            const isPrimary = primaryDef?.id === emo.id;
            const isSecondary = hasSecondaryBlend && secondaryDef?.id === emo.id;
            return (
              <div
                key={emo.id}
                className={`rounded-lg border p-3 transition-colors flex flex-col justify-between gap-2 ${
                  isPrimary
                    ? 'bg-[#E59A3C]/12 border-[#E59A3C]'
                    : isSecondary
                      ? 'bg-[#38BDF8]/10 border-[#38BDF8]/60'
                      : 'bg-[#0E1014] border-[#262B36]'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold text-[#F8FAFC] leading-snug">{emo.label}</span>
                    <span className="text-[11px] font-mono tabular-nums text-[#6B7280] shrink-0 whitespace-nowrap">
                      {emo.prosodyDefaults.speakingRate}x · E{emo.prosodyDefaults.vocalEnergy}
                    </span>
                  </div>
                  {emo.description && (
                    <p className="text-[11px] text-[#9CA3AF] leading-snug">{emo.description}</p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    aria-label={`Set ${emo.label} as primary emotion`}
                    onClick={() => updateEmotionConfig({ primaryEmotion: emo.id })}
                    className={`flex-1 py-1 rounded text-[11px] font-medium transition-colors ${
                      isPrimary
                        ? 'bg-[#E59A3C] text-[#0E1014]'
                        : 'bg-[#1B1F27] text-[#9CA3AF] hover:text-[#F8FAFC]'
                    }`}
                  >
                    Primary
                  </button>
                  <button
                    type="button"
                    aria-label={`Set ${emo.label} as secondary blend emotion`}
                    onClick={() =>
                      updateEmotionConfig({
                        secondaryEmotion: emo.id,
                        secondaryIntensity: Math.max(60, emotionConfig.secondaryIntensity),
                        emotionBlend: Math.max(40, emotionConfig.emotionBlend),
                      })
                    }
                    className={`flex-1 py-1 rounded text-[11px] font-medium transition-colors ${
                      isSecondary
                        ? 'bg-[#38BDF8] text-[#0E1014]'
                        : 'bg-[#1B1F27] text-[#9CA3AF] hover:text-[#F8FAFC]'
                    }`}
                  >
                    Blend
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Blending, Transition Curve Visualization & Prosody Control Deck */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section aria-label="Emotion Blending and Intensity Controls" className="studio-rack rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#F8FAFC]">Primary &amp; Secondary Emotion Blending</h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleSwapEmotions}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#15181E] border border-[#262B36] text-[#E6E9F0] hover:bg-[#1B1F27]"
                title="Swap primary and secondary emotions"
              >
                <ArrowLeftRight className="w-3 h-3" />
                Swap
              </button>
              <button
                type="button"
                onClick={handleClearSecondary}
                disabled={!hasSecondaryBlend}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#15181E] border border-[#262B36] text-[#9CA3AF] hover:text-[#F8FAFC] disabled:opacity-40"
                title="Remove secondary emotion blend"
              >
                <X className="w-3 h-3" />
                Clear Blend
              </button>
            </div>
          </div>

          {/* Direct Primary & Secondary Dropdowns for Fast Selection */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="primary-emotion-select" className="block text-xs text-[#9CA3AF] mb-1">
                Primary Emotion
              </label>
              <select
                id="primary-emotion-select"
                value={primaryDef?.id ?? emotionConfig.primaryEmotion}
                onChange={(e) => updateEmotionConfig({ primaryEmotion: e.target.value })}
                className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
              >
                {EMOTION_CATALOG.map((em) => (
                  <option key={em.id} value={em.id}>
                    {em.label} ({em.category})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="secondary-emotion-select" className="block text-xs text-[#9CA3AF] mb-1">
                Secondary Emotion (Blend)
              </label>
              <select
                id="secondary-emotion-select"
                value={secondaryDef?.id ?? emotionConfig.secondaryEmotion}
                onChange={(e) =>
                  updateEmotionConfig({
                    secondaryEmotion: e.target.value,
                    secondaryIntensity: emotionConfig.secondaryIntensity > 0 ? emotionConfig.secondaryIntensity : 45,
                    emotionBlend: emotionConfig.emotionBlend > 0 ? emotionConfig.emotionBlend : 30,
                  })
                }
                className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]"
              >
                {EMOTION_CATALOG.map((em) => (
                  <option key={em.id} value={em.id}>
                    {em.label} ({em.category})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-3.5">
            <SliderRow
              id="emo-primary-int"
              label="Primary Emotion Intensity"
              value={emotionConfig.primaryIntensity}
              min={0}
              max={100}
              step={1}
              unit="%"
              onChange={(v) => updateEmotionConfig({ primaryIntensity: v })}
            />
            <SliderRow
              id="emo-secondary-int"
              label="Secondary Emotion Intensity"
              value={emotionConfig.secondaryIntensity}
              min={0}
              max={100}
              step={1}
              unit="%"
              onChange={(v) => updateEmotionConfig({ secondaryIntensity: v })}
            />
            <SliderRow
              id="emo-blend"
              label="Emotion Blend Ratio"
              value={emotionConfig.emotionBlend}
              min={0}
              max={100}
              step={1}
              unit="%"
              onChange={(v) => updateEmotionConfig({ emotionBlend: v })}
            />
            <SliderRow
              id="emo-consistency"
              label="Emotion Consistency (Long-Form Stability)"
              value={emotionConfig.consistency}
              min={0}
              max={100}
              step={1}
              unit="%"
              onChange={(v) => updateEmotionConfig({ consistency: v })}
            />

            <div>
              <label htmlFor="emo-transition" className="block text-xs text-[#9CA3AF] mb-1.5">
                Emotion Transition Curve
              </label>
              <select
                id="emo-transition"
                value={emotionConfig.transitionCurve}
                onChange={(e) =>
                  updateEmotionConfig({
                    transitionCurve: e.target.value as EmotionConfig['transitionCurve'],
                  })
                }
                className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
              >
                <option value="smooth">Smooth S-Curve (Natural Delivery)</option>
                <option value="linear">Linear Crossfade</option>
                <option value="dramatic">Dramatic Swell (Cinematic)</option>
                <option value="stepped">Stepped Per-Sentence Shift</option>
              </select>
            </div>

            <TransitionCurvePreview config={emotionConfig} />
          </div>
        </section>

        <section aria-label="Prosody Controls and Audition" className="studio-rack rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#F8FAFC]">Prosody Controls &amp; Expressive Audition</h2>
            <button
              type="button"
              onClick={resyncEmotionProsody}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#15181E] border border-[#262B36] text-[#9CA3AF] hover:text-[#F8FAFC]"
              title="Recalculate prosody sliders from primary and secondary emotion blend"
            >
              <RefreshCw className="w-3 h-3" />
              Sync from Blend
            </button>
          </div>

          <div className="space-y-3.5">
            <SliderRow
              id="prosody-pitch"
              label="Pitch Contour Modulation"
              value={emotionConfig.prosody.pitchContour}
              min={-50}
              max={50}
              step={1}
              unit="%"
              onChange={(v) => updateProsody({ pitchContour: v })}
            />
            <SliderRow
              id="prosody-rate"
              label="Speaking Rate"
              value={emotionConfig.prosody.speakingRate}
              min={0.5}
              max={1.8}
              step={0.02}
              unit="x"
              onChange={(v) => updateProsody({ speakingRate: v })}
            />
            <SliderRow
              id="prosody-energy"
              label="Vocal Energy"
              value={emotionConfig.prosody.vocalEnergy}
              min={0}
              max={100}
              step={1}
              unit="%"
              onChange={(v) => updateProsody({ vocalEnergy: v })}
            />
            <SliderRow
              id="prosody-pauses"
              label="Dramatic Pause Density"
              value={emotionConfig.prosody.pauseDensity}
              min={0}
              max={100}
              step={1}
              unit="%"
              onChange={(v) => updateProsody({ pauseDensity: v })}
            />
            <SliderRow
              id="prosody-intonation"
              label="Intonation Variance"
              value={emotionConfig.prosody.intonationVariance}
              min={0}
              max={100}
              step={1}
              unit="%"
              onChange={(v) => updateProsody({ intonationVariance: v })}
            />
            <SliderRow
              id="prosody-emphasis"
              label="Word Emphasis"
              value={emotionConfig.prosody.wordEmphasis}
              min={0}
              max={100}
              step={1}
              unit="%"
              onChange={(v) => updateProsody({ wordEmphasis: v })}
            />
          </div>

          {/* Live Expressive Conditioning Preview */}
          <div className="studio-well rounded-lg p-3 space-y-1">
            <div className="flex items-center justify-between text-[11px] font-mono text-[#9CA3AF]">
              <span>Expressive Adapter Conditioning</span>
              <span className={compatibility.compatible ? 'text-emerald-400' : 'text-amber-400'}>
                {compatibility.compatible ? activeAdapter.engineId.toUpperCase() : 'BLOCKED (UNSUPPORTED)'}
              </span>
            </div>
            {compatibility.compatible ? (
              <p data-testid="expressive-directive-preview" className="text-xs text-[#E6E9F0] leading-relaxed">
                {liveDirective}
              </p>
            ) : (
              <p data-testid="expressive-directive-preview" className="text-xs text-amber-300 leading-relaxed flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Conditioning disabled for {activeAdapter.engineName}. Unsupported TTS/VC models do not receive fake emotion labels.
                </span>
              </p>
            )}
          </div>

          <div className="pt-3 border-t border-[#262B36] space-y-2.5">
            <label htmlFor="emotion-audition-line" className="block text-xs text-[#9CA3AF]">
              Audition Script Line (Hear Blended Emotion Delivery)
            </label>
            <textarea
              id="emotion-audition-line"
              rows={2}
              value={auditionText}
              onChange={(e) => setAuditionText(e.target.value)}
              className="w-full bg-[#0B0D11] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C] resize-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-[#9CA3AF]">
                {!compatibility.compatible
                  ? 'Select Cloud Neural, XTTS v2, or OpenVoice v2 to audition natural emotions.'
                  : !activeAdapter.available
                    ? `${activeAdapter.engineName} is currently offline.`
                    : `Ready via ${activeAdapter.adapterName}`}
              </span>
              <button
                type="button"
                onClick={() => void handleDispatchEmotion()}
                disabled={applying || !compatibility.compatible}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50] disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
              >
                {applying ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : !compatibility.compatible ? (
                  <AlertCircle className="w-3.5 h-3.5" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                {applying
                  ? 'Synthesizing Emotion Audition...'
                  : !compatibility.compatible
                    ? 'Unsupported by Selected Model'
                    : 'Audition Blended Emotion'}
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Live Emotion Audition Waveform Monitor */}
      <WaveformPlayer
        sourceUrl={emotionOutputUrl}
        title="Emotion Audition Monitor"
        subtitle={
          emotionOutputUrl
            ? lastEmotionStyleUsed ||
              `${primaryDef?.label ?? emotionConfig.primaryEmotion}${hasSecondaryBlend ? ` + ${secondaryDef?.label} (${emotionConfig.emotionBlend}% blend)` : ''}`
            : canAuditionWithSelected
              ? 'Click Audition Blended Emotion to render a real expressive take'
              : compatibility.compatible
                ? `Connect ${activeAdapter.engineName} or switch to VoiceForge Neural Cloud to audition`
                : `${activeAdapter.engineName} does not support natural emotions — switch to an expressive engine`
        }
        downloadFileName={`emotion-${primaryDef?.id ?? emotionConfig.primaryEmotion}.wav`}
        emptyMessage="No emotion audition rendered yet. Select Primary + Blend emotions above with an expressive model and click Audition Blended Emotion."
      />
    </div>
  );
}

function TransitionCurvePreview({ config }: { config: EmotionConfig }) {
  const points = useMemo(() => computeTransitionEnvelope(config, 13), [config]);

  const toPolyline = (getter: (pt: (typeof points)[number]) => number) =>
    points
      .map((pt) => {
        const x = Math.round(8 + pt.t * 224);
        const y = Math.round(54 - (getter(pt) / 100) * 42);
        return `${x},${y}`;
      })
      .join(' ');

  return (
    <div className="studio-well rounded-lg p-3 space-y-1.5">
      <div className="flex items-center justify-between text-[11px] font-mono text-[#9CA3AF]">
        <span>Envelope Preview ({config.transitionCurve})</span>
        <span className="tabular-nums">
          <span className="text-[#E59A3C]">P:{config.primaryIntensity}%</span> ·{' '}
          <span className="text-[#38BDF8]">S:{config.secondaryIntensity}%</span> ·{' '}
          <span className="text-emerald-400">B:{config.emotionBlend}%</span>
        </span>
      </div>
      <svg
        viewBox="0 0 240 62"
        className="w-full h-14 overflow-visible"
        aria-label={`Emotion ${config.transitionCurve} transition curve preview`}
      >
        <line x1="8" y1="33" x2="232" y2="33" stroke="#1E2330" strokeDasharray="3 3" strokeWidth="1" />
        <polyline
          points={toPolyline((p) => p.combinedEnergy)}
          fill="none"
          stroke="#10B981"
          strokeWidth="1.5"
          strokeDasharray="3 3"
          opacity="0.7"
        />
        <polyline
          points={toPolyline((p) => p.secondaryLevel)}
          fill="none"
          stroke="#38BDF8"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.9"
        />
        <polyline
          points={toPolyline((p) => p.primaryLevel)}
          fill="none"
          stroke="#E59A3C"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

function SliderRow({
  id,
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <label htmlFor={id} className="text-[#9CA3AF]">
          {label}
        </label>
        <span className="font-mono tabular-nums text-[#F8FAFC]">
          {value > 0 && min < 0 ? `+${value}` : value}
          {unit}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full"
      />
    </div>
  );
}
