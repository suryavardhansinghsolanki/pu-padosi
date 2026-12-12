import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('PU Padosi UI ErrorBoundary:', error, info);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-pu-surface p-6 text-center">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-card">
          <AlertTriangle className="mx-auto h-10 w-10 text-amber-600" />
          <h1 className="mt-3 text-lg font-extrabold text-slate-900">Something went wrong</h1>
          <p className="mt-1 text-xs text-slate-600">
            {this.state.message || 'An unexpected UI error occurred.'}
          </p>
          <button
            type="button"
            onClick={() => window.location.assign('/home')}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-pu-navy px-4 py-2 text-xs font-bold text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reload PU Padosi
          </button>
        </div>
      </div>
    );
  }
}
