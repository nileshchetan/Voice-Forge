import React, { useState } from 'react';
import {
  FolderPlus,
  LogIn,
  LogOut,
  Menu,
  Settings,
  Sliders,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext';
import { useAuth } from '../context/AuthContext';
import { ENGINE_CATALOG, SUPPORTED_LANGUAGES } from '../shared/catalog';
import type { EngineId } from '../shared/types';

interface TopBarProps {
  onOpenMobileMenu: () => void;
  showInspectorToggle: boolean;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
}

export function TopBar({
  onOpenMobileMenu,
  showInspectorToggle,
  inspectorOpen,
  onToggleInspector,
}: TopBarProps) {
  const {
    projects,
    activeProject,
    selectProject,
    createProject,
    health,
    models,
    activeJob,
    setActiveNav,
    demoMode,
  } = useStudio();
  const { user, signInWithGoogle, signOutUser, signingIn } = useAuth();

  const [newProjOpen, setNewProjOpen] = useState(false);
  const [projName, setProjName] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [projEngine, setProjEngine] = useState<EngineId>('cloud_neural');
  const [projLang, setProjLang] = useState('en');

  const loadedModelCount = models.filter((m) => m.loadStatus === 'loaded').length;
  const installedModelCount = models.filter((m) => m.installStatus === 'installed').length;

  const statusLabel =
    health?.activeBackend === 'hybrid'
      ? 'Hybrid Engine Online'
      : health?.activeBackend === 'cloud_neural'
        ? 'Cloud Neural Online'
        : health?.activeBackend === 'python_gpu'
          ? 'Python GPU Online'
          : 'AI Backend Offline';

  const statusTone =
    health?.activeBackend === 'offline' || !health
      ? 'text-red-400 font-medium'
      : 'text-emerald-400 font-medium';

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projName.trim()) return;
    await createProject(projName, projDesc, projEngine, projLang);
    setProjName('');
    setProjDesc('');
    setNewProjOpen(false);
  };

  return (
    <>
      <header className="h-14 bg-[#11141A] border-b border-[#252B37] px-3 sm:px-4 flex items-center justify-between gap-2 sm:gap-4 shrink-0 sticky top-0 z-30">
        {/* Left: Mobile Menu + Project Selector */}
        <div className="flex items-center gap-2 min-w-0 flex-1 sm:flex-initial">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation menu"
            className="lg:hidden p-1.5 rounded-lg text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#1B1F27] shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div className="flex items-center gap-1.5 min-w-0 flex-1 sm:flex-initial">
            <label htmlFor="topbar-project-select" className="sr-only">
              Active Project
            </label>
            <select
              id="topbar-project-select"
              value={activeProject.id}
              onChange={(e) => selectProject(e.target.value)}
              className="bg-[#0C0E12] border border-[#252B37] rounded-lg px-2.5 py-1.5 text-xs sm:text-sm font-medium text-[#F8FAFC] w-full max-w-[136px] sm:max-w-[240px] truncate focus:outline-none focus:border-[#E59A3C]"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setNewProjOpen(true)}
              aria-label="Create new project"
              className="p-1.5 rounded-lg bg-[#151922] border border-[#252B37] text-[#9CA3AF] hover:text-[#F8FAFC] hover:border-[#343C4D] transition-colors shrink-0"
              title="New Project"
            >
              <FolderPlus className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Center: Unboxed Real Connection & Processing Readout */}
        <div className="hidden xl:flex items-center gap-2.5 text-xs text-[#9CA3AF] whitespace-nowrap shrink-0">
          <span className={statusTone}>{statusLabel}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            {loadedModelCount} active / {installedModelCount} installed
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {activeJob ? `Processing: ${activeJob.stage}` : 'Transport Idle'}
          </span>
          {demoMode && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-400 font-medium">Demo Fixtures</span>
            </>
          )}
        </div>

        {/* Right: Inspector Toggle, Settings, Account */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {showInspectorToggle && (
            <button
              type="button"
              onClick={onToggleInspector}
              aria-label="Toggle right control panel"
              className={`xl:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                inspectorOpen
                  ? 'bg-[#E59A3C]/15 border-[#E59A3C] text-[#E59A3C]'
                  : 'bg-[#15181E] border-[#262B36] text-[#9CA3AF] hover:text-[#F8FAFC]'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Controls</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setActiveNav('settings')}
            aria-label="Open studio settings"
            className="hidden sm:inline-flex p-2 rounded-lg text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#1B1F27] transition-colors shrink-0"
            title="Settings"
          >
            <Settings className="w-4 h-4" />
          </button>

          {user ? (
            <div className="flex items-center gap-2 pl-1.5 sm:pl-2 border-l border-[#262B36]">
              <div className="hidden sm:flex flex-col text-right leading-tight">
                <span className="text-xs font-medium text-[#F8FAFC] max-w-[120px] truncate">
                  {user.displayName || 'Producer'}
                </span>
                <span className="text-[11px] text-[#9CA3AF] max-w-[120px] truncate">Cloud Synced</span>
              </div>
              <span className="w-7 h-7 rounded-full bg-[#222732] border border-[#343B4A] flex items-center justify-center text-xs font-semibold text-[#E59A3C] shrink-0">
                {(user.displayName || user.email || 'U')[0].toUpperCase()}
              </span>
              <button
                type="button"
                onClick={() => void signOutUser()}
                aria-label="Sign out"
                className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-red-400 hover:bg-[#1B1F27] transition-colors"
                title="Sign out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              disabled={signingIn}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-[#1B1F27] border border-[#343B4A] text-xs font-medium text-[#F8FAFC] hover:bg-[#222732] transition-colors whitespace-nowrap shrink-0"
            >
              {signingIn ? <UserIcon className="w-3.5 h-3.5" /> : <LogIn className="w-3.5 h-3.5 text-[#E59A3C]" />}
              <span>{signingIn ? 'Signing in...' : 'Sign In'}</span>
            </button>
          )}
        </div>
      </header>

      {/* New Project Modal */}
      {newProjOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-project-modal-title"
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-[#15181E] border border-[#262B36] rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 id="new-project-modal-title" className="text-base font-semibold text-[#F8FAFC]">
                Create Studio Project
              </h2>
              <button
                type="button"
                onClick={() => setNewProjOpen(false)}
                aria-label="Close new project modal"
                className="p-1 text-[#9CA3AF] hover:text-[#F8FAFC]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateProject} className="space-y-3">
              <div>
                <label htmlFor="new-proj-name" className="block text-xs font-medium text-[#9CA3AF] mb-1">
                  Project Name
                </label>
                <input
                  id="new-proj-name"
                  type="text"
                  required
                  maxLength={120}
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  placeholder="e.g., Episode 04 — Documentary Narration"
                  className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-sm text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
                />
              </div>

              <div>
                <label htmlFor="new-proj-desc" className="block text-xs font-medium text-[#9CA3AF] mb-1">
                  Description
                </label>
                <input
                  id="new-proj-desc"
                  type="text"
                  maxLength={500}
                  value={projDesc}
                  onChange={(e) => setProjDesc(e.target.value)}
                  placeholder="Production notes or client brief"
                  className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-sm text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="new-proj-engine" className="block text-xs font-medium text-[#9CA3AF] mb-1">
                    Default Engine
                  </label>
                  <select
                    id="new-proj-engine"
                    value={projEngine}
                    onChange={(e) => setProjEngine(e.target.value as EngineId)}
                    className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-sm text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
                  >
                    {ENGINE_CATALOG.map((eng) => (
                      <option key={eng.id} value={eng.id}>
                        {eng.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="new-proj-lang" className="block text-xs font-medium text-[#9CA3AF] mb-1">
                    Target Language
                  </label>
                  <select
                    id="new-proj-lang"
                    value={projLang}
                    onChange={(e) => setProjLang(e.target.value)}
                    className="w-full bg-[#0E1014] border border-[#262B36] rounded-lg px-3 py-2 text-sm text-[#F8FAFC] focus:outline-none focus:border-[#E59A3C]"
                  >
                    {SUPPORTED_LANGUAGES.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setNewProjOpen(false)}
                  className="px-4 py-2 rounded-lg text-xs font-medium text-[#9CA3AF] hover:text-[#F8FAFC]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#E59A3C] text-[#0E1014] hover:bg-[#F0AA50] transition-colors"
                >
                  Create Project
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
