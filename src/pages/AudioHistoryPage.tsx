import React, { useMemo, useState } from 'react';
import { Download, History, Play, RotateCcw, Search, Trash2 } from 'lucide-react';
import { useStudio } from '../context/StudioContext';
import { WaveformPlayer } from '../components/WaveformPlayer';
import type { AudioHistoryItem } from '../shared/types';

export function AudioHistoryPage() {
  const { audioHistory, deleteHistoryItem, demoMode, setDemoMode, setActiveNav } = useStudio();
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'tts' | 'conversion' | 'effects' | 'master' | 'dialogue'>('all');
  const [selectedItem, setSelectedItem] = useState<AudioHistoryItem | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return audioHistory.filter((item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (q && !item.title.toLowerCase().includes(q) && !item.voiceName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [audioHistory, search, kindFilter]);

  const isPlayableUrl = (ref?: string) =>
    Boolean(ref && (ref.startsWith('/api/') || ref.startsWith('blob:') || ref.startsWith('http')));

  const activeMonitor =
    selectedItem && audioHistory.some((h) => h.id === selectedItem.id)
      ? selectedItem
      : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#F8FAFC]">Audio History</h1>
        <p className="text-sm text-[#9CA3AF] mt-1">
          Playback, download, and metadata archive for synthesized, converted, dialogue, and mastered audio assets.
        </p>
      </div>

      {/* Filters */}
      <div className="studio-rack rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-2.5" />
          <label htmlFor="history-search" className="sr-only">Search history</label>
          <input
            id="history-search"
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by title or voice..."
            className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg pl-9 pr-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0B0D11] border border-[#262B36] rounded-lg">
          {(['all', 'tts', 'conversion', 'effects', 'master', 'dialogue'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKindFilter(k)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium capitalize transition-colors ${
                kindFilter === k ? 'bg-[#222732] text-[#E59A3C]' : 'text-[#9CA3AF] hover:text-[#F8FAFC]'
              }`}
            >
              {k}
            </button>
          ))}
        </div>
      </div>

      {/* Inline Waveform Monitor Deck */}
      {activeMonitor && isPlayableUrl(activeMonitor.storageRef) && (
        <WaveformPlayer
          sourceUrl={activeMonitor.storageRef}
          title={`Monitor — ${activeMonitor.title}`}
          subtitle={`${activeMonitor.engine.replace(/_/g, ' ').toUpperCase()} · ${activeMonitor.voiceName} · ${activeMonitor.format.toUpperCase()}`}
          downloadFileName={`${activeMonitor.id}.${activeMonitor.format}`}
        />
      )}

      {filtered.length === 0 ? (
        <div className="studio-rack rounded-xl p-10 text-center space-y-3">
          <History className="w-6 h-6 text-[#6B7280] mx-auto" />
          <h2 className="text-base font-semibold text-[#F8FAFC]">
            {audioHistory.length > 0 ? 'No History Entries Match Filter' : 'No Audio History Records'}
          </h2>
          <p className="text-xs text-[#9CA3AF] max-w-md mx-auto">
            {audioHistory.length > 0
              ? 'Reset your search or pipeline filter to view all recorded renders.'
              : 'Completed renders from VoiceForge Neural Cloud or your connected Python AI Voice Engine are logged here with playback, download, and deletion controls.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            {audioHistory.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setKindFilter('all');
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#343B4A] text-[#F8FAFC] hover:bg-[#222732]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Filters
              </button>
            ) : (
              <>
                {!demoMode && (
                  <button
                    type="button"
                    onClick={() => setDemoMode(true)}
                    className="px-4 py-2 rounded-lg text-xs font-medium bg-[#1B1F27] border border-[#343B4A] text-amber-300 hover:bg-[#222732]"
                  >
                    Preview Demo Fixtures
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveNav('voice-studio')}
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50]"
                >
                  Go to AI Voice Studio
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="studio-rack rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#262B36] text-[11px] font-medium text-[#9CA3AF]">
                <th className="py-3 px-4">Title</th>
                <th className="py-3 px-4">Pipeline</th>
                <th className="py-3 px-4">Engine / Voice</th>
                <th className="py-3 px-4 text-right">Format</th>
                <th className="py-3 px-4 text-right">Duration</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#262B36] text-xs">
              {filtered.map((item) => {
                const playable = !item.isDemoFixture && isPlayableUrl(item.storageRef);
                const isSelected = activeMonitor?.id === item.id;
                return (
                  <tr
                    key={item.id}
                    className={`transition-colors ${isSelected ? 'bg-[#E59A3C]/8' : 'hover:bg-[#1B1F27]/60'}`}
                  >
                    <td className="py-3 px-4 font-medium text-[#F8FAFC]">
                      {item.title}
                      <div className="text-[11px] text-[#6B7280] font-mono">
                        {new Date(item.createdAt).toLocaleString()}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-[#9CA3AF] uppercase font-mono">{item.kind}</td>
                    <td className="py-3 px-4 text-[#9CA3AF]">
                      {item.engine.replace(/_/g, ' ').toUpperCase()} · {item.voiceName}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#E6E9F0]">
                      {item.format.toUpperCase()} · {item.sampleRate / 1000} kHz
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#E6E9F0]">
                      {item.durationSec.toFixed(1)}s
                    </td>
                    <td className="py-3 px-4 text-right">
                      {!item.isDemoFixture ? (
                        <div className="inline-flex items-center gap-1">
                          {playable && (
                            <>
                              <button
                                type="button"
                                onClick={() => setSelectedItem(item)}
                                aria-label={`Monitor audio ${item.title}`}
                                title="Monitor in Waveform Player"
                                className={`p-1.5 rounded-md transition-colors ${
                                  isSelected
                                    ? 'bg-[#E59A3C] text-[#0E1014]'
                                    : 'text-[#9CA3AF] hover:text-[#E59A3C] hover:bg-[#0E1014]'
                                }`}
                              >
                                <Play className="w-3.5 h-3.5" />
                              </button>
                              <a
                                href={item.storageRef}
                                download={`${item.id}.${item.format}`}
                                aria-label={`Download ${item.title}`}
                                title="Download Audio"
                                className="p-1.5 rounded-md text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#0E1014]"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </a>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (isSelected) setSelectedItem(null);
                              void deleteHistoryItem(item.id);
                            }}
                            aria-label={`Delete history entry ${item.title}`}
                            title="Delete Record"
                            className="p-1.5 rounded-md text-[#9CA3AF] hover:text-red-400 hover:bg-[#0E1014]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-amber-400">Demo Fixture</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
