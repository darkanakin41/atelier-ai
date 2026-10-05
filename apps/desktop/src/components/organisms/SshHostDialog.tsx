import { useEffect, useId, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSshHosts, type RegisteredSshHost } from "@/store/sshHosts";
import { validateSshHost, type SshHostFormErrors, type SshHostFormValues } from "@/lib/sshHostValidation";
import { Eyebrow } from "@/components/atoms/Eyebrow";

const EMPTY: SshHostFormValues = { alias: "", hostname: "", user: "", port: "" };

function toFormValues(host?: RegisteredSshHost): SshHostFormValues {
  if (!host) return EMPTY;
  return {
    alias: host.alias,
    hostname: host.hostname ?? "",
    user: host.user ?? "",
    port: host.port !== undefined ? String(host.port) : "",
  };
}

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  host?: RegisteredSshHost;
};

export function SshHostDialog({ open, onOpenChange, host }: Props) {
  const aliasId = useId();
  const hostnameId = useId();
  const userId = useId();
  const portId = useId();
  const hosts = useSshHosts((s) => s.hosts);
  const addHost = useSshHosts((s) => s.addHost);
  const updateHost = useSshHosts((s) => s.updateHost);
  const [values, setValues] = useState<SshHostFormValues>(() => toFormValues(host));
  const [touched, setTouched] = useState<Partial<Record<keyof SshHostFormValues, boolean>>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const aliasInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setValues(toFormValues(host));
    setTouched({});
    setSubmitAttempted(false);
  }, [open, host]);

  useEffect(() => {
    if (open) aliasInputRef.current?.focus();
  }, [open]);

  const errors = validateSshHost(values, hosts.map((h) => h.alias), host?.alias);
  const isValid = Object.keys(errors).length === 0;
  const visibleError = (field: keyof SshHostFormErrors) =>
    touched[field] || submitAttempted ? errors[field] : undefined;
  const touch = (field: keyof SshHostFormValues) => () => setTouched((t) => ({ ...t, [field]: true }));

  async function submit() {
    setSubmitAttempted(true);
    if (!isValid) return;
    const next: RegisteredSshHost = {
      alias: values.alias.trim(),
      hostname: values.hostname.trim(),
      user: values.user.trim() || undefined,
      port: values.port.trim() ? Number(values.port) : undefined,
    };
    if (host) await updateHost(host.alias, next);
    else await addHost(next);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5 sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            {host ? "Edit host" : "Add host"}
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Eyebrow as={Label} htmlFor={aliasId} tone="field">
              Alias
            </Eyebrow>
            <Input
              id={aliasId}
              value={values.alias}
              onChange={(e) => setValues((v) => ({ ...v, alias: e.target.value }))}
              onBlur={touch("alias")}
              placeholder="e.g. prod"
              className="font-mono text-xs"
              ref={aliasInputRef}
              disabled={!!host}
            />
            {visibleError("alias") && <p className="font-mono text-micro text-destructive">{visibleError("alias")}</p>}
          </div>

          <div className="flex flex-col gap-2">
            <Eyebrow as={Label} htmlFor={hostnameId} tone="field">
              Hostname
            </Eyebrow>
            <Input
              id={hostnameId}
              value={values.hostname}
              onChange={(e) => setValues((v) => ({ ...v, hostname: e.target.value }))}
              onBlur={touch("hostname")}
              placeholder="e.g. 10.0.0.1"
              className="font-mono text-xs"
            />
            {visibleError("hostname") && <p className="font-mono text-micro text-destructive">{visibleError("hostname")}</p>}
          </div>

          <div className="flex flex-col gap-2">
            <Eyebrow as={Label} htmlFor={userId} tone="field">
              User
            </Eyebrow>
            <Input
              id={userId}
              value={values.user}
              onChange={(e) => setValues((v) => ({ ...v, user: e.target.value }))}
              onBlur={touch("user")}
              placeholder="optional"
              className="font-mono text-xs"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Eyebrow as={Label} htmlFor={portId} tone="field">
              Port
            </Eyebrow>
            <Input
              id={portId}
              value={values.port}
              onChange={(e) => setValues((v) => ({ ...v, port: e.target.value }))}
              onBlur={touch("port")}
              placeholder="22"
              className="font-mono text-xs"
            />
            {visibleError("port") && <p className="font-mono text-micro text-destructive">{visibleError("port")}</p>}
          </div>

          <Button onClick={() => void submit()} disabled={submitAttempted && !isValid}>
            {host ? "Save changes" : "Add host"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
