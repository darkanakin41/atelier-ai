import { Button } from "@/components/ui/button";
import { RemoteFolderPicker } from "@/components/RemoteFolderPicker";

type Props = {
  host: string;
  onSelect: (folder: string) => void;
  onEditHost?: () => void;
  onCancel: () => void;
};

export function RemoteFolderForm({ host, onSelect, onEditHost, onCancel }: Props) {
  return (
    <div className="flex flex-col gap-2">
      <RemoteFolderPicker host={host} onSelect={onSelect} onEditHost={onEditHost} />
      <Button variant="outline" size="sm" className="self-start" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}
