import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/atoms/IconButton";
import { Eyebrow } from "@/components/atoms/Eyebrow";

type Props = {
  value: string | undefined;
  onChange: (path: string | undefined) => void;
};

export function PreviewBrowserPathRow({ value, onChange }: Props) {
  async function pickExecutable() {
    const result = await open({
      multiple: false,
      filters: [
        { name: "Executable", extensions: ["exe"] },
        { name: "All files", extensions: ["*"] },
      ],
    });
    if (typeof result === "string") onChange(result);
  }

  return (
    <div className="flex flex-col gap-2">
      <Eyebrow as="span" tone="field">Preview browser executable</Eyebrow>
      <div className="flex items-center gap-1.5">
        <span
          title={value}
          className="min-w-0 flex-1 truncate rounded-md border border-border bg-muted/20 px-2 py-1 font-mono text-xs text-muted-foreground"
        >
          {value ?? "Auto-detected"}
        </span>
        {value && (
          <IconButton
            icon={X}
            label="Reset to auto-detect"
            size="md"
            onClick={() => onChange(undefined)}
          />
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={() => void pickExecutable()}
          className="shrink-0 gap-2"
        >
          <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
          Browse…
        </Button>
      </div>
      <p className="font-mono text-micro text-subtle-foreground">
        Overrides automatic browser detection used by the preview pane. Takes effect the next
        time the preview browser starts (existing sessions keep the browser already launched).
      </p>
    </div>
  );
}
