import { Kbd } from "@/components/atoms/Kbd";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { InlineBanner } from "@/components/molecules/InlineBanner";

const TIPS: { keys: string[]; description: string }[] = [
  { keys: ["Ctrl", "K"], description: "Command palette" },
  { keys: ["?"], description: "All keyboard shortcuts" },
  { keys: ["Ctrl", "Enter"], description: "Jump to the next session that needs you" },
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
          {TIPS.map(({ keys, description }) => (
            <li key={description} className="flex items-center gap-2">
              <span className="flex items-center gap-1">
                {keys.map((key) => (
                  <Kbd key={key}>{key}</Kbd>
                ))}
              </span>
              <span className="font-mono text-micro text-muted-foreground">{description}</span>
            </li>
          ))}
        </ul>
      </div>
    </InlineBanner>
  );
}
