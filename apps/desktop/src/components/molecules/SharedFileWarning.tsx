import type { Ref } from "react";
import { StatusDot } from "@/components/atoms/StatusDot";
import { InlineBanner } from "@/components/molecules/InlineBanner";
import { Button } from "@/components/ui/button";
import { plural } from "@/lib/machineList";

type Props = {
  leftName: string;
  rightName: string;
  projectName: string;
  shared: number;
  overlapping: number;
  onCompare: () => void;
  onDismiss: () => void;
  dismissRef: Ref<HTMLButtonElement>;
};

export function SharedFileWarning({ leftName, rightName, projectName, shared, overlapping, onCompare, onDismiss, dismissRef }: Props) {
  const names = `${leftName} and ${rightName}`;
  return (
    <InlineBanner tone="attention" className="flex-wrap gap-x-3 rounded-md border px-3 py-2">
      <span aria-hidden="true" className="flex">
        <StatusDot status="blocked" />
      </span>
      <p className="min-w-0 flex-1 basis-64 break-words text-xs text-muted-foreground">
        <strong className="font-semibold text-foreground">
          {names} both change {plural(shared, "file")}
        </strong>{" "}
        in {projectName}. {shared === 1 ? "They change the same lines." : `The same lines in ${overlapping} of them.`}
      </p>
      <Button size="xs" variant="outline" onClick={onCompare} aria-label={`Compare ${names}`}>
        Compare
      </Button>
      <Button ref={dismissRef} size="xs" variant="ghost" onClick={onDismiss} aria-label={`Dismiss the warning about ${names}`}>
        Dismiss
      </Button>
    </InlineBanner>
  );
}
