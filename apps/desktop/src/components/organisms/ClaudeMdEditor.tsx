import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { parseError, isNotFoundError } from "@/lib/error";
import { localOrRemote } from "@/lib/workspaceIpc";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { Button } from "@/components/ui/button";

const EDITABLE_FILES = [
  { label: "CLAUDE.md", relPath: "CLAUDE.md" },
  { label: "AGENTS.md", relPath: "AGENTS.md" },
  { label: "GEMINI.md", relPath: "GEMINI.md" },
  { label: "scratch-memory.md", relPath: ".atelier/scratch-memory.md" },
] as const;
type EditableFile = (typeof EDITABLE_FILES)[number]["label"];

type Status = "loading" | "ready" | "error";

type Props = {
  folder: string;
  remoteHost?: string;
};

export function ClaudeMdEditor({ folder, remoteHost }: Props) {
  const [selectedFile, setSelectedFile] = useState<EditableFile>("CLAUDE.md");
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const relPath = EDITABLE_FILES.find((f) => f.label === selectedFile)!.relPath;
  const path = `${folder}/${relPath}`;
  const currentPathRef = useRef(path);
  currentPathRef.current = path;

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    setError(null);
    setSaveError(null);

    const [cmd, args] = localOrRemote(remoteHost, "local_read_file", "remote_read_file", { path });
    invoke<string>(cmd, args)
      .then((c) => {
        if (cancelled) return;
        setContent(c);
        setSavedContent(c);
        setStatus("ready");
      })
      .catch((e) => {
        if (cancelled) return;
        if (isNotFoundError(e)) {
          setContent("");
          setSavedContent("");
          setStatus("ready");
        } else {
          setError(parseError(e));
          setStatus("error");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [path, remoteHost]);

  const dirty = content !== savedContent;

  const handleSave = useCallback(() => {
    const savingPath = path;
    const savingContent = content;
    setSaving(true);
    setSaveError(null);
    const [cmd, args] =
      !remoteHost && selectedFile === "scratch-memory.md"
        ? (["write_atelier_file", { folder, relPath, content: savingContent }] as const)
        : localOrRemote(remoteHost, "write_text_file", "remote_write_text_file", {
            path: savingPath,
            content: savingContent,
          });
    invoke(cmd, args)
      .then(() => {
        if (currentPathRef.current === savingPath) setSavedContent(savingContent);
      })
      .catch((e) => {
        if (currentPathRef.current === savingPath) setSaveError(parseError(e));
      })
      .finally(() => setSaving(false));
  }, [remoteHost, path, content, selectedFile, folder, relPath]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "s") {
      e.preventDefault();
      if (dirty && !saving) handleSave();
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <ConsoleCardHeader className="flex shrink-0 items-center gap-1 border-b border-border">
        {EDITABLE_FILES.map((f) => (
          <button
            key={f.label}
            type="button"
            onClick={() => setSelectedFile(f.label)}
            style={f.label === selectedFile ? { backgroundColor: "var(--primary-glow)", color: "var(--primary)" } : undefined}
            className={cn(
              "rounded-sm px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider transition-colors",
              f.label === selectedFile
                ? "border border-[var(--primary)]/30"
                : "border border-transparent text-muted-foreground/40 hover:text-muted-foreground/70",
            )}
          >
            {f.label}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2">
          {saveError ? (
            <span className="font-mono text-[9px] text-destructive/60" title={saveError}>
              save failed
            </span>
          ) : (
            status === "ready" && (
              <span className="font-mono text-[9px] text-muted-foreground/40">
                {saving ? "saving…" : dirty ? "unsaved" : "saved"}
              </span>
            )
          )}
          <Button size="xs" variant="outline" onClick={handleSave} disabled={status !== "ready" || saving || !dirty}>
            {saving ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}
            Save
          </Button>
        </div>
      </ConsoleCardHeader>

      {status === "loading" ? (
        <div className="flex flex-1 items-center justify-center">
          <Loader2 className="size-4 animate-spin text-muted-foreground/30" />
        </div>
      ) : status === "error" ? (
        <p className="px-3 py-2 font-mono text-[10px] text-destructive/60" title={error ?? undefined}>
          {error}
        </p>
      ) : (
        <textarea
          id="claude-md-editor"
          aria-label={`Edit ${selectedFile}`}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          onKeyDown={handleKeyDown}
          spellCheck={false}
          placeholder={`No ${selectedFile} yet — start typing to create it.`}
          className="flex-1 resize-none bg-transparent p-3 font-mono text-[11px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/30"
        />
      )}
    </div>
  );
}
