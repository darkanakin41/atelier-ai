import { Component, type ReactNode } from "react";
import { Eyebrow } from "@/components/atoms/Eyebrow";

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
          <Eyebrow as="p" size="md" className="font-semibold text-destructive">
            {this.props.label ?? "Error"}
          </Eyebrow>
          <p className="max-w-xs text-center font-mono text-micro text-subtle-foreground">
            {this.state.error.message}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="mt-1 rounded-md border border-border px-2 py-1 font-mono text-micro text-subtle-foreground transition-colors hover:bg-muted/30 hover:text-foreground"
          >
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
