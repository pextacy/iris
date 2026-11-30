import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  /** Changing this value (e.g. the route path) clears a caught error. */
  resetKey: string;
  title: string;
  body: string;
  retry: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Keeps one broken page from taking down the shell: navigation, offline banner and the 112 banner stay
 * visible, and the user can retry or move to another page.
 */
export class PageErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[iris] page crashed", error, info.componentStack);
  }

  override componentDidUpdate(prev: Props): void {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card" role="alert">
        <h2>{this.props.title}</h2>
        <p>{this.props.body}</p>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
          {this.props.retry}
        </button>
      </div>
    );
  }
}
