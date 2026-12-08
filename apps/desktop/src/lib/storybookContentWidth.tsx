import type { ReactElement } from "react";

// Home's content widths beside a 320px sidebar, page padding removed, so a
// zone story renders as it does at that window width.
export const HOME_CONTENT_WIDTH = {
  window1440: 1024,
  window1100: 684,
  window1920Left: 1040,
  window1920Right: 440,
} as const;

export function withContentWidth(width: number) {
  return function ContentWidth(Story: () => ReactElement) {
    return (
      <div className="bg-background p-6" style={{ width: width + 48 }}>
        <Story />
      </div>
    );
  };
}
