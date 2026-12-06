import React, { useMemo, useState } from 'react';
import { ArrowRight, Loader2, RefreshCw, RotateCcw, Search, Volume2 } from 'lucide-react';
import { useStudio } from '../context/StudioContext';
import { ENGINE_CATALOG, SUPPORTED_LANGUAGES } from '../shared/catalog';
import { WaveformPlayer } from '../components/WaveformPlayer';
import type { EngineId, VoiceModelInfo } from '../shared/types';

export function VoiceLibraryPage() {
  const {
    voices,
    discoveredLanguages,
    health,
    demoMode,
    setDemoMode,
    selectedLanguage,
    setSelectedEngine,
    setSelectedLanguage,
    setSelectedVoiceId,
    setActiveNav,
    previewVoice,
    rescanVoices,
    pushNotice,
  } = useStudio();

  const [query, setQuery] = useState('');
  const [engineFilter, setEngineFilter] = useState<'all' | EngineId>('all');
  const [langFilter, setLangFilter] = useState<string>('all');
  const [genderFilter, setGenderFilter] = useState<string>('all');
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [previewMonitor, setPreviewMonitor] = useState<{ url: string; name: string } | null>(null);
  const [rescanning, setRescanning] = useState(false);

  const languageOptions = useMemo(() => {
    const map = new Map<string, string>(SUPPORTED_LANGUAGES.map((l) => [l.code, l.name]));
    for (const dl of discoveredLanguages) {
      if (!map.has(dl.code)) {
        map.set(dl.code, dl.name);
      }
    }
    return Array.from(map.entries()).map(([code, name]) => ({ code, name }));
  }, [discoveredLanguages]);

  const handleRescan = async () => {
    setRescanning(true);
    try {
      await rescanVoices();
    } finally {
      setRescanning(false);
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return voices.filter((v) => {
      if (engineFilter !== 'all' && v.engine !== engineFilter) return false;
      if (langFilter !== 'all' && v.language !== 'multilingual' && v.language !== langFilter) return false;
      if (genderFilter !== 'all' && v.gender !== genderFilter) return false;
      if (
        q &&
        !v.name.toLowerCase().includes(q) &&
        !v.style.toLowerCase().includes(q) &&
        !v.languageName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [voices, query, engineFilter, langFilter, genderFilter]);

  const hasActiveFilters =
    query.trim().length > 0 || engineFilter !== 'all' || langFilter !== 'all' || genderFilter !== 'all';

  const clearFilters = () => {
    setQuery('');
    setEngineFilter('all');
    setLangFilter('all');
    setGenderFilter('all');
  };

  const handlePreview = async (voice: VoiceModelInfo) => {
    if (!voice.installed) {
      pushNotice(
        'warning',
        'Preview Requires Installed Model',
        `${voice.name} is not installed on an active engine. Connect your local Python GPU host and install the checkpoint in Model Manager, or audition a Cloud Neural voice.`
      );
      return;
    }
    setPreviewingId(voice.id);
    try {
      const url = await previewVoice(
        voice.id,
        voice.engine,
        `Hello, I am ${voice.name}. Ready for studio voice production in VoiceForge.`
      );
      if (url) {
        setPreviewMonitor({ url, name: voice.name });
      }
    } finally {
      setPreviewingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F8FAFC]">Voice Library</h1>
          <p className="text-sm text-[#9CA3AF] mt-1">
            Browse available Cloud Neural, Piper, OpenVoice, XTTS, and RVC voices filtered by engine compatibility, language, and register.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={rescanning}
            onClick={() => void handleRescan()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-[#15181E] border border-[#262B36] text-[#E6E9F0] hover:bg-[#1B1F27] disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#E59A3C] ${rescanning ? 'animate-spin' : ''}`} />
            {rescanning ? 'Scanning Piper Models...' : 'Rescan Piper Voices'}
          </button>
          <button
            type="button"
            onClick={() => setActiveNav('model-manager')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-[#15181E] border border-[#262B36] text-[#E6E9F0] hover:bg-[#1B1F27] whitespace-nowrap"
          >
            Manage Models <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="studio-rack rounded-xl p-4 grid grid-cols-1 md:grid-cols-4 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-2.5" />
          <label htmlFor="vl-search" className="sr-only">Search voices</label>
          <input
            id="vl-search"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search voice name or style..."
            className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg pl-9 pr-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
          />
        </div>

        <select
          aria-label="Filter by engine"
          value={engineFilter}
          onChange={(e) => setEngineFilter(e.target.value as typeof engineFilter)}
          className="bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
        >
          <option value="all">All Engines</option>
          {ENGINE_CATALOG.map((e) => (
            <option key={e.id} value={e.id}>{e.name}</option>
          ))}
        </select>

        <select
          aria-label="Filter by language"
          value={langFilter}
          onChange={(e) => setLangFilter(e.target.value)}
          className="bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
        >
          <option value="all">All Languages</option>
          {languageOptions.map((l) => (
            <option key={l.code} value={l.code}>{l.name}</option>
          ))}
        </select>

        <select
          aria-label="Filter by gender"
          value={genderFilter}
          onChange={(e) => setGenderFilter(e.target.value)}
          className="bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
        >
          <option value="all">All Registers</option>
          <option value="Male">Male</option>
          <option value="Female">Female</option>
          <option value="Character">Character</option>
        </select>
      </div>

      {/* Inline Audition Monitor when a Preview is Synthesized */}
      {previewMonitor && (
        <WaveformPlayer
          sourceUrl={previewMonitor.url}
          title={`Voice Preview — ${previewMonitor.name}`}
          subtitle="Synthesized studio audition clip"
          downloadFileName={`preview-${previewMonitor.name.toLowerCase().replace(/\s+/g, '-')}.wav`}
        />
      )}

      {/* Empty Offline State vs Empty Filter State vs Voice Catalog */}
      {voices.length === 0 ? (
        <div className="studio-rack rounded-xl p-8 text-center space-y-3">
          <h2 className="text-base font-semibold text-[#F8FAFC]">
            {health?.pythonEngine === 'online'
              ? 'No Voices Installed on Python Backend'
              : 'AI Backend Offline — 0 Installed Voice Models'}
          </h2>
          <p className="text-xs text-[#9CA3AF] max-w-lg mx-auto leading-relaxed">
            VoiceForge AI never fabricates installed neural voices. Connect your local Python FastAPI service and install Piper, OpenVoice, XTTS, or RVC checkpoints—or enable clearly labeled Demo Mode to explore the UI layout.
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            {!demoMode && (
              <button
                type="button"
                onClick={() => setDemoMode(true)}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50]"
              >
                Enable Demo Mode Fixtures
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveNav('model-manager')}
              className="px-4 py-2 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#262B36] text-[#F8FAFC] hover:bg-[#222732]"
            >
              Open Model Manager
            </button>
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="studio-rack rounded-xl p-8 text-center space-y-3">
          <h2 className="text-sm font-semibold text-[#F8FAFC]">No Voices Match Active Filters</h2>
          <p className="text-xs text-[#9CA3AF]">
            Adjust your engine, language, or register criteria to see available voice models.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#343B4A] text-[#F8FAFC] hover:bg-[#222732]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Clear Filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((voice) => {
            const isPreviewing = previewingId === voice.id;
            return (
              <div key={voice.id} className="studio-rack rounded-xl p-4 flex flex-col justify-between gap-4 hover:border-[#343B4A] transition-colors">
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#F8FAFC]">{voice.name}</h3>
                    <span className={`text-[11px] font-mono whitespace-nowrap ${voice.installed ? 'text-emerald-400' : 'text-amber-400'}`}>
                      {voice.installed ? (voice.engine === 'cloud_neural' ? 'Cloud Ready' : 'Installed') : 'Demo Fixture'}
                    </span>
                  </div>
                  <p className="text-xs text-[#9CA3AF]">
                    {voice.engine.replace(/_/g, ' ').toUpperCase()} · {voice.languageName} · {voice.gender} · {voice.ageGroup}
                  </p>
                  <p className="text-xs text-[#6B7280]">
                    {voice.style} · {voice.accent} · {(voice.sampleRate / 1000).toFixed(1)} kHz
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#262B36]">
                  <button
                    type="button"
                    disabled={isPreviewing}
                    onClick={() => void handlePreview(voice)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#1B1F27] disabled:opacity-50"
                  >
                    {isPreviewing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E59A3C]" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                    {isPreviewing ? 'Auditioning...' : 'Preview'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedEngine(voice.engine);
                      if (voice.language !== 'multilingual') {
                        setSelectedLanguage(voice.language);
                      } else if (!selectedLanguage) {
                        setSelectedLanguage('en');
                      }
                      setSelectedVoiceId(voice.id);
                      setActiveNav(voice.engine === 'rvc' ? 'voice-transformer' : 'voice-studio');
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#343B4A] text-[#F8FAFC] hover:border-[#E59A3C] transition-colors"
                  >
                    Load in {voice.engine === 'rvc' ? 'Transformer' : 'Studio'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
