import { open as openFolderDialog } from "@tauri-apps/plugin-dialog";
import { FolderOpen } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { RemoteFolderPicker } from "@/components/RemoteFolderPicker";

type Props = {
  // undefined = this machine, picked with the native folder dialog.
  host?: string;
  // Where the picker opens, e.g. the machine's workspace root. Defaults to home.
  startPath?: string;
  folder: string;
  onChange: (folder: string) => void;
  "aria-labelledby": string;
};

export function WorkspaceFolderField({ host, folder, startPath, onChange, "aria-labelledby": labelledBy }: Props) {
  async function pickLocal() {
    try {
      const picked = await openFolderDialog({ directory: true, multiple: false, defaultPath: startPath });
      if (typeof picked === "string") onChange(picked);
    } catch {
      toast.error("Couldn't open folder");
    }
  }

  return (
    <div role="group" aria-labelledby={labelledBy} className="flex flex-col gap-1.5">
      {folder ? (
        <div className="flex items-center gap-1.5">
          <TruncatedText
            value={folder}
            className="min-w-0 flex-1 rounded-md border border-border bg-muted/20 px-2 py-1 font-mono text-xs"
          />
          <Button variant="outline" size="sm" onClick={() => (host ? onChange("") : void pickLocal())}>
            Change
          </Button>
        </div>
      ) : host ? (
        <RemoteFolderPicker host={host} initialPath={startPath} onSelect={onChange} />
      ) : (
        <Button variant="outline" size="sm" className="w-fit gap-1.5" onClick={() => void pickLocal()}>
          <FolderOpen className="size-3.5" />
          Choose folder…
        </Button>
      )}
    </div>
  );
}
