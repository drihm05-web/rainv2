import { Component, type ErrorInfo, type ReactNode } from 'react';
import { BUSINESS_CONFIG } from '../config/business.ts';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UI ErrorBoundary caught:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-[#06142B] px-6 text-center text-[#F6EFE0]">
          <h1 className="font-display text-2xl font-semibold text-[#EED084]">
            {BUSINESS_CONFIG.brandName}
          </h1>
          <p className="mt-3 max-w-md text-sm text-[#C7B897]">
            Something unexpected occurred while displaying this view. Please reload the page to continue.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-6 rounded-md bg-[#D4A857] px-5 py-2.5 text-sm font-semibold text-[#06142B] transition-colors hover:bg-[#EED084]"
          >
            Reload Page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
