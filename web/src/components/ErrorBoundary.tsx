import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  error: Error | null;
}

/**
 * Catches rendering errors anywhere below it and shows a recovery screen
 * instead of a blank page. React only supports this as a class component.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // In production this would go to an error tracker such as Sentry.
    console.error('Dashboard crashed', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="login">
        <div className="login-card" role="alert">
          <h1>Something went wrong</h1>
          <p className="muted">The dashboard hit an unexpected error. Your data is safe.</p>
          <button className="btn btn-primary" onClick={() => window.location.reload()}>
            Reload dashboard
          </button>
        </div>
      </main>
    );
  }
}
