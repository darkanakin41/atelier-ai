import { Chip } from "@/components/atoms/Chip";

/** Stands in for a count that could not be read, where showing nothing would look like zero. */
export function UnknownCountChip({ label }: { label: string }) {
  return (
    <Chip role="img" tone="warning" variant="outline" className="font-mono" title={label} aria-label={label}>
      ?
    </Chip>
  );
}
