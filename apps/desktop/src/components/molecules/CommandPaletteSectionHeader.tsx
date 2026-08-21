import { Eyebrow } from "@/components/atoms/Eyebrow";

type Props = {
  label: string;
};

export function CommandPaletteSectionHeader({ label }: Props) {
  return (
    <li role="presentation" className="px-4 pb-1 pt-1.5">
      <Eyebrow tone="section" className="font-medium">{label}</Eyebrow>
    </li>
  );
}
