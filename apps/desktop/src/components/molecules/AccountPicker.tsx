import { useId } from "react";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { findProfile } from "@/lib/claudeProfiles";
import { useHostProfiles } from "@/store/claudeAccounts";

// Radix Select.Item forbids an empty string value, so "no account selected"
// (host default) needs a sentinel distinct from any real account id.
const HOST_DEFAULT = "__host_default__";

type Props = {
  remoteHost?: string;
  // A ClaudeProfile id; undefined or "" = the host default.
  value?: string;
  // "" when the host default is picked.
  onChange: (accountId: string) => void;
};

export function AccountPicker({ remoteHost, value, onChange }: Props) {
  const selectId = useId();
  const profiles = useHostProfiles(remoteHost);

  if (profiles.length === 0) return null;

  // An id whose account was removed launches on the host default, so show that.
  const selected = findProfile(profiles, value)?.id ?? HOST_DEFAULT;

  return (
    <div className="flex flex-col gap-1">
      <Eyebrow as={Label} size="md" tone="field" htmlFor={selectId}>
        Claude account
      </Eyebrow>
      <Select value={selected} onValueChange={(v) => onChange(v === HOST_DEFAULT ? "" : v)}>
        <SelectTrigger id={selectId} size="sm" className="w-full font-mono text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={HOST_DEFAULT}>Host default</SelectItem>
          {profiles.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              <div className="flex min-w-0 flex-col leading-tight" aria-label={`${p.label} ${p.configDir}`}>
                <span className="truncate">{p.label}</span>
                <span className="truncate text-xs text-muted-foreground">{p.configDir}</span>
              </div>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
