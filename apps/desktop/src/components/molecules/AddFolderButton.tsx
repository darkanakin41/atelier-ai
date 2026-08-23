import { FolderPlus } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = {
  label: string;
  onClick: () => void;
};

export function AddFolderButton({ label, onClick }: Props) {
  return (
    <Button variant="outline" size="sm" onClick={onClick} className="justify-start gap-2">
      <FolderPlus className="size-3.5 shrink-0 text-muted-foreground" />
      {label}
    </Button>
  );
}
