import { useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConnectionRow } from "@/components/molecules/ConnectionRow";
import { EmptyState } from "@/components/atoms/EmptyState";
import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { useAsyncList } from "@/lib/useAsyncList";
import { useBackend } from "@/store/backend";
import { useConfirm } from "@/lib/useConfirm";
import type { Connection, Provider } from "@atelier/shared";

const labelClass = "font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase";

export function IntegrationsTab() {
  const client = useBackend((s) => s.client);
  const { data: connections, status, reload } = useAsyncList<Connection>(() => client.getConnections(), {
    deps: [client],
  });

  const [name, setName] = useState("");
  const [provider, setProvider] = useState<Provider>("gitlab");
  const [baseUrl, setBaseUrl] = useState("");
  const [token, setToken] = useState("");
  const [email, setEmail] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const { confirm, confirmDialogJsx } = useConfirm();

  const isGenericProvider = provider !== "jira" && provider !== "github";

  const canAdd =
    name.trim() !== "" &&
    baseUrl.trim() !== "" &&
    token.trim() !== "" &&
    (provider !== "jira" || email.trim() !== "");

  const onAdd = async () => {
    try {
      await client.createConnection({
        id: crypto.randomUUID(),
        name,
        provider,
        baseUrl,
        token,
        email: email || undefined,
      });
    } catch {
      // Keep the fields so the user can retry; surface an actionable failure.
      setAddError("Failed to add connection — check your token and URL.");
      return;
    }
    setAddError(null);
    setName("");
    setProvider("gitlab");
    setBaseUrl("");
    setToken("");
    setEmail("");
    reload();
  };

  return (
    <div className="flex flex-col gap-6">
      {confirmDialogJsx}
      <div className="flex flex-col gap-2">
        <span className={labelClass}>Connections</span>
        {status === "loading" ? (
          <div className="flex justify-center py-2">
            <LoadingSpinner className="size-4" />
          </div>
        ) : status === "error" ? (
          <ErrorBanner message="Failed to load connections." onDismiss={reload} />
        ) : connections.length === 0 ? (
          <EmptyState title="No connections yet." className="items-start py-0 text-left" />
        ) : (
          <div className="flex flex-col">
            {connections.map((c) => (
              <ConnectionRow
                key={c.id}
                connection={c}
                onTest={() => client.testConnection(c.id)}
                onRemove={async () => {
                  const ok = await confirm({
                    title: "Remove connection?",
                    description: `This will delete "${c.name}" and cannot be undone.`,
                    confirmLabel: "Remove",
                    destructive: true,
                  });
                  if (!ok) return;
                  try {
                    await client.deleteConnection(c.id);
                    reload();
                  } catch {
                    // DELETE is idempotent; leave the list as-is on failure.
                  }
                }}
              />
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3 border-t border-border/40 pt-4">
        <span className={labelClass}>Add connection</span>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="integration-name" className={labelClass}>
            Name
          </Label>
          <Input
            id="integration-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Work GitLab"
            className="font-mono text-xs"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="integration-provider" className={labelClass}>
            Provider
          </Label>
          <Select
            value={provider}
            onValueChange={(v) => {
              const next = v as Provider;
              setProvider(next);
              if (next === "github") setBaseUrl("https://api.github.com");
              else if (provider === "github") setBaseUrl("");
            }}
          >
            <SelectTrigger id="integration-provider" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="gitlab">gitlab</SelectItem>
              <SelectItem value="jira">jira</SelectItem>
              <SelectItem value="github">github</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="integration-base-url" className={labelClass}>
            Base URL
          </Label>
          <Input
            id="integration-base-url"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://gitlab.example.com"
            className="font-mono text-xs"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="integration-token" className={labelClass}>
            Token
          </Label>
          <Input
            id="integration-token"
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Personal access token"
            className="font-mono text-xs"
          />
          <span className="font-mono text-[10px] text-muted-foreground/50">
            {provider === "jira" && "API token for Jira Cloud authentication."}
            {provider === "github" && "Personal access token with read-only repo access (fine-grained, or classic public_repo)."}
            {isGenericProvider && "Personal access token with the "}
            {isGenericProvider && (
              <code className="text-muted-foreground/80">read_api</code>
            )}
            {isGenericProvider && " scope."}
          </span>
        </div>

        {provider === "jira" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="integration-email" className={labelClass}>
              Email
            </Label>
            <Input
              id="integration-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="font-mono text-xs"
            />
            <span className="font-mono text-[10px] text-muted-foreground/50">
              Account email for Basic Auth (Jira Cloud).
            </span>
          </div>
        )}

        {addError && <ErrorBanner message={addError} onDismiss={() => setAddError(null)} />}

        <div>
          <Button size="sm" disabled={!canAdd} onClick={() => void onAdd()}>
            Add connection
          </Button>
        </div>
      </div>
    </div>
  );
}
