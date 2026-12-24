import { Chip } from "@/components/atoms/Chip";
import { plural } from "@/lib/machineList";

type Props = {
  ahead: number;
  behind: number;
};

export function AheadBehindChips({ ahead, behind }: Props) {
  return (
    <>
      {ahead > 0 && (
        <Chip tone="info" variant="outline" className="font-mono" title={`${plural(ahead, "commit")} ahead of upstream`}>
          ↑{ahead}
        </Chip>
      )}
      {behind > 0 && (
        <Chip tone="warning" variant="outline" className="font-mono" title={`${plural(behind, "commit")} behind upstream`}>
          ↓{behind}
        </Chip>
      )}
    </>
  );
}
