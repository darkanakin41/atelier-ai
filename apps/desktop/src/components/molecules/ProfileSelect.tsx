import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

// Radix Select reserves "" for "no selection", so "no profile" needs a
// sentinel value of its own.
const NONE = "__none__";

type Props = {
  id: string;
  profiles: { id: string; name: string }[];
  // undefined = no profile.
  value?: string;
  onChange: (profileId: string | undefined) => void;
  disabled?: boolean;
};

export function ProfileSelect({ id, profiles, value, onChange, disabled }: Props) {
  return (
    <Select value={value ?? NONE} onValueChange={(v) => onChange(v === NONE ? undefined : v)} disabled={disabled}>
      <SelectTrigger id={id} size="sm" aria-label="Profile" className="min-w-40 gap-2">
        <span className="text-xs text-subtle-foreground">Profile</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>No profile</SelectItem>
        {profiles.map((p) => (
          <SelectItem key={p.id} value={p.id}>
            {p.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
