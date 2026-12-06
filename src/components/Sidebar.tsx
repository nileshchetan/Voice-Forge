import React from 'react';
import {
  Activity,
  AudioLines,
  Bookmark,
  Cpu,
  History,
  LayoutDashboard,
  Library,
  Mic,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import type { NavSection } from '../shared/types';
import { useStudio } from '../context/StudioContext';

interface SidebarProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }>; group: 'Studio' | 'Production' | 'System' }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'Studio' },
  { id: 'voice-studio', label: 'AI Voice Studio', icon: Mic, group: 'Studio' },
  { id: 'voice-transformer', label: 'Voice Transformer', icon: AudioLines, group: 'Studio' },
  { id: 'emotion-studio', label: 'Emotion Studio', icon: Sparkles, group: 'Studio' },
  { id: 'audio-editor', label: 'Audio Editor', icon: SlidersHorizontal, group: 'Studio' },
  { id: 'voice-library', label: 'Voice Library', icon: Library, group: 'Production' },
  { id: 'character-voices', label: 'Character Voices', icon: Users, group: 'Production' },
  { id: 'preset-library', label: 'Preset Library', icon: Bookmark, group: 'Production' },
  { id: 'audio-history', label: 'Audio History', icon: History, group: 'Production' },
  { id: 'model-manager', label: 'Model Manager', icon: Cpu, group: 'System' },
  { id: 'settings', label: 'Settings', icon: Settings, group: 'System' },
];

export function Sidebar({ mobileOpen, onCloseMobile }: SidebarProps) {
  const { activeNav, setActiveNav, demoMode, setDemoMode, health } = useStudio();

  const handleSelect = (id: NavSection) => {
    setActiveNav(id);
    onCloseMobile();
  };

  const groups: Array<'Studio' | 'Production' | 'System'> = ['Studio', 'Production', 'System'];

  const navContent = (
    <div className="flex flex-col h-full bg-[#12151B] border-r border-[#262B36] w-[232px]">
      {/* Brand Header */}
      <div className="h-14 px-4 flex items-center justify-between border-b border-[#262B36] shrink-0">
        <button
          type="button"
          onClick={() => handleSelect('dashboard')}
          className="flex items-center gap-2.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E59A3C] rounded-md"
        >
          <span className="w-7 h-7 rounded-md bg-[#E59A3C] text-[#0E1014] flex items-center justify-center font-bold shrink-0">
            <Activity className="w-4 h-4" />
          </span>
          <span className="font-semibold text-[15px] tracking-tight text-[#F8FAFC] whitespace-nowrap">
            VoiceForge AI
          </span>
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-md text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#1B1F27]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Navigation List */}
      <nav aria-label="Primary studio navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {groups.map((group) => (
          <div key={group} className="space-y-1">
            <p className="px-2.5 text-[11px] font-medium text-[#6B7280] tracking-wide">{group}</p>
            {NAV_ITEMS.filter((item) => item.group === group).map((item) => {
              const Icon = item.icon;
              const isActive = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelect(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-[#1E232E] text-[#F8FAFC]'
                      : 'text-[#9CA3AF] hover:text-[#E6E9F0] hover:bg-[#181C24]'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#E59A3C]' : 'text-[#6B7280]'}`} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Explicit Demo Mode Switch & Real Engine Telemetry */}
      <div className="p-3 border-t border-[#252B37] space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#E6E9F0]">Demo Mode</p>
            <p className="text-[11px] text-[#9CA3AF] leading-snug">
              {demoMode ? 'Local fixture slots visible' : 'Live models only'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={demoMode}
            aria-label="Toggle Demo Mode"
            onClick={() => setDemoMode(!demoMode)}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
              demoMode ? 'bg-[#D97706]' : 'bg-[#262B36]'
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[#F8FAFC] transition-transform ${
                demoMode ? 'translate-x-4.5' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        <div className="space-y-1 pt-2 border-t border-[#252B37]/80 text-[11px] text-[#9CA3AF]">
          <div className="flex items-center justify-between">
            <span>Cloud Neural</span>
            <span className={health?.cloudEngine === 'online' ? 'text-emerald-400 font-medium' : 'text-[#6B7280]'}>
              {health?.cloudEngine === 'online' ? 'Ready' : 'Offline'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Local GPU Host</span>
            <span className={health?.pythonEngine === 'online' ? 'text-emerald-400 font-medium' : 'text-[#6B7280]'}>
              {health?.pythonEngine === 'online' ? 'Connected' : 'Offline'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Static Sidebar */}
      <aside className="hidden lg:block shrink-0 h-screen sticky top-0">{navContent}</aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/70" onClick={onCloseMobile} aria-hidden="true" />
          <div className="relative z-10 h-full">{navContent}</div>
        </div>
      )}
    </>
  );
}
