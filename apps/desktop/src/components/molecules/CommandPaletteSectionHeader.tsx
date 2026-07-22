type Props = {
  label: string;
};

export function CommandPaletteSectionHeader({ label }: Props) {
  return (
    <li className="px-4 pb-1 pt-1.5">
      <span className="font-mono text-[9px] font-medium tracking-[0.15em] uppercase text-muted-foreground/30">
        {label}
      </span>
    </li>
  );
}
