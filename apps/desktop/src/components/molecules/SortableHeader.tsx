type Props = {
  label: string;
  active: boolean;
  dir: "asc" | "desc";
  onClick: () => void;
};

export function SortableHeader({ label, active, dir, onClick }: Props) {
  return (
    <th className="px-2 py-1.5 text-left">
      <button
        type="button"
        className="font-mono text-[9px] tracking-[0.1em] text-muted-foreground/60 uppercase"
        onClick={onClick}
      >
        {label}
        {active ? (dir === "asc" ? " ▲" : " ▼") : ""}
      </button>
    </th>
  );
}
