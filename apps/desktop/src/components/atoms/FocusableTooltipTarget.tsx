import type { ComponentProps, Ref } from "react";

type Props = ComponentProps<"span"> & { ref?: Ref<HTMLSpanElement> };

// Wraps content that's only actionable via its Tooltip (e.g. a truncated
// label whose full value shows on hover/focus) — tabIndex is intentional
// here despite the element having no click/keyboard action of its own, so
// keyboard and AT users can still reach the tooltip.
export function FocusableTooltipTarget({ ref, ...props }: Props) {
  // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
  return <span ref={ref} tabIndex={0} {...props} />;
}
