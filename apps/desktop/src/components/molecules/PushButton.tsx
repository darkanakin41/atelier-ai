import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

// Longer than the slowest double-click setting, so the second click of one on
// Commit cannot land on the Push button that takes its place.
export const PUSH_ARM_DELAY_MS = 1000;

type Props = { label: string; pushing: boolean; onPush: () => void };

/** Disabled for a moment every time it appears, as it can take the place of another button. */
export function PushButton({ label, pushing, onPush }: Props) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), PUSH_ARM_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <Button type="button" size="sm" disabled={pushing || !armed} onClick={onPush}>
      {pushing ? "Pushing…" : label}
    </Button>
  );
}
