import { Eyebrow } from "@/components/atoms/Eyebrow";

type Props = {
  label: string;
  active: boolean;
  dir: "asc" | "desc";
  onClick: () => void;
};

export function SortableHeader({ label, active, dir, onClick }: Props) {
  return (
    <th className="px-2 py-1.5 text-left">
      <Eyebrow as="button" type="button" tone="field" onClick={onClick}>
        {label}
        {active ? (dir === "asc" ? " ▲" : " ▼") : ""}
      </Eyebrow>
    </th>
  );
}
