import { useEffect, useState } from "react";
import { Keyboard, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { IconButton } from "@/components/atoms/IconButton";
import { ShortcutKeys } from "@/components/molecules/ShortcutKeys";
import {
  chordFromEvent,
  shortcutConflict,
  type ShortcutGroup,
  type ShortcutId,
} from "@/lib/shortcuts";

type Props = {
  groups: ShortcutGroup[];
  className?: string;
  overrides?: Record<string, string>;
  onChange?: (id: ShortcutId, chord: string | null) => void;
};

export function ShortcutList({ groups, className, overrides, onChange }: Props) {
  const [capturingId, setCapturingId] = useState<ShortcutId | null>(null);

  useEffect(() => {
    if (!capturingId || !onChange) return;
    const handler = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        setCapturingId(null);
        return;
      }
      const chord = chordFromEvent(event);
      if (!chord) {
        toast.error("Use a modifier (Ctrl, Alt or Meta) or a function key");
        return;
      }
      const conflict = shortcutConflict(capturingId, chord);
      if (conflict) {
        toast.error(`Already used by ${conflict.label}`);
        return;
      }
      onChange(capturingId, chord);
      setCapturingId(null);
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [capturingId, onChange]);

  return (
    <div className={className}>
      {groups.map((group) => (
        <section key={group.scope} className="break-inside-avoid mb-5 flex flex-col gap-1.5">
          <Eyebrow tone="section" className="font-medium">
            {group.title}
          </Eyebrow>
          <ul>
            {group.shortcuts.map((shortcut) => {
              const capturing = capturingId === shortcut.id;
              const overridden = !!overrides?.[shortcut.id];
              return (
                <li
                  key={shortcut.id}
                  className="flex min-h-8 items-center justify-between gap-4 border-b border-border/40 py-1.5 last:border-0"
                >
                  <span className="font-mono text-xs text-muted-foreground">{shortcut.label}</span>
                  <span className="flex shrink-0 items-center gap-1">
                    {capturing ? (
                      <span className="font-mono text-xs text-signal-amber">
                        Press keys… <span className="text-subtle-foreground">Esc</span>
                      </span>
                    ) : (
                      <ShortcutKeys keys={shortcut.keys} />
                    )}
                    {onChange && !shortcut.displayOnly && !capturing && (
                      <IconButton
                        icon={Keyboard}
                        label={`Change ${shortcut.label}`}
                        size="sm"
                        onClick={() => setCapturingId(shortcut.id)}
                      />
                    )}
                    {onChange && overridden && !capturing && (
                      <IconButton
                        icon={RotateCcw}
                        label={`Reset ${shortcut.label}`}
                        size="sm"
                        onClick={() => onChange(shortcut.id, null)}
                      />
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
