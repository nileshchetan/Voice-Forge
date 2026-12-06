import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  Loader2,
  Play,
  Plus,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext';
import {
  DEMO_VOICE_CATALOG,
  EMOTION_CATALOG,
  ENGINE_CATALOG,
  GENDER_TRANSFORM_MODES,
} from '../shared/catalog';
import { WaveformPlayer } from '../components/WaveformPlayer';
import type { DialogueCharacter, DialogueLine, EngineId, GenderTransformMode } from '../shared/types';

const SPEAKER_COLORS = ['#E59A3C', '#38BDF8', '#A78BFA', '#34D399', '#F472B6', '#FB923C'];

export function CharacterVoicesPage() {
  const {
    characters,
    setCharacters,
    dialogueLines,
    setDialogueLines,
    voices,
    health,
    dialogueOutputUrl,
    runDialogueRender,
    pushNotice,
  } = useStudio();

  const [newCharName, setNewCharName] = useState('');
  const [newCharRole, setNewCharRole] = useState('Narrator');
  const [newCharEngine, setNewCharEngine] = useState<EngineId>('cloud_neural');
  const [newSceneName, setNewSceneName] = useState('Scene 1 — Station Platform');
  const [rendering, setRendering] = useState(false);

  const combinedVoicePool = [
    ...voices,
    ...DEMO_VOICE_CATALOG.filter((dv) => !voices.some((v) => v.id === dv.id)),
  ];

  const getVoicesForEngine = (engine: EngineId) => {
    const matched = combinedVoicePool.filter((v) => v.engine === engine);
    return matched.length > 0 ? matched : combinedVoicePool;
  };

  const handleAddCharacter = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCharName.trim()) return;
    const compatible = getVoicesForEngine(newCharEngine);
    const defaultVoice = compatible[0];
    const next: DialogueCharacter = {
      id: `char_${Date.now().toString(36)}`,
      name: newCharName.trim().slice(0, 60),
      role: newCharRole.trim().slice(0, 60) || 'Speaker',
      engine: newCharEngine,
      voiceId: defaultVoice?.id || 'vf-cloud-kore',
      genderTransform: 'natural_voice',
      defaultEmotion: 'professional_narration',
      speakingSpeed: 1.0,
      pitch: 0,
      color: SPEAKER_COLORS[characters.length % SPEAKER_COLORS.length],
    };
    setCharacters((prev) => [...prev, next]);
    setNewCharName('');
    pushNotice('success', 'Character Added', `"${next.name}" added to cast roster.`);
  };

  const updateCharacter = <K extends keyof DialogueCharacter>(id: string, key: K, value: DialogueCharacter[K]) => {
    setCharacters((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        if (key === 'engine') {
          const nextEngine = value as EngineId;
          const compatible = getVoicesForEngine(nextEngine);
          const nextVoiceId = compatible.some((v) => v.id === c.voiceId)
            ? c.voiceId
            : compatible[0]?.id ?? c.voiceId;
          return { ...c, engine: nextEngine, voiceId: nextVoiceId };
        }
        return { ...c, [key]: value };
      })
    );
  };

  const removeCharacter = (id: string) => {
    if (characters.length <= 1) {
      pushNotice('warning', 'Minimum Cast Required', 'Keep at least one character in the dialogue project.');
      return;
    }
    const fallbackId = characters.find((c) => c.id !== id)!.id;
    setCharacters((prev) => prev.filter((c) => c.id !== id));
    setDialogueLines((prev) => prev.map((l) => (l.characterId === id ? { ...l, characterId: fallbackId } : l)));
  };

  const handleAddLine = () => {
    const speaker = characters[0];
    if (!speaker) return;
    const newLine: DialogueLine = {
      id: `line_${Date.now().toString(36)}`,
      scene: newSceneName.trim() || 'Scene 1',
      characterId: speaker.id,
      text: '',
      emotion: speaker.defaultEmotion,
      emotionIntensity: 65,
      speakingSpeed: speaker.speakingSpeed,
      pauseAfterMs: 500,
    };
    setDialogueLines((prev) => [...prev, newLine]);
  };

  const updateLine = <K extends keyof DialogueLine>(id: string, key: K, value: DialogueLine[K]) => {
    setDialogueLines((prev) => prev.map((l) => (l.id === id ? { ...l, [key]: value } : l)));
  };

  const moveLine = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= dialogueLines.length) return;
    setDialogueLines((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const removeLine = (id: string) => {
    setDialogueLines((prev) => prev.filter((l) => l.id !== id));
  };

  const handleExportDialogueJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      characters,
      timeline: dialogueLines,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'voiceforge-dialogue-project.json';
    a.click();
    URL.revokeObjectURL(url);
    pushNotice('success', 'Dialogue Script Exported', 'Downloaded multi-character timeline JSON.');
  };

  const handleRenderCombinedDialogue = async () => {
    if (dialogueLines.length === 0 || dialogueLines.every((l) => !l.text.trim())) {
      pushNotice('error', 'Dialogue Timeline Empty', 'Add at least one line of dialogue text before rendering.');
      return;
    }
    if (health?.cloudEngine !== 'online' && health?.pythonEngine !== 'online') {
      pushNotice(
        'warning',
        'AI Backend Offline — Combined Mixdown Unavailable',
        'Connect VoiceForge Neural Cloud or your Python FastAPI engine to render and stitch multi-character audio stems.'
      );
      return;
    }
    setRendering(true);
    try {
      await runDialogueRender();
    } finally {
      setRendering(false);
    }
  };

  const totalPauseSec = dialogueLines.reduce((acc, l) => acc + l.pauseAfterMs / 1000, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F8FAFC]">Multi-Character Dialogue Studio</h1>
          <p className="text-sm text-[#9CA3AF] mt-1">
            Assign persistent voices, emotions, pitch, and speaking speeds per character across scenes and stitch combined WAV timelines.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportDialogueJson}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-[#15181E] border border-[#262B36] text-[#E6E9F0] hover:bg-[#1B1F27] whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export Timeline JSON
          </button>
          <button
            type="button"
            disabled={rendering}
            onClick={() => void handleRenderCombinedDialogue()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50] disabled:opacity-50 whitespace-nowrap"
          >
            {rendering ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            {rendering ? 'Rendering & Stitching Cues...' : 'Render Combined Dialogue'}
          </button>
        </div>
      </div>

      {/* Combined Dialogue Stitched WAV Monitor */}
      <WaveformPlayer
        sourceUrl={dialogueOutputUrl}
        title="Combined Dialogue Mixdown Monitor"
        subtitle={
          dialogueOutputUrl
            ? `Stitched multi-speaker WAV (${dialogueLines.length} cues)`
            : 'Click Render Combined Dialogue to synthesize and stitch all speaker cues'
        }
        downloadFileName="voiceforge-dialogue-mixdown.wav"
        emptyMessage="No dialogue mixdown rendered yet. Configure speaker voices and cues below, then click Render Combined Dialogue."
      />

      {/* Character Roster Management */}
      <section aria-label="Character Cast Roster" className="studio-rack rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-[#F8FAFC]">1. Character Voice Assignments ({characters.length} Speakers)</h2>
          <form onSubmit={handleAddCharacter} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="New character name"
              value={newCharName}
              onChange={(e) => setNewCharName(e.target.value)}
              placeholder="Character name..."
              className="bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-1.5 text-xs text-[#F8FAFC] w-40 focus:outline-none focus:border-[#E59A3C]"
            />
            <input
              type="text"
              aria-label="New character role"
              value={newCharRole}
              onChange={(e) => setNewCharRole(e.target.value)}
              placeholder="Role (e.g. Elderly)"
              className="bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-1.5 text-xs text-[#F8FAFC] w-36 focus:outline-none focus:border-[#E59A3C]"
            />
            <select
              aria-label="New character engine"
              value={newCharEngine}
              onChange={(e) => setNewCharEngine(e.target.value as EngineId)}
              className="bg-[#0E1014] border border-[#262B36] rounded-lg px-2.5 py-1.5 text-xs text-[#F8FAFC]"
            >
              {ENGINE_CATALOG.map((e) => (
                <option key={e.id} value={e.id}>{e.name}</option>
              ))}
            </select>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#343B4A] text-[#F8FAFC] hover:border-[#E59A3C]"
            >
              <UserPlus className="w-3.5 h-3.5 text-[#E59A3C]" />
              Add Speaker
            </button>
          </form>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
          {characters.map((char) => {
            const engineVoices = getVoicesForEngine(char.engine);
            const effectiveVoiceId = engineVoices.some((v) => v.id === char.voiceId)
              ? char.voiceId
              : engineVoices[0]?.id ?? char.voiceId;
            return (
              <div key={char.id} className="studio-well rounded-lg p-3.5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#F8FAFC]" style={{ color: char.color }}>
                      {char.name}
                    </h3>
                    <p className="text-xs text-[#9CA3AF]">{char.role}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeCharacter(char.id)}
                    aria-label={`Remove speaker ${char.name}`}
                    className="p-1 text-[#6B7280] hover:text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <label className="block text-[11px] text-[#6B7280] mb-1">Engine</label>
                    <select
                      aria-label={`Engine for ${char.name}`}
                      value={char.engine}
                      onChange={(e) => updateCharacter(char.id, 'engine', e.target.value as EngineId)}
                      className="w-full bg-[#15181E] border border-[#262B36] rounded px-2 py-1 text-xs text-[#F8FAFC]"
                    >
                      {ENGINE_CATALOG.map((eng) => (
                        <option key={eng.id} value={eng.id}>{eng.id.replace(/_/g, ' ').toUpperCase()}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#6B7280] mb-1">Voice Slot</label>
                    <select
                      aria-label={`Voice slot for ${char.name}`}
                      value={effectiveVoiceId}
                      onChange={(e) => updateCharacter(char.id, 'voiceId', e.target.value)}
                      className="w-full bg-[#15181E] border border-[#262B36] rounded px-2 py-1 text-xs text-[#F8FAFC]"
                    >
                      {engineVoices.map((v) => (
                        <option key={v.id} value={v.id}>{v.name}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#6B7280] mb-1">Default Emotion</label>
                    <select
                      aria-label={`Default emotion for ${char.name}`}
                      value={char.defaultEmotion}
                      onChange={(e) => updateCharacter(char.id, 'defaultEmotion', e.target.value)}
                      className="w-full bg-[#15181E] border border-[#262B36] rounded px-2 py-1 text-xs text-[#F8FAFC]"
                    >
                      {EMOTION_CATALOG.map((em) => (
                        <option key={em.id} value={em.id}>{em.label}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#6B7280] mb-1">Transform Mode</label>
                    <select
                      aria-label={`Transform mode for ${char.name}`}
                      value={char.genderTransform}
                      onChange={(e) => updateCharacter(char.id, 'genderTransform', e.target.value as GenderTransformMode)}
                      className="w-full bg-[#15181E] border border-[#262B36] rounded px-2 py-1 text-xs text-[#F8FAFC]"
                    >
                      {GENDER_TRANSFORM_MODES.map((m) => (
                        <option key={m.id} value={m.id}>{m.label}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Interactive Speed & Pitch Controls */}
                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#262B36]">
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <label htmlFor={`char-speed-${char.id}`} className="text-[#9CA3AF]">Speed</label>
                      <span className="font-mono tabular-nums text-[#F8FAFC]">{char.speakingSpeed.toFixed(2)}x</span>
                    </div>
                    <input
                      id={`char-speed-${char.id}`}
                      type="range"
                      min={0.5}
                      max={2.0}
                      step={0.05}
                      value={char.speakingSpeed}
                      onChange={(e) => updateCharacter(char.id, 'speakingSpeed', Number(e.target.value))}
                      className="w-full"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <label htmlFor={`char-pitch-${char.id}`} className="text-[#9CA3AF]">Pitch</label>
                      <span className="font-mono tabular-nums text-[#F8FAFC]">
                        {char.pitch > 0 ? `+${char.pitch}` : char.pitch} st
                      </span>
                    </div>
                    <input
                      id={`char-pitch-${char.id}`}
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={char.pitch}
                      onChange={(e) => updateCharacter(char.id, 'pitch', Number(e.target.value))}
                      className="w-full"
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Scene-Based Dialogue Timeline */}
      <section aria-label="Dialogue Timeline" className="studio-rack rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#F8FAFC]">
              2. Dialogue Timeline ({dialogueLines.length} Cues · {totalPauseSec.toFixed(1)}s inter-line pauses)
            </h2>
            <p className="text-xs text-[#9CA3AF]">Consistent voice profiles are preserved across every scene cue.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="Scene label for new cue"
              value={newSceneName}
              onChange={(e) => setNewSceneName(e.target.value)}
              className="bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-1.5 text-xs text-[#F8FAFC] w-48"
            />
            <button
              type="button"
              onClick={handleAddLine}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50] whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Dialogue Cue
            </button>
          </div>
        </div>

        <div className="space-y-3">
          {dialogueLines.map((line, index) => {
            const speaker = characters.find((c) => c.id === line.characterId) ?? characters[0];
            return (
              <div key={line.id} className="studio-well rounded-lg p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono tabular-nums text-[#6B7280]">#{String(index + 1).padStart(2, '0')}</span>
                    <input
                      type="text"
                      aria-label={`Scene for line ${index + 1}`}
                      value={line.scene}
                      onChange={(e) => updateLine(line.id, 'scene', e.target.value)}
                      className="bg-[#15181E] border border-[#262B36] rounded px-2 py-1 text-xs text-[#9CA3AF] w-44"
                    />
                    <select
                      aria-label={`Speaker for line ${index + 1}`}
                      value={line.characterId}
                      onChange={(e) => {
                        const chosen = characters.find((c) => c.id === e.target.value);
                        updateLine(line.id, 'characterId', e.target.value);
                        if (chosen) {
                          updateLine(line.id, 'emotion', chosen.defaultEmotion);
                          updateLine(line.id, 'speakingSpeed', chosen.speakingSpeed);
                        }
                      }}
                      style={{ color: speaker?.color }}
                      className="bg-[#15181E] border border-[#262B36] rounded px-2.5 py-1 text-xs font-semibold"
                    >
                      {characters.map((c) => (
                        <option key={c.id} value={c.id} className="text-[#F8FAFC]">
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => moveLine(index, -1)}
                      disabled={index === 0}
                      aria-label={`Move line ${index + 1} up`}
                      className="p-1 text-[#9CA3AF] hover:text-[#F8FAFC] disabled:opacity-30"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveLine(index, 1)}
                      disabled={index === dialogueLines.length - 1}
                      aria-label={`Move line ${index + 1} down`}
                      className="p-1 text-[#9CA3AF] hover:text-[#F8FAFC] disabled:opacity-30"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeLine(line.id)}
                      aria-label={`Delete line ${index + 1}`}
                      className="p-1 text-[#6B7280] hover:text-red-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <textarea
                  rows={2}
                  aria-label={`Dialogue text for line ${index + 1}`}
                  value={line.text}
                  onChange={(e) => updateLine(line.id, 'text', e.target.value)}
                  placeholder="Enter character dialogue line..."
                  className="w-full bg-[#15181E] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
                />

                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[#6B7280]">Emotion:</span>
                    <select
                      aria-label={`Emotion for line ${index + 1}`}
                      value={line.emotion}
                      onChange={(e) => updateLine(line.id, 'emotion', e.target.value)}
                      className="bg-[#15181E] border border-[#262B36] rounded px-2 py-1 text-xs text-[#F8FAFC]"
                    >
                      {EMOTION_CATALOG.map((em) => (
                        <option key={em.id} value={em.id}>{em.label}</option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-[#6B7280]">Speed:</span>
                    <input
                      type="number"
                      aria-label={`Speed for line ${index + 1}`}
                      min={0.5}
                      max={2.0}
                      step={0.05}
                      value={line.speakingSpeed}
                      onChange={(e) => updateLine(line.id, 'speakingSpeed', Number(e.target.value))}
                      className="w-16 bg-[#15181E] border border-[#262B36] rounded px-2 py-1 text-xs font-mono text-[#F8FAFC]"
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-[#6B7280]">Pause after (ms):</span>
                    <input
                      type="number"
                      aria-label={`Pause after line ${index + 1}`}
                      min={0}
                      max={5000}
                      step={50}
                      value={line.pauseAfterMs}
                      onChange={(e) => updateLine(line.id, 'pauseAfterMs', Number(e.target.value))}
                      className="w-20 bg-[#15181E] border border-[#262B36] rounded px-2 py-1 text-xs font-mono text-[#F8FAFC]"
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
