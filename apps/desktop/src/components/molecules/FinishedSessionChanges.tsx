import { DiffStatCounts } from "@/components/atoms/DiffStatCounts";
import { sharedWithText, type SessionChanges } from "@/lib/finishedSessions";
import { plural } from "@/lib/machineList";

type Props = {
  changes: SessionChanges;
  sharedWith: string[];
};

/** How much a finished agent's folders changed since their last commit. */
export function FinishedSessionChanges({ changes, sharedWith }: Props) {
  if (changes.status === "reading") return <>Reading changes…</>;
  if (changes.status === "failed") return <>Could not read the changes</>;
  // Against the last commit, so the agent may still have committed its work.
  if (changes.files === 0) return <>No uncommitted changes</>;

  const { files, added, removed, atLeast } = changes;
  const counted = added > 0 || removed > 0;
  const shared = sharedWithText(sharedWith);
  return (
    <>
      <DiffStatCounts added={added} removed={removed} atLeast={atLeast} />
      {counted ? ` in ${plural(files, "file")}` : `${plural(files, "file")} changed`}
      {shared && `, ${shared}`}
    </>
  );
}
