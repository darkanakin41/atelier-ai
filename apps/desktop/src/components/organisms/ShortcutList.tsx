import { Eyebrow } from "@/components/atoms/Eyebrow";
import { ShortcutKeys } from "@/components/molecules/ShortcutKeys";
import type { ShortcutGroup } from "@/lib/settingsSearch";

type Props = {
  groups: ShortcutGroup[];
  className?: string;
};

export function ShortcutList({ groups, className }: Props) {
  return (
    <div className={className}>
      {groups.map((group) => (
        <section key={group.scope} className="break-inside-avoid mb-5 flex flex-col gap-1.5">
          <Eyebrow tone="section" className="font-medium">
            {group.title}
          </Eyebrow>
          <ul>
            {group.shortcuts.map((shortcut) => (
              <li
                key={shortcut.id}
                className="flex items-center justify-between gap-4 border-b border-border/40 py-1.5 last:border-0"
              >
                <span className="font-mono text-micro text-muted-foreground">{shortcut.label}</span>
                <ShortcutKeys keys={shortcut.keys} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
