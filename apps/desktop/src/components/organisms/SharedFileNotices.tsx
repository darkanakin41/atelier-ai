import { useRef, useState } from "react";
import { SharedFileNotice } from "@/components/molecules/SharedFileNotice";
import { SharedFileDialog } from "@/components/organisms/SharedFileDialog";
import type { SharedFileView } from "@/lib/sharedChanges";
import { useSharedChanges } from "@/store/sharedChanges";

type Props = {
  /** The file on screen, once for each folder that it is shared with. */
  shared: SharedFileView[];
  onIgnored: () => void;
};

export function SharedFileNotices({ shared, onIgnored }: Props) {
  const ignoreFile = useSharedChanges((s) => s.ignoreFile);
  const [open, setOpen] = useState<SharedFileView | null>(null);
  const openedFromRef = useRef<HTMLButtonElement | null>(null);

  return (
    <>
      {shared.map((view) => (
        <SharedFileNotice
          key={`${view.pair.key}:${view.otherName}:${view.otherPath}`}
          shared={view}
          onShowChanges={(event) => {
            openedFromRef.current = event.currentTarget;
            setOpen(view);
          }}
          onIgnore={() => {
            ignoreFile(view.pair.key, view.file);
            onIgnored();
          }}
        />
      ))}
      {open && (
        <SharedFileDialog shared={open} onClose={() => setOpen(null)} onRestoreFocus={() => openedFromRef.current?.focus()} />
      )}
    </>
  );
}
