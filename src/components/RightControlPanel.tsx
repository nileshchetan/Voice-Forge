import React, { useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw, AlertCircle, X } from 'lucide-react';
import { useStudio } from '../context/StudioContext';
import { EMOTION_CATALOG, GENDER_TRANSFORM_MODES } from '../shared/catalog';
import { filterCompatibleVoices, isGenderModeCompatibleWithEngine } from '../shared/validation';
import { getEmotionDefinition, validateEmotionCompatibility } from '../shared/emotionEngine';
import type { GenderTransformMode } from '../shared/types';

interface RightControlPanelProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function RightControlPanel({ mobileOpen, onCloseMobile }: RightControlPanelProps) {
  const {
    selectedEngine,
    selectedLanguage,
    selectedVoiceId,
    setSelectedVoiceId,
    voices,
    voiceControls,
    updateVoiceControl,
    resetVoiceControls,
    emotionConfig,
    updateEmotionConfig,
    audioEffects,
    toggleEffect,
    setEffectIntensity,
    health,
    demoMode,
  } = useStudio();

  const [advancedOpen, setAdvancedOpen] = useState(false);

  const compatibleVoices = filterCompatibleVoices(voices, selectedEngine, selectedLanguage);
  const allEngineVoices = filterCompatibleVoices(voices, selectedEngine);
  const displayVoices = compatibleVoices.length > 0 ? compatibleVoices : allEngineVoices;
  const genderCompat = isGenderModeCompatibleWithEngine(voiceControls.mode, selectedEngine);
  const emotionCompat = validateEmotionCompatibility(selectedEngine, emotionConfig);
  const secondaryEmoDef = getEmotionDefinition(emotionConfig.secondaryEmotion);

  const panelBody = (
    <div className="flex flex-col h-full bg-[#11141A] border-l border-[#252B37] w-[292px]">
      <div className="h-14 px-4 flex items-center justify-between border-b border-[#252B37] shrink-0">
        <div>
          <h2 className="text-sm font-semibold text-[#F8FAFC]">Voice Inspector</h2>
          <p className="text-[11px] text-[#9CA3AF]">Real-time synthesis &amp; DSP parameters</p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={resetVoiceControls}
            aria-label="Reset voice controls"
            title="Reset controls"
            className="p-1.5 rounded-md text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#1B1F27]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close inspector panel"
            className="xl:hidden p-1.5 rounded-md text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#1B1F27]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Voice Selection */}
        <div className="space-y-2">
          <label htmlFor="inspector-voice" className="block text-xs font-medium text-[#E6E9F0]">
            Voice Model ({selectedEngine === 'cloud_neural' ? 'CLOUD NEURAL' : selectedEngine.toUpperCase()})
          </label>
          {displayVoices.length > 0 ? (
            <select
              id="inspector-voice"
              value={displayVoices.some((v) => v.id === selectedVoiceId) ? selectedVoiceId : displayVoices[0].id}
              onChange={(e) => setSelectedVoiceId(e.target.value)}
              className="w-full bg-[#0C0E12] border border-[#252B37] rounded-lg px-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
            >
              {displayVoices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} · {v.languageName} {v.isDemoFixture ? '(Demo Fixture)' : ''}
                </option>
              ))}
            </select>
          ) : (
            <div className="bg-[#0C0E12] border border-[#252B37] rounded-lg px-3 py-2.5 text-xs text-[#9CA3AF] leading-relaxed">
              {selectedEngine !== 'cloud_neural' && health?.pythonEngine !== 'online'
                ? `Local ${selectedEngine.toUpperCase()} host offline. Switch to VoiceForge Neural Cloud or connect your Python GPU server.`
                : demoMode
                  ? `No voice matches ${selectedEngine} + ${selectedLanguage}.`
                  : 'No installed voice matches this engine & language.'}
            </div>
          )}
        </div>

        {/* Gender Transformation */}
        <div className="space-y-2 pt-3 border-t border-[#262B36]">
          <label htmlFor="inspector-gender" className="block text-xs font-medium text-[#E6E9F0]">
            Gender &amp; Age Transformation
          </label>
          <select
            id="inspector-gender"
            value={voiceControls.mode}
            onChange={(e) => {
              const mode = e.target.value as GenderTransformMode;
              const def = GENDER_TRANSFORM_MODES.find((m) => m.id === mode);
              updateVoiceControl('mode', mode);
              if (def) {
                updateVoiceControl('pitchShift', def.recommendedPitch);
                updateVoiceControl('formantShift', def.recommendedFormant);
                updateVoiceControl('voiceThickness', def.recommendedThickness);
              }
            }}
            className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
          >
            {GENDER_TRANSFORM_MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>

          {!genderCompat.compatible && (
            <div className="flex items-start gap-2 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2.5 text-[11px] text-amber-300 leading-relaxed">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{genderCompat.reason}</span>
            </div>
          )}
        </div>

        {/* Core Acoustic Faders */}
        <div className="space-y-3.5 pt-3 border-t border-[#262B36]">
          <p className="text-xs font-medium text-[#E6E9F0]">Acoustic Shaping</p>

          <ControlSlider
            id="insp-pitch"
            label="Pitch Shift"
            value={voiceControls.pitchShift}
            min={-12}
            max={12}
            step={0.5}
            unit=" st"
            onChange={(val) => updateVoiceControl('pitchShift', val)}
          />
          <ControlSlider
            id="insp-formant"
            label="Formant Shift"
            value={voiceControls.formantShift}
            min={-10}
            max={10}
            step={0.2}
            unit=""
            onChange={(val) => updateVoiceControl('formantShift', val)}
          />
          <ControlSlider
            id="insp-thickness"
            label="Voice Thickness"
            value={voiceControls.voiceThickness}
            min={-100}
            max={100}
            step={1}
            unit="%"
            onChange={(val) => updateVoiceControl('voiceThickness', val)}
          />
          <ControlSlider
            id="insp-speed"
            label="Speaking Speed"
            value={voiceControls.speed}
            min={0.5}
            max={2.0}
            step={0.02}
            unit="x"
            onChange={(val) => updateVoiceControl('speed', val)}
          />
        </div>

        {/* Emotion Quick Control */}
        <div className="space-y-3 pt-3 border-t border-[#262B36]">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="inspector-emotion" className="block text-xs font-medium text-[#E6E9F0]">
              Primary Emotion
            </label>
            {!emotionCompat.compatible && (
              <span className="text-[10px] font-mono text-amber-400">Unsupported</span>
            )}
          </div>
          <select
            id="inspector-emotion"
            value={emotionConfig.primaryEmotion}
            disabled={!emotionCompat.compatible}
            onChange={(e) => updateEmotionConfig({ primaryEmotion: e.target.value })}
            className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC] disabled:opacity-50 focus:outline-none focus:border-[#E59A3C]"
          >
            {EMOTION_CATALOG.map((em) => (
              <option key={em.id} value={em.id}>
                {em.category} — {em.label}
              </option>
            ))}
          </select>

          {emotionCompat.compatible ? (
            <>
              <ControlSlider
                id="insp-emo-int"
                label="Emotion Intensity"
                value={emotionConfig.primaryIntensity}
                min={0}
                max={100}
                step={1}
                unit="%"
                onChange={(val) => updateEmotionConfig({ primaryIntensity: val })}
              />
              {secondaryEmoDef &&
                secondaryEmoDef.id !== emotionConfig.primaryEmotion &&
                emotionConfig.emotionBlend > 0 && (
                  <p className="text-[11px] font-mono text-[#9CA3AF]">
                    Blend: <span className="text-[#38BDF8]">{secondaryEmoDef.label}</span> ({emotionConfig.emotionBlend}%)
                  </p>
                )}
            </>
          ) : (
            <div className="flex items-start gap-2 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2.5 text-[11px] text-amber-300 leading-relaxed">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                {selectedEngine === 'rvc'
                  ? 'RVC v2 preserves emotion from source audio rather than synthesizing new emotions.'
                  : 'Piper ONNX does not generate natural emotions. Switch to Cloud Neural, XTTS v2, or OpenVoice v2.'}
              </span>
            </div>
          )}
        </div>

        {/* Quick Audio Effects Rack */}
        <div className="space-y-2.5 pt-3 border-t border-[#262B36]">
          <p className="text-xs font-medium text-[#E6E9F0]">Active Effects Rack</p>
          <div className="space-y-2">
            {audioEffects.slice(0, 6).map((fx) => (
              <div key={fx.id} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor={`insp-fx-${fx.id}`} className="text-[#9CA3AF] flex items-center gap-2 cursor-pointer">
                    <input
                      id={`insp-fx-${fx.id}`}
                      type="checkbox"
                      checked={fx.enabled}
                      onChange={() => toggleEffect(fx.id)}
                      className="rounded border-[#343B4A] bg-[#0E1014] accent-[#E59A3C]"
                    />
                    <span className={fx.enabled ? 'text-[#F8FAFC]' : 'text-[#6B7280]'}>{fx.label}</span>
                  </label>
                  <span className="font-mono tabular-nums text-[11px] text-[#9CA3AF]">{fx.intensity}%</span>
                </div>
                {fx.enabled && (
                  <input
                    type="range"
                    aria-label={`${fx.label} intensity`}
                    min={0}
                    max={100}
                    value={fx.intensity}
                    onChange={(e) => setEffectIntensity(fx.id, Number(e.target.value))}
                    className="w-full"
                  />
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Advanced Settings Accordion */}
        <div className="pt-3 border-t border-[#262B36]">
          <button
            type="button"
            onClick={() => setAdvancedOpen((o) => !o)}
            aria-expanded={advancedOpen}
            className="w-full flex items-center justify-between text-xs font-medium text-[#E6E9F0] hover:text-[#E59A3C] transition-colors"
          >
            <span>Advanced Vocal Realism</span>
            {advancedOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>

          {advancedOpen && (
            <div className="mt-3 space-y-3">
              <ControlSlider
                id="insp-warmth"
                label="Warmth"
                value={voiceControls.warmth}
                min={0}
                max={100}
                step={1}
                unit="%"
                onChange={(val) => updateVoiceControl('warmth', val)}
              />
              <ControlSlider
                id="insp-breath"
                label="Breathiness"
                value={voiceControls.breathiness}
                min={0}
                max={100}
                step={1}
                unit="%"
                onChange={(val) => updateVoiceControl('breathiness', val)}
              />
              <ControlSlider
                id="insp-clarity"
                label="Voice Clarity"
                value={voiceControls.voiceClarity}
                min={0}
                max={100}
                step={1}
                unit="%"
                onChange={(val) => updateVoiceControl('voiceClarity', val)}
              />
              <ControlSlider
                id="insp-natural"
                label="Naturalness"
                value={voiceControls.naturalness}
                min={0}
                max={100}
                step={1}
                unit="%"
                onChange={(val) => updateVoiceControl('naturalness', val)}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden xl:block shrink-0 h-[calc(100vh-3.5rem)] sticky top-14">{panelBody}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 xl:hidden flex justify-end">
          <div className="fixed inset-0 bg-black/60" onClick={onCloseMobile} aria-hidden="true" />
          <div className="relative z-10 h-full">{panelBody}</div>
        </div>
      )}
    </>
  );
}

function ControlSlider({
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
  onChange: (val: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <label htmlFor={id} className="text-[#9CA3AF]">
          {label}
        </label>
        <span className="font-mono tabular-nums text-[#E6E9F0]">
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
