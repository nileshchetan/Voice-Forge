/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider } from './context/AuthContext';
import { StudioProvider, useStudio } from './context/StudioContext';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { RightControlPanel } from './components/RightControlPanel';
import { DashboardPage } from './pages/DashboardPage';
import { VoiceStudioPage } from './pages/VoiceStudioPage';
import { VoiceTransformerPage } from './pages/VoiceTransformerPage';
import { EmotionStudioPage } from './pages/EmotionStudioPage';
import { AudioEditorPage } from './pages/AudioEditorPage';
import { VoiceLibraryPage } from './pages/VoiceLibraryPage';
import { CharacterVoicesPage } from './pages/CharacterVoicesPage';
import { PresetLibraryPage } from './pages/PresetLibraryPage';
import { AudioHistoryPage } from './pages/AudioHistoryPage';
import { ModelManagerPage } from './pages/ModelManagerPage';
import { SettingsPage } from './pages/SettingsPage';

function WorkstationShell() {
  const { activeNav, notice, clearNotice, demoMode } = useStudio();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);

  const showRightInspector =
    activeNav === 'voice-studio' ||
    activeNav === 'voice-transformer' ||
    activeNav === 'emotion-studio' ||
    activeNav === 'audio-editor';

  const renderPage = () => {
    switch (activeNav) {
      case 'dashboard':
        return <DashboardPage />;
      case 'voice-studio':
        return <VoiceStudioPage />;
      case 'voice-transformer':
        return <VoiceTransformerPage />;
      case 'emotion-studio':
        return <EmotionStudioPage />;
      case 'audio-editor':
        return <AudioEditorPage />;
      case 'voice-library':
        return <VoiceLibraryPage />;
      case 'character-voices':
        return <CharacterVoicesPage />;
      case 'preset-library':
        return <PresetLibraryPage />;
      case 'audio-history':
        return <AudioHistoryPage />;
      case 'model-manager':
        return <ModelManagerPage />;
      case 'settings':
        return <SettingsPage />;
      default:
        return <DashboardPage />;
    }
  };

  return (
    <div className="min-h-screen bg-[#0C0E12] text-[#E6E9F0] flex">
      <Sidebar mobileOpen={mobileMenuOpen} onCloseMobile={() => setMobileMenuOpen(false)} />

      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          showInspectorToggle={showRightInspector}
          inspectorOpen={inspectorOpen}
          onToggleInspector={() => setInspectorOpen((o) => !o)}
        />

        {/* Clearly Labeled Demo Mode Strip when Enabled */}
        {demoMode && (
          <div className="bg-amber-500/10 border-b border-amber-500/30 px-4 py-2 text-xs text-amber-200 flex items-center justify-between gap-3">
            <span>
              <strong>Demo Mode Active:</strong> Displaying labeled UI fixture slots alongside live engines. Demo Mode never pretends to synthesize local GPU audio when the Python host is offline.
            </span>
          </div>
        )}

        <div className="flex-1 flex min-w-0">
          <main className="flex-1 min-w-0 px-4 sm:px-6 py-6 overflow-y-auto">
            {/* Live Operational Feedback Banner */}
            {notice && (
              <div
                role="status"
                className={`mb-5 rounded-xl border px-4 py-3 flex items-start justify-between gap-3 text-xs ${
                  notice.tone === 'error'
                    ? 'bg-red-500/10 border-red-500/30 text-red-200'
                    : notice.tone === 'warning'
                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                      : notice.tone === 'success'
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                        : 'bg-[#15181E] border-[#343B4A] text-[#E6E9F0]'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {notice.tone === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                  ) : notice.tone === 'error' || notice.tone === 'warning' ? (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#E59A3C]" />
                  )}
                  <div className="min-w-0">
                    <p className="font-semibold text-[#F8FAFC]">{notice.title}</p>
                    <p className="mt-0.5 opacity-90 leading-relaxed">{notice.message}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={clearNotice}
                  aria-label="Dismiss notification"
                  className="p-1 opacity-70 hover:opacity-100 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {renderPage()}
          </main>

          {showRightInspector && (
            <RightControlPanel mobileOpen={inspectorOpen} onCloseMobile={() => setInspectorOpen(false)} />
          )}
        </div>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <StudioProvider>
          <WorkstationShell />
        </StudioProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
