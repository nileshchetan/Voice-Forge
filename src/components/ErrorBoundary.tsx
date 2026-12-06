import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected workstation error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('VoiceForge ErrorBoundary caught:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0E1014] text-[#E6E9F0] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#15181E] border border-[#262B36] rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-3 text-red-400">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h1 className="text-lg font-semibold text-[#F8FAFC]">Workstation Recovery Required</h1>
            </div>
            <p className="text-sm text-[#9CA3AF] leading-relaxed">
              VoiceForge AI caught an unexpected error while rendering this view. Your project state can be restored by reloading the session.
            </p>
            <pre className="text-xs font-mono bg-[#0E1014] border border-[#262B36] rounded-lg p-3 overflow-x-auto text-red-300">
              {this.state.errorMessage}
            </pre>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, errorMessage: '' })}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#E59A3C] text-[#0E1014] font-medium text-sm hover:bg-[#F0AA50] transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              Retry View
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
