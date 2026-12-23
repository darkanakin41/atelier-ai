import type { ReactNode } from "react";
import { EmptyState } from "@/components/atoms/EmptyState";
import { LoadingState } from "@/components/atoms/LoadingState";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";
import type { DiffLoad } from "@/lib/workspaceCompare";

type Props = {
  hasWorkspace: boolean;
  diff: DiffLoad;
  onRetry: () => void;
  children: ReactNode;
};

/** Shows `children` only once this side's diff has loaded. */
export function CompareSideStatus({ hasWorkspace, diff, onRetry, children }: Props) {
  if (!hasWorkspace) {
    return <EmptyState title="Workspace not found." description="Pick another workspace for this side." />;
  }
  if (diff.status === "error") {
    return <AsyncStatusIndicator status="error" error={diff.error} subject="diff" onRetry={onRetry} />;
  }
  if (diff.status !== "ready") return <LoadingState label="Loading diff…" />;
  return children;
}
