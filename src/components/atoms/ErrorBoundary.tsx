import { Component, type ReactNode } from "react";

type Props = { children: ReactNode; label?: string };
type State = { error: Error | null };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4">
          <p className="font-mono text-[10px] font-semibold uppercase tracking-widest text-destructive/60">
            {this.props.label ?? "Error"}
          </p>
          <p className="max-w-xs text-center font-mono text-[10px] text-muted-foreground/40">
            {this.state.error.message}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="mt-1 rounded border border-border px-2 py-1 font-mono text-[9px] text-muted-foreground/50 transition-colors hover:bg-muted/30 hover:text-foreground"
          >
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
