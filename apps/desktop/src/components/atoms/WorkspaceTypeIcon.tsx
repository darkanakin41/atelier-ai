import { Kanban } from "lucide-react";

type Props = {
  type: "workbench" | "board";
  className?: string;
};

export function WorkspaceTypeIcon({ type, className }: Props) {
  if (type !== "board") return null;
  return <Kanban className={className} />;
}
