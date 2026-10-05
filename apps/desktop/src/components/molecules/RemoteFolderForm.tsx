import { Button } from "@/components/ui/button";
import { RemoteFolderPicker } from "@/components/RemoteFolderPicker";

type Props = {
  host: string;
  value: string;
  onChange: (folder: string) => void;
  onEditHost?: () => void;
  submitLabel: string;
  onSubmit: () => void;
  onCancel: () => void;
};

export function RemoteFolderForm({ host, value, onChange, onEditHost, submitLabel, onSubmit, onCancel }: Props) {
  return (
    <div className="flex flex-col gap-2">
      <RemoteFolderPicker host={host} value={value} onChange={onChange} onEditHost={onEditHost} />
      <div className="flex gap-1.5">
        <Button size="sm" disabled={!value} onClick={onSubmit}>
          {submitLabel}
        </Button>
        <Button size="sm" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
