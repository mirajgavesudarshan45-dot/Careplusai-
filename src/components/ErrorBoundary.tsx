import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'An unexpected rendering error occurred.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('UI ErrorBoundary caught:', error, info);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F6F8FB] p-6">
          <div className="max-w-md w-full bg-white border border-[#E2E8F0] rounded-lg p-8">
            <h1 className="text-xl font-bold text-[#0B192C]">Something went wrong</h1>
            <p className="mt-2 text-sm text-[#475569] leading-relaxed">
              CivicPulse AI ran into an unexpected error while rendering this view. Reload to recover safely.
            </p>
            <p className="mt-3 text-xs font-mono text-[#64748B] break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-6 px-4 py-2 text-sm font-medium text-white bg-[#0B192C] hover:bg-[#10243E] rounded-md transition-colors"
            >
              Reload application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
