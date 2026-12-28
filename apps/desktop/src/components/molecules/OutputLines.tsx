import { useLayoutEffect, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { cn } from "@/lib/utils";

const ROW_HEIGHT = 20;
const MAX_LINE_CHARACTERS = 2_000;

type Props = {
  label: string;
  lines: string[];
  className?: string;
};

/** Lines of a command's output as plain text, opened at the end. Only the ones on screen are drawn. */
export function OutputLines({ label, lines, className }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 16,
  });
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [lines]);

  return (
    <div
      ref={scrollRef}
      role="region"
      aria-label={label}
      // Scrolled with the keyboard.
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      className={cn("focus-ring overflow-auto rounded-md border border-border bg-background px-3 py-2 font-mono text-xs leading-5", className)}
    >
      <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map(({ key, index, start }) => {
          const line = lines[index];
          return (
            <div key={key} className="absolute top-0 left-0 h-5 whitespace-pre" style={{ transform: `translateY(${start}px)` }}>
              {line.length > MAX_LINE_CHARACTERS ? `${line.slice(0, MAX_LINE_CHARACTERS)}… (line cut, Copy has all of it)` : line}
            </div>
          );
        })}
      </div>
    </div>
  );
}
