import { Eyebrow } from "@/components/atoms/Eyebrow";
import { InlineBanner } from "@/components/molecules/InlineBanner";
import { ShortcutKeys } from "@/components/molecules/ShortcutKeys";
import { getShortcut, type ShortcutId } from "@/lib/shortcuts";

const TIPS: { id: ShortcutId; description: string }[] = [
  { id: "command-palette", description: "Command palette (Ctrl+K only outside a terminal)" },
  { id: "show-shortcuts", description: "All keyboard shortcuts" },
  { id: "next-blocked", description: "Jump to the next session that needs you" },
];

type Props = {
  onDismiss: () => void;
};

export function OnboardingTips({ onDismiss }: Props) {
  return (
    <InlineBanner
      tone="info"
      onDismiss={onDismiss}
      dismissLabel="Dismiss tips"
      aria-labelledby="onboarding-tips-title"
      role="region"
      className="items-start rounded-md border px-3 py-2 text-left"
    >
      <div className="flex flex-1 flex-col gap-1.5">
        <Eyebrow id="onboarding-tips-title" tone="section">
          Tips
        </Eyebrow>
        <ul className="flex flex-col gap-1">
          {TIPS.map(({ id, description }) => (
            <li key={id} className="flex items-center gap-2">
              <ShortcutKeys keys={getShortcut(id).keys} />
              <span className="font-mono text-micro text-muted-foreground">{description}</span>
            </li>
          ))}
        </ul>
      </div>
    </InlineBanner>
  );
}
