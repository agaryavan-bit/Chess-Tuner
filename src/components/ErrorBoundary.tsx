import { Component, type ErrorInfo, type ReactNode } from 'react';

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
    console.error('Unhandled application error:', error, info);
  }

  private handleReload = () => {
    this.setState({ hasError: false });
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full bg-[#070709] text-[#F2F4F8] flex items-center justify-center p-6">
          <div className="liquid-glass-card w-full max-w-[400px] rounded-[28px] p-8 text-center">
            <h1 className="text-lg font-semibold tracking-tight text-white">
              Something went wrong
            </h1>
            <p className="mt-2 text-sm text-white/60 leading-relaxed">
              An unexpected error interrupted this screen. Reload to try again.
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="liquid-glass-cta mt-6 w-full h-11 rounded-full text-sm font-semibold cursor-pointer whitespace-nowrap"
            >
              Reload
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
