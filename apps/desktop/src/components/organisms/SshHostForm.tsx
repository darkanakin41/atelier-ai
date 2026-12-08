import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useSshHosts, type RegisteredSshHost } from "@/store/sshHosts";
import { validateSshHost, type SshHostFormErrors, type SshHostFormValues } from "@/lib/sshHostValidation";
import { ButtonWithReason } from "@/components/molecules/ButtonWithReason";
import { IdentityFileField } from "@/components/molecules/IdentityFileField";
import { SshConnectionTestResults } from "@/components/molecules/SshConnectionTestResults";
import { TextField } from "@/components/molecules/TextField";
import { useSettings } from "@/store/settings";
import { agentBinaryName } from "@/lib/agents";
import { parseError } from "@/lib/error";
import {
  sshCheckRows,
  testSshConnection,
  validateSshIdentityFile,
  type SshConnectionTest,
} from "@/lib/sshConnectionTest";

const EMPTY: SshHostFormValues = { alias: "", hostname: "", user: "", port: "", identityFile: "" };

function toFormValues(host?: RegisteredSshHost): SshHostFormValues {
  if (!host) return EMPTY;
  return {
    alias: host.alias,
    hostname: host.hostname ?? "",
    user: host.user ?? "",
    port: host.port !== undefined ? String(host.port) : "",
    identityFile: host.identityFile ?? "",
  };
}

const TARGET_FIELDS = ["hostname", "user", "port"] as const;

// Editing the hostname, user or port makes them the user's own (manual);
// otherwise the row keeps its source, so an imported host keeps following
// ~/.ssh/config.
function toHost(values: SshHostFormValues, host?: RegisteredSshHost): RegisteredSshHost {
  const saved = toFormValues(host);
  const targetUnchanged = !!host && TARGET_FIELDS.every((f) => values[f].trim() === saved[f]);
  return {
    alias: values.alias.trim(),
    hostname: values.hostname.trim() || undefined,
    user: values.user.trim() || undefined,
    port: values.port.trim() ? Number(values.port) : undefined,
    identityFile: values.identityFile.trim() || undefined,
    source: targetUnchanged ? host.source : "manual",
  };
}

type Props = {
  // undefined = a new machine.
  host?: RegisteredSshHost;
  onSaved?: () => void;
  focusAliasOnMount?: boolean;
  // Rendered at the start of the action row, e.g. Import or Remove.
  secondaryActions?: ReactNode;
};

// The SSH fields of a machine with Test connection. Remount it (key) to edit
// another host: its draft is seeded once, from `host`.
export function SshHostForm({ host, onSaved, focusAliasOnMount, secondaryActions }: Props) {
  const hosts = useSshHosts((s) => s.hosts);
  const addHost = useSshHosts((s) => s.addHost);
  const updateHost = useSshHosts((s) => s.updateHost);
  const [values, setValues] = useState<SshHostFormValues>(() => toFormValues(host));
  const [touched, setTouched] = useState<Partial<Record<keyof SshHostFormValues, boolean>>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [identityError, setIdentityError] = useState<string>();
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<SshConnectionTest>();
  const [testError, setTestError] = useState<string>();
  const testRequest = useRef(0);
  const identityCheck = useRef(0);
  const aliasInputRef = useRef<HTMLInputElement>(null);
  const agentBinary = agentBinaryName(useSettings((s) => s.defaultAgentId));

  useEffect(() => {
    if (focusAliasOnMount) aliasInputRef.current?.focus();
  }, [focusAliasOnMount]);

  function resetTest() {
    testRequest.current += 1;
    setTesting(false);
    setTestResult(undefined);
    setTestError(undefined);
  }

  const errors = validateSshHost(values, hosts.map((h) => h.alias), host?.alias);
  const isValid = Object.keys(errors).length === 0;
  const visibleError = (field: keyof SshHostFormErrors) =>
    touched[field] || submitAttempted ? errors[field] : undefined;
  const touch = (field: keyof SshHostFormValues) => () => setTouched((t) => ({ ...t, [field]: true }));
  const setField = (field: keyof SshHostFormValues) => (value: string) => {
    setValues((v) => ({ ...v, [field]: value }));
    resetTest();
  };
  const identityFile = values.identityFile.trim() || undefined;
  const alias = values.alias.trim();
  const followsSshConfig = toHost(values, host).source === "ssh-config";
  const hasTargetError = !!errors.user || !!errors.port || (!!values.hostname.trim() && !!errors.hostname);
  const testDisabledReason = !alias
    ? "Enter an alias to test it"
    : hasTargetError
      ? "Fix the hostname, user or port to test it"
      : null;

  async function checkIdentityFile(path: string | undefined): Promise<boolean> {
    const request = ++identityCheck.current;
    if (!path) return true;
    try {
      await validateSshIdentityFile(path);
      return true;
    } catch (e) {
      if (request === identityCheck.current) setIdentityError(parseError(e));
      return false;
    }
  }

  async function runTest() {
    const request = ++testRequest.current;
    setTesting(true);
    setTestResult(undefined);
    setTestError(undefined);
    try {
      const result = await testSshConnection(toHost(values, host), agentBinary);
      if (request === testRequest.current) setTestResult(result);
    } catch (e) {
      if (request === testRequest.current) setTestError(parseError(e));
    } finally {
      if (request === testRequest.current) setTesting(false);
    }
  }

  async function submit() {
    setSubmitAttempted(true);
    if (!isValid) return;
    if (!(await checkIdentityFile(identityFile))) return;
    const next = toHost(values, host);
    if (host) await updateHost(host.alias, next);
    else await addHost(next);
    onSaved?.();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Alias"
          value={values.alias}
          onChange={setField("alias")}
          onBlur={touch("alias")}
          placeholder="e.g. prod"
          error={visibleError("alias")}
          disabled={!!host}
          inputRef={aliasInputRef}
        />
        <TextField
          label="Hostname"
          value={values.hostname}
          onChange={setField("hostname")}
          onBlur={touch("hostname")}
          placeholder="e.g. 10.0.0.1"
          error={visibleError("hostname")}
        />
        <TextField
          label="User"
          value={values.user}
          onChange={setField("user")}
          onBlur={touch("user")}
          placeholder="optional"
          error={visibleError("user")}
        />
        <TextField
          label="Port"
          value={values.port}
          onChange={setField("port")}
          onBlur={touch("port")}
          placeholder="22"
          error={visibleError("port")}
        />
      </div>

      {followsSshConfig && (
        <p className="font-mono text-xs text-subtle-foreground">
          Follows ~/.ssh/config for this alias; edit a field to override.
        </p>
      )}

      <IdentityFileField
        value={values.identityFile}
        onChange={(path) => {
          setField("identityFile")(path);
          identityCheck.current += 1;
          setIdentityError(undefined);
        }}
        onValidate={(path) => void checkIdentityFile(path.trim() || undefined)}
        error={identityError}
      />

      {testResult && (
        <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-card p-3">
          <SshConnectionTestResults rows={sshCheckRows(testResult, agentBinary)} />
          {!followsSshConfig && (
            <p className="font-mono text-xs text-subtle-foreground">
              Connects with the hostname, user and port above; empty fields fall back to ~/.ssh/config for the alias.
            </p>
          )}
        </div>
      )}
      {testError && <p className="font-mono text-xs text-destructive">{testError}</p>}

      <div className="flex flex-wrap items-start gap-2">
        {secondaryActions}
        <div className="ml-auto flex items-start gap-2">
          <ButtonWithReason
            variant="outline"
            onClick={() => void runTest()}
            disabled={testing || !!testDisabledReason}
            disabledReason={testDisabledReason}
            containerClassName="items-end"
          >
            {testing ? "Testing…" : "Test connection"}
          </ButtonWithReason>
          <Button onClick={() => void submit()} disabled={submitAttempted && !isValid}>
            {host ? "Save changes" : "Add machine"}
          </Button>
        </div>
      </div>
    </div>
  );
}
