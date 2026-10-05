import { Chip } from "@/components/atoms/Chip";

type Props = {
  ahead: number;
  behind: number;
};

const commits = (n: number) => `${n} commit${n === 1 ? "" : "s"}`;

export function AheadBehindChips({ ahead, behind }: Props) {
  return (
    <>
      {ahead > 0 && (
        <Chip tone="info" variant="outline" size="2xs" className="font-mono" title={`${commits(ahead)} ahead of upstream`}>
          ↑{ahead}
        </Chip>
      )}
      {behind > 0 && (
        <Chip tone="warning" variant="outline" size="2xs" className="font-mono" title={`${commits(behind)} behind upstream`}>
          ↓{behind}
        </Chip>
      )}
    </>
  );
}
