import { StatusDot } from "@/components/atoms/StatusDot";

/** The amber diamond beside a text that already says what is wrong. */
export function OverlapMarker() {
  return (
    <span aria-hidden="true" className="flex">
      <StatusDot status="blocked" />
    </span>
  );
}
