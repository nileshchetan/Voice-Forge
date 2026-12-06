import React, { useMemo, useRef, useState } from 'react';
import {
  Copy,
  Download,
  Edit3,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext';
import { EMOTION_CATALOG, ENGINE_CATALOG, GENDER_TRANSFORM_MODES } from '../shared/catalog';
import type { EngineId, GenderTransformMode, VoicePreset } from '../shared/types';

export function PresetLibraryPage() {
  const {
    presets,
    applyPreset,
    savePreset,
    duplicatePreset,
    deletePreset,
    importPresetsJson,
    pushNotice,
  } = useStudio();

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const [formState, setFormState] = useState<Partial<VoicePreset>>({
    name: '',
    category: 'Custom',
    description: '',
    engine: 'cloud_neural',
    voiceModel: 'vf-cloud-kore',
    genderTransform: 'none',
    pitch: 0,
    formant: 0,
    speakingSpeed: 1.0,
    primaryEmotion: 'professional_narration',
    emotionIntensity: 65,
    tags: [],
  });

  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    presets.forEach((p) => set.add(p.category));
    return Array.from(set);
  }, [presets]);

  const filteredPresets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return presets.filter((p) => {
      if (categoryFilter !== 'All' && p.category !== categoryFilter) return false;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.description.toLowerCase().includes(q) &&
        !p.category.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [presets, search, categoryFilter]);

  const openCreateModal = () => {
    setEditingId(undefined);
    setFormState({
      name: '',
      category: 'Custom',
      description: '',
      engine: 'cloud_neural',
      voiceModel: 'vf-cloud-kore',
      genderTransform: 'none',
      pitch: 0,
      formant: 0,
      speakingSpeed: 1.0,
      primaryEmotion: 'professional_narration',
      emotionIntensity: 65,
      tags: ['custom'],
    });
    setModalOpen(true);
  };

  const openEditModal = (preset: VoicePreset) => {
    setEditingId(preset.builtIn ? undefined : preset.id);
    setFormState({
      ...preset,
      name: preset.builtIn ? `${preset.name} (Edited)` : preset.name,
    });
    setModalOpen(true);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formState.name?.trim()) {
      pushNotice('error', 'Preset Name Required', 'Provide a name for the preset.');
      return;
    }
    try {
      await savePreset(formState, editingId);
      setModalOpen(false);
    } catch (err) {
      pushNotice('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save preset.');
    }
  };

  const handleExportAll = () => {
    const blob = new Blob([JSON.stringify(presets, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'voiceforge-presets.json';
    a.click();
    URL.revokeObjectURL(url);
    pushNotice('success', 'Presets Exported', `Exported ${presets.length} presets as JSON.`);
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const count = await importPresetsJson(text);
      pushNotice('success', 'Presets Imported', `Imported ${count} preset(s) into Preset Library.`);
    } catch (err) {
      pushNotice('error', 'Import Failed', err instanceof Error ? err.message : 'Invalid JSON preset file.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F8FAFC]">
            Professional Preset Library ({presets.length})
          </h1>
          <p className="text-sm text-[#9CA3AF] mt-1">
            20 studio-calibrated production presets plus full custom preset creation, editing, duplication, and JSON import/export.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[#15181E] border border-[#262B36] text-[#E6E9F0] hover:bg-[#1B1F27] whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Import JSON
          </button>
          <button
            type="button"
            onClick={handleExportAll}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[#15181E] border border-[#262B36] text-[#E6E9F0] hover:bg-[#1B1F27] whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export JSON
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50] whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Preset
          </button>
        </div>
      </div>

      {/* Search & Category Filter */}
      <div className="studio-rack rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-2.5" />
          <label htmlFor="preset-search" className="sr-only">Search presets</label>
          <input
            id="preset-search"
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search presets (e.g., Horror, Podcast, Movie Trailer, True Crime)..."
            className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg pl-9 pr-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0B0D11] border border-[#262B36] rounded-lg">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                categoryFilter === cat ? 'bg-[#222732] text-[#E59A3C]' : 'text-[#9CA3AF] hover:text-[#F8FAFC]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Presets Grid or Empty Reset */}
      {filteredPresets.length === 0 ? (
        <div className="studio-rack rounded-xl p-8 text-center space-y-3">
          <h2 className="text-sm font-semibold text-[#F8FAFC]">No Presets Match Your Search</h2>
          <p className="text-xs text-[#9CA3AF]">
            Reset the search query or switch back to All categories to view all {presets.length} studio presets.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setCategoryFilter('All');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#343B4A] text-[#F8FAFC] hover:bg-[#222732]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4" data-testid="preset-grid">
          {filteredPresets.map((preset) => (
            <article
              key={preset.id}
              className="studio-rack rounded-xl p-4 flex flex-col justify-between gap-4 hover:border-[#343B4A] transition-colors"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[#F8FAFC]">{preset.name}</h2>
                  <span className="text-[11px] font-mono text-[#9CA3AF] whitespace-nowrap">
                    {preset.builtIn ? 'Studio' : 'Custom'}
                  </span>
                </div>
                <p className="text-xs text-[#9CA3AF] leading-relaxed">{preset.description}</p>

                <div className="text-[11px] font-mono tabular-nums text-[#6B7280] pt-1 space-y-0.5">
                  <p>
                    {preset.category} · {preset.engine.replace(/_/g, ' ').toUpperCase()} · {preset.primaryEmotion.replace(/_/g, ' ')} ({preset.emotionIntensity}%)
                  </p>
                  <p>
                    Pitch {preset.pitch > 0 ? `+${preset.pitch}` : preset.pitch} st · Formant {preset.formant} · Speed {preset.speakingSpeed}x · {preset.mastering?.targetLufs ?? -16} LUFS
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#262B36]">
                <button
                  type="button"
                  onClick={() => applyPreset(preset, true)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50] transition-colors whitespace-nowrap"
                >
                  Load in Studio
                </button>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openEditModal(preset)}
                    aria-label={`Edit preset ${preset.name}`}
                    title={preset.builtIn ? 'Customize as new copy' : 'Edit preset'}
                    className="p-1.5 rounded-md text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#1B1F27]"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void duplicatePreset(preset)}
                    aria-label={`Duplicate preset ${preset.name}`}
                    title="Duplicate preset"
                    className="p-1.5 rounded-md text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#1B1F27]"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  {!preset.builtIn && (
                    <button
                      type="button"
                      onClick={() => void deletePreset(preset.id)}
                      aria-label={`Delete preset ${preset.name}`}
                      title="Delete custom preset"
                      className="p-1.5 rounded-md text-[#9CA3AF] hover:text-red-400 hover:bg-[#1B1F27]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Create / Edit Preset Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="preset-modal-title"
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg bg-[#15181E] border border-[#262B36] rounded-xl p-5 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 id="preset-modal-title" className="text-base font-semibold text-[#F8FAFC]">
                {editingId ? 'Edit Custom Preset' : 'Save New Voice Preset'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close preset editor"
                className="p-1 text-[#9CA3AF] hover:text-[#F8FAFC]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitForm} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="pm-name" className="block text-xs text-[#9CA3AF] mb-1">Preset Name</label>
                  <input
                    id="pm-name"
                    type="text"
                    required
                    maxLength={100}
                    value={formState.name ?? ''}
                    onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))}
                    className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC]"
                  />
                </div>
                <div>
                  <label htmlFor="pm-cat" className="block text-xs text-[#9CA3AF] mb-1">Category</label>
                  <input
                    id="pm-cat"
                    type="text"
                    maxLength={60}
                    value={formState.category ?? 'Custom'}
                    onChange={(e) => setFormState((s) => ({ ...s, category: e.target.value }))}
                    className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="pm-desc" className="block text-xs text-[#9CA3AF] mb-1">Description</label>
                <textarea
                  id="pm-desc"
                  rows={2}
                  maxLength={400}
                  value={formState.description ?? ''}
                  onChange={(e) => setFormState((s) => ({ ...s, description: e.target.value }))}
                  className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="pm-engine" className="block text-xs text-[#9CA3AF] mb-1">Engine</label>
                  <select
                    id="pm-engine"
                    value={formState.engine ?? 'cloud_neural'}
                    onChange={(e) => setFormState((s) => ({ ...s, engine: e.target.value as EngineId }))}
                    className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC]"
                  >
                    {ENGINE_CATALOG.map((eng) => (
                      <option key={eng.id} value={eng.id}>{eng.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="pm-gender" className="block text-xs text-[#9CA3AF] mb-1">Gender Transform</label>
                  <select
                    id="pm-gender"
                    value={formState.genderTransform ?? 'none'}
                    onChange={(e) => setFormState((s) => ({ ...s, genderTransform: e.target.value as GenderTransformMode }))}
                    className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC]"
                  >
                    {GENDER_TRANSFORM_MODES.map((m) => (
                      <option key={m.id} value={m.id}>{m.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="pm-pitch" className="block text-xs text-[#9CA3AF] mb-1">Pitch (-12..12)</label>
                  <input
                    id="pm-pitch"
                    type="number"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={formState.pitch ?? 0}
                    onChange={(e) => setFormState((s) => ({ ...s, pitch: Number(e.target.value) }))}
                    className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs font-mono text-[#F8FAFC]"
                  />
                </div>
                <div>
                  <label htmlFor="pm-formant" className="block text-xs text-[#9CA3AF] mb-1">Formant (-10..10)</label>
                  <input
                    id="pm-formant"
                    type="number"
                    min={-10}
                    max={10}
                    step={0.2}
                    value={formState.formant ?? 0}
                    onChange={(e) => setFormState((s) => ({ ...s, formant: Number(e.target.value) }))}
                    className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs font-mono text-[#F8FAFC]"
                  />
                </div>
                <div>
                  <label htmlFor="pm-speed" className="block text-xs text-[#9CA3AF] mb-1">Speed (0.5..2.0)</label>
                  <input
                    id="pm-speed"
                    type="number"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={formState.speakingSpeed ?? 1.0}
                    onChange={(e) => setFormState((s) => ({ ...s, speakingSpeed: Number(e.target.value) }))}
                    className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs font-mono text-[#F8FAFC]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="pm-emo" className="block text-xs text-[#9CA3AF] mb-1">Emotion</label>
                  <select
                    id="pm-emo"
                    value={formState.primaryEmotion ?? 'professional_narration'}
                    onChange={(e) => setFormState((s) => ({ ...s, primaryEmotion: e.target.value }))}
                    className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC]"
                  >
                    {EMOTION_CATALOG.map((em) => (
                      <option key={em.id} value={em.id}>{em.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="pm-emoint" className="block text-xs text-[#9CA3AF] mb-1">Intensity (0..100)</label>
                  <input
                    id="pm-emoint"
                    type="number"
                    min={0}
                    max={100}
                    value={formState.emotionIntensity ?? 65}
                    onChange={(e) => setFormState((s) => ({ ...s, emotionIntensity: Number(e.target.value) }))}
                    className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs font-mono text-[#F8FAFC]"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#262B36]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg text-xs font-medium text-[#9CA3AF] hover:text-[#F8FAFC]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50]"
                >
                  Save Preset
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
