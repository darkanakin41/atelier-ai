import { useId } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Eyebrow } from "@/components/atoms/Eyebrow";

type Props = {
  value: string;
  onChange: (path: string) => void;
  /** Called with a settled path — on blur, or right after picking a file. */
  onValidate: (path: string) => void;
  error?: string;
};

export function IdentityFileField({ value, onChange, onValidate, error }: Props) {
  const inputId = useId();

  async function pickKey() {
    const result = await open({ multiple: false, directory: false });
    if (typeof result === "string") {
      onChange(result);
      onValidate(result);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Eyebrow as={Label} htmlFor={inputId} tone="field">
        Identity file
      </Eyebrow>
      <div className="flex items-center gap-1.5">
        <Input
          id={inputId}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => onValidate(value)}
          placeholder="optional, e.g. C:\Users\me\.ssh\id_ed25519"
          className="min-w-0 flex-1 font-mono text-xs"
        />
        <Button variant="outline" size="sm" onClick={() => void pickKey()} className="shrink-0 gap-2">
          <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
          Browse…
        </Button>
      </div>
      {error && <p className="font-mono text-micro text-destructive">{error}</p>}
    </div>
  );
}
