import { useCallback, useEffect, useRef, useState } from "react";
import { hasCommittedWork } from "@/lib/branchReview";
import { parseError } from "@/lib/error";
import type { GitDiff, ReviewScope } from "@/lib/gitDiff";
import { useBranchBase } from "@/lib/useBranchBase";
import { PANEL_REVEAL_EVENT, type PanelRevealDetail } from "@/lib/workspacePanelTab";

export type SectionState<T> = {
  status: "idle" | "loading" | "done" | "error";
  data: T | null;
  error: string | null;
};

/** `base` is the commit that the diff was read from, in the Branch scope only. */
export type DiffSection = SectionState<GitDiff> & { base?: string };

const DIFF_NOT_READ: SectionState<GitDiff> = { status: "loading", data: null, error: null };

const isClean = ({ data }: DiffSection) => data?.length === 0 && !data.untrackedError;

type Options = {
  workspaceId: string;
  folder: string;
  remoteHost?: string;
  /** The review is on screen. */
  shown: boolean;
  /** The last diff that was read, for whichever scope. */
  diff: DiffSection;
  /** Called when Branch takes the place of another scope, or is picked again. */
  onShowBranch: () => void;
};

/** What the review of a folder shows: the scope, the base of its branch, and the diff once it is about both. */
export function useReviewScope({ workspaceId, folder, remoteHost, shown, diff, onShowBranch }: Options) {
  const [scope, setScope] = useState<ReviewScope>("all");
  const scopeRef = useRef(scope);
  useEffect(() => {
    scopeRef.current = scope;
  }, [scope]);

  const { data: branchBase, error: baseError, reload: reloadBase } = useBranchBase(folder, remoteHost, { auto: false });
  const baseFailedRef = useRef(false);
  useEffect(() => {
    baseFailedRef.current = baseError !== null;
  }, [baseError]);
  const retryFailedBase = useCallback(async () => {
    if (baseFailedRef.current) await reloadBase();
  }, [reloadBase]);
  const baseCommit = scope === "branch" ? branchBase?.commit ?? undefined : undefined;

  // Each opening of the review picks its scope once, from an "all" diff and a
  // branch base both read for it, unless the user picks one first.
  const openingRef = useRef(0);
  const [opening, setOpening] = useState<number | null>(null);
  const [openingBase, setOpeningBase] = useState<{ opening: number; hasWork: boolean } | null>(null);
  const [reviewRequests, setReviewRequests] = useState(0);
  const openedForRef = useRef("");
  const scopePickedRef = useRef(false);

  const pickScope = useCallback((picked: ReviewScope) => {
    scopePickedRef.current = true;
    setOpening(null);
    setScope(picked);
    if (picked !== "branch") return;
    void reloadBase();
    onShowBranch();
  }, [reloadBase, onShowBranch]);

  useEffect(() => {
    const onReveal = (e: Event) => {
      const { workspaceId: revealed, tab } = (e as CustomEvent<PanelRevealDetail>).detail;
      if (revealed !== workspaceId || tab !== "diff") return;
      setScope("all");
      setReviewRequests((n) => n + 1);
    };
    window.addEventListener(PANEL_REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(PANEL_REVEAL_EVENT, onReveal);
  }, [workspaceId]);

  useEffect(() => {
    const openedFor = JSON.stringify([workspaceId, folder, remoteHost, reviewRequests]);
    if (openedForRef.current !== openedFor) {
      openedForRef.current = openedFor;
      scopePickedRef.current = false;
      setScope("all");
      setOpening(null);
    } else if (shown && scopeRef.current === "branch") {
      void reloadBase();
      return;
    }
    if (!shown || scopePickedRef.current) return;
    const id = ++openingRef.current;
    setOpening(id);
    void reloadBase().then((base) => {
      if (openingRef.current === id) setOpeningBase({ opening: id, hasWork: hasCommittedWork(base) });
    });
  }, [shown, workspaceId, folder, remoteHost, reviewRequests, reloadBase]);

  useEffect(() => {
    // An older diff is "loading" by now: the caller reads it again for the new opening.
    if (opening === null) return;
    if (diff.status !== "done" && diff.status !== "error") return;
    if (isClean(diff) && openingBase?.opening !== opening) return;
    if (isClean(diff) && openingBase?.hasWork) {
      setScope("branch");
      onShowBranch();
    }
    setOpening(null);
  }, [opening, openingBase, diff, onShowBranch]);

  let shownDiff: SectionState<GitDiff> = diff;
  if (scope === "branch" && baseError) {
    shownDiff = { status: "error", data: null, error: parseError(baseError) };
  } else if (diff.base !== baseCommit || (scope === "branch" && !baseCommit)) {
    // It was read from another commit, so it would pass for what this scope shows.
    shownDiff = DIFF_NOT_READ;
  } else if (opening !== null && isClean(diff)) {
    // "No changes" may be about to give way to the branch.
    shownDiff = DIFF_NOT_READ;
  }

  return { scope, scopeRef, pickScope, branchBase, baseCommit, reloadBase, retryFailedBase, reviewRequests, shownDiff };
}
