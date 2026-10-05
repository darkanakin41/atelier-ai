import { ArrowLeft } from "lucide-react";
import { Eyebrow } from "@/components/atoms/Eyebrow";

type Props = {
  onClick: () => void;
};

export function BackLink({ onClick }: Props) {
  return (
    <Eyebrow
      as="button"
      type="button"
      onClick={onClick}
      size="md"
      tone="field"
      className="mb-4 flex w-fit items-center gap-1.5 hover:text-foreground"
    >
      <ArrowLeft className="size-3.5" />
      Back
    </Eyebrow>
  );
}
