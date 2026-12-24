export type CommitDraft = { summary: string; body: string };

export const EMPTY_COMMIT_DRAFT: CommitDraft = { summary: "", body: "" };

/** Commit messages being written, by workspace and root, as hiding the panel unmounts the commit bar. */
export const commitDrafts = new Map<string, CommitDraft>();
