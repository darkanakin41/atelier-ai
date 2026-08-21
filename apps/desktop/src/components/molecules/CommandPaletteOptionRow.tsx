import type { ReactNode } from "react";

type Props = {
  id: string;
  isActive: boolean;
  index: number;
  children: ReactNode;
};

export function CommandPaletteOptionRow({ id, isActive, index, children }: Props) {
  return (
    <li id={id} role="option" aria-selected={isActive} data-index={index}>
      {children}
    </li>
  );
}
