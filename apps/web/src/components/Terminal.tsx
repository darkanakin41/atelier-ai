import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";

export type TerminalHandle = {
  write: (data: Uint8Array) => void;
  writeln: (text: string) => void;
};

export const Terminal = forwardRef<TerminalHandle>(function Terminal(_props, ref) {
  const containerRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<XTerm | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      write: (data) => xtermRef.current?.write(data),
      writeln: (text) => xtermRef.current?.writeln(text),
    }),
    [],
  );

  useEffect(() => {
    if (!containerRef.current) return;

    const term = new XTerm({ disableStdin: true, fontSize: 13 });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(containerRef.current);
    fitAddon.fit();
    xtermRef.current = term;

    const observer = new ResizeObserver(() => fitAddon.fit());
    observer.observe(containerRef.current);

    return () => {
      observer.disconnect();
      term.dispose();
      xtermRef.current = null;
    };
  }, []);

  return <div ref={containerRef} className="h-full w-full" />;
});
