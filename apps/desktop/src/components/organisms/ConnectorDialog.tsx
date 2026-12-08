import { useEffect, useId, useState, type FormEvent } from "react";
import { Lock, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { IconButton } from "@/components/atoms/IconButton";
import { TextField } from "@/components/molecules/TextField";
import { connectorSecretsStatus, type SecretStatus } from "@/lib/connectorIpc";
import {
  AUTH_LABELS,
  TRANSPORT_LABELS,
  connectorDraftError,
  emptyConnector,
  sameTarget,
  secretChanges,
  secretNames,
  secretRowsError,
  type ConnectorAuth,
  type ConnectorDefinition,
  type ConnectorTransport,
  type SecretRow,
} from "@/lib/connectors";
import { parseError } from "@/lib/error";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial?: ConnectorDefinition;
  catalog: ConnectorDefinition[];
  onSave: (connector: ConnectorDefinition) => Promise<void>;
  onSaveSecrets: (connector: ConnectorDefinition, values: Record<string, string>, removed: string[]) => Promise<void>;
};

// Mount it with a fresh key per opening so the fields start from `initial`.
export function ConnectorDialog({ open, onOpenChange, initial, catalog, onSave, onSaveSecrets }: Props) {
  const editing = initial !== undefined;
  const start = initial ?? emptyConnector();
  const [draft, setDraft] = useState(start);
  const [argsText, setArgsText] = useState(start.args.join("\n"));
  const [rows, setRows] = useState<SecretRow[]>(secretNames(start).map((name) => ({ name, value: "" })));
  const [stored, setStored] = useState<Record<string, SecretStatus>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [inCatalog, setInCatalog] = useState(editing);
  const transportId = useId();
  const authId = useId();
  const argsId = useId();

  useEffect(() => {
    if (!initial) return;
    let live = true;
    connectorSecretsStatus(initial)
      .then((status) => live && setStored(status))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [initial]);

  const stdio = draft.transport === "stdio";
  const names = rows.map((r) => r.name.trim()).filter(Boolean);
  const connector: ConnectorDefinition = {
    ...draft,
    name: draft.name.trim(),
    url: stdio ? "" : draft.url.trim(),
    command: stdio ? draft.command.trim() : "",
    args: stdio ? argsText.split("\n").map((a) => a.trim()).filter(Boolean) : [],
    envVars: stdio && draft.auth === "secret" ? names : [],
    headers: !stdio && draft.auth === "secret" ? names : [],
  };
  // A stored secret is bound to the command or URL it was saved for: once
  // either changes, saving needs every value again to bind it to the new one.
  const retargeted = editing && !sameTarget(start, connector);
  const usable = Object.fromEntries(
    Object.entries(stored).map(([name, status]) => [name, status === "stored" && !retargeted]),
  );
  const needsReentry = rows.some((r) => {
    const status = stored[r.name.trim()];
    return !r.value && (status === "unbound" || (status === "stored" && retargeted));
  });
  const error =
    connectorDraftError(connector, catalog, inCatalog) ?? (draft.auth === "secret" ? secretRowsError(rows, usable) : null);

  function setTransport(transport: ConnectorTransport) {
    setDraft((d) => ({ ...d, transport, auth: transport === "stdio" && d.auth === "oauth" ? "none" : d.auth }));
  }

  function setAuth(auth: ConnectorAuth) {
    setDraft((d) => ({ ...d, auth }));
    if (auth === "secret" && rows.length === 0) setRows([{ name: "", value: "" }]);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (error) return;
    setSaving(true);
    setSaveError(null);
    const { values, removed } = secretChanges(secretNames(start), draft.auth === "secret" ? rows : []);
    // Catalog first: secrets bound to a target the catalog lacks are orphaned,
    // while a catalog entry without its secrets shows them missing and recovers.
    try {
      await onSave(connector);
      setInCatalog(true);
    } catch (err) {
      setSaveError(parseError(err));
      setSaving(false);
      return;
    }
    try {
      await onSaveSecrets(connector, values, removed);
      onOpenChange(false);
    } catch (err) {
      setSaveError(`Saved ${connector.name}, but couldn't store its secrets: ${parseError(err)}`);
    } finally {
      setSaving(false);
    }
  }

  const secretLabel = stdio ? "Environment variables" : "Headers";
  // A new connector starts empty; its first error waits for a name.
  const shownError = saveError ?? (editing || draft.name.trim() ? error : null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 sm:max-w-xl">
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${start.name}` : "New connector"}</DialogTitle>
            <DialogDescription>
              Atelier adds it with claude mcp at user scope, in every Claude account of the machines whose profile lists
              it.
            </DialogDescription>
          </DialogHeader>
          <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto">
            <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-4">
              <TextField
                label="Name"
                value={draft.name}
                placeholder="playwright"
                disabled={inCatalog}
                onChange={(name) => setDraft((d) => ({ ...d, name }))}
              />
              <div className="flex flex-col gap-2">
                <Eyebrow as={Label} htmlFor={transportId} tone="field">
                  Transport
                </Eyebrow>
                <Select value={draft.transport} onValueChange={(v) => setTransport(v as ConnectorTransport)}>
                  <SelectTrigger id={transportId} size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(TRANSPORT_LABELS) as ConnectorTransport[]).map((t) => (
                      <SelectItem key={t} value={t}>
                        {TRANSPORT_LABELS[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {stdio ? (
              <>
                <TextField
                  label="Command"
                  value={draft.command}
                  placeholder="npx"
                  onChange={(command) => setDraft((d) => ({ ...d, command }))}
                />
                <div className="flex flex-col gap-2">
                  <Eyebrow as={Label} htmlFor={argsId} tone="field">
                    Arguments, one per line
                  </Eyebrow>
                  <Textarea
                    id={argsId}
                    name="connector-args"
                    value={argsText}
                    placeholder="@playwright/mcp@latest"
                    onChange={(e) => setArgsText(e.target.value)}
                    className="font-mono text-xs"
                  />
                </div>
              </>
            ) : (
              <TextField
                label="URL"
                value={draft.url}
                placeholder="https://mcp.example.com/mcp"
                onChange={(url) => setDraft((d) => ({ ...d, url }))}
              />
            )}
            <div className="flex flex-col gap-2">
              <Eyebrow as={Label} htmlFor={authId} tone="field">
                Auth
              </Eyebrow>
              <Select value={draft.auth} onValueChange={(v) => setAuth(v as ConnectorAuth)}>
                <SelectTrigger id={authId} size="sm" className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(AUTH_LABELS) as ConnectorAuth[]).map((a) => (
                    <SelectItem key={a} value={a} disabled={a === "oauth" && stdio}>
                      {AUTH_LABELS[a]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {draft.auth === "oauth" && (
                <p className="text-xs text-subtle-foreground">
                  Atelier registers it; you sign in once per machine with /mcp in Claude Code.
                </p>
              )}
            </div>
            {draft.auth === "secret" && (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-xs font-medium text-muted-foreground">{secretLabel}</legend>
                {rows.map((row, i) => {
                  const status = stored[row.name.trim()];
                  const placeholder = usable[row.name.trim()]
                    ? "Stored in the keychain"
                    : status === "stored" || status === "unbound"
                      ? "Enter again for this server"
                      : "Value";
                  return (
                    <div key={i} className="flex items-center gap-2">
                      <Input
                        name={`secret-name-${i}`}
                        aria-label={`${stdio ? "Variable" : "Header"} name`}
                        value={row.name}
                        placeholder={stdio ? "GITHUB_TOKEN" : "Authorization"}
                        onChange={(e) => setRows(rows.map((r, ri) => (ri === i ? { ...r, name: e.target.value } : r)))}
                        className="h-8 flex-1 font-mono text-xs"
                      />
                      <Input
                        name={`secret-value-${i}`}
                        type="password"
                        autoComplete="off"
                        aria-label={`Value of ${row.name.trim() || "this secret"}`}
                        value={row.value}
                        placeholder={placeholder}
                        onChange={(e) => setRows(rows.map((r, ri) => (ri === i ? { ...r, value: e.target.value } : r)))}
                        className="h-8 flex-1 font-mono text-xs"
                      />
                      <IconButton
                        icon={X}
                        label={`Remove ${row.name.trim() || "this secret"}`}
                        size="md"
                        onClick={() => setRows(rows.filter((_, ri) => ri !== i))}
                      />
                    </div>
                  );
                })}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="gap-1.5 self-start"
                  onClick={() => setRows([...rows, { name: "", value: "" }])}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  Add {stdio ? "variable" : "header"}
                </Button>
                {needsReentry && (
                  <p className="text-xs text-muted-foreground">
                    {retargeted
                      ? "The command or URL changed: enter each secret again. Atelier sends a secret only to the server it was saved for."
                      : "Some secrets were saved for another command or URL, or by an older Atelier: enter them again."}
                  </p>
                )}
                <p className="flex items-start gap-2 text-xs text-subtle-foreground">
                  <Lock className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                  Values go to the OS keychain and reach claude on stdin at sync time. Atelier never shows them again;
                  leave a stored one empty to keep it.
                </p>
                <p className="text-xs text-subtle-foreground">
                  Sync writes the values in plain text into each Claude account's .claude.json on the target machine.
                </p>
              </fieldset>
            )}
          </div>
          {shownError && (
            <p role="alert" className="text-sm text-destructive">
              {shownError}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !!error}>
              {saving ? "Saving…" : editing ? "Save connector" : "Add connector"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
