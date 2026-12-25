import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected rendering error.' };
  }

  componentDidCatch(error: Error) {
    console.error('GovCareer ErrorBoundary caught:', error);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    let displayMsg = 'An unexpected error occurred while displaying this view.';
    try {
      const parsed = JSON.parse(this.state.message);
      if (parsed?.error) displayMsg = `Access or data issue: ${parsed.error}`;
    } catch {
      if (this.state.message.length < 180) displayMsg = this.state.message;
    }

    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 text-center">
          <div className="mx-auto w-12 h-12 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center mb-4">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-semibold text-slate-900 mb-2">Something interrupted this page</h1>
          <p className="text-sm text-slate-600 mb-6">{displayMsg}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium bg-indigo-800 text-white rounded-lg hover:bg-indigo-900 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            Reload page
          </button>
        </div>
      </div>
    );
  }
}
