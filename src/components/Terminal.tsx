import { useEffect, useRef, useState, useCallback, forwardRef, useImperativeHandle } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { SearchAddon } from "@xterm/addon-search";
import { UnicodeGraphemesAddon } from "@xterm/addon-unicode-graphemes";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { ChevronUp, ChevronDown, X } from "lucide-react";
import "@xterm/xterm/css/xterm.css";

export type TerminalHandle = { exportBuffer: () => string };

type Props = {
  sessionId: string;
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  fontSize?: number;
  onExit?: (exitCode: number) => void;
  /** Return true to intercept the key (prevents PTY forwarding). */
  onShortcut?: (e: KeyboardEvent) => boolean;
};

type PtyDataPayload = { id: string; data: string };
type PtyExitPayload = { id: string; exit_code: number | null };

export const Terminal = forwardRef<TerminalHandle, Props>(function Terminal(
  { sessionId, command, args, cwd, env, fontSize, onExit, onShortcut },
  ref,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const xtermRef = useRef<XTerm | null>(null);

  useImperativeHandle(ref, () => ({
    exportBuffer: () => {
      const term = xtermRef.current;
      if (!term) return "";
      const buf = term.buffer.active;
      const lines: string[] = [];
      for (let i = 0; i < buf.length; i++) {
        lines.push(buf.getLine(i)?.translateToString(true) ?? "");
      }
      while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
      return lines.join("\n");
    },
  }), []);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setSearchQuery("");
    searchRef.current?.clearDecorations();
  }, []);

  const findNext = useCallback(() => {
    if (searchQuery) searchRef.current?.findNext(searchQuery, { incremental: false });
  }, [searchQuery]);

  const findPrev = useCallback(() => {
    if (searchQuery) searchRef.current?.findPrevious(searchQuery, { incremental: false });
  }, [searchQuery]);

  useEffect(() => {
    if (!containerRef.current) return;

    const term = new XTerm({
      allowProposedApi: true,
      cursorBlink: true,
      fontFamily: "'Geist Mono', ui-monospace, monospace",
      fontSize: fontSize ?? 14,
      theme: {
        background: "#0a0a0a",
        foreground: "#e5e5e5",
      },
    });

    const fitAddon = new FitAddon();
    fitRef.current = fitAddon;
    const searchAddon = new SearchAddon();
    searchRef.current = searchAddon;

    term.loadAddon(fitAddon);
    term.loadAddon(searchAddon);
    term.loadAddon(new WebLinksAddon((_, url) => openUrl(url)));

    const unicodeAddon = new UnicodeGraphemesAddon();
    term.loadAddon(unicodeAddon);
    try {
      // UnicodeGraphemesAddon registers as "15-graphemes" (grapheme support on by default)
      term.unicode.activeVersion = "15-graphemes";
    } catch {
      // fall back to whatever version is available
    }

    try {
      term.loadAddon(new WebglAddon());
    } catch {
      // WebGL unsupported; canvas fallback is fine
    }

    term.open(containerRef.current);
    xtermRef.current = term;
    fitAddon.fit();

    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown") return true;
      if (e.ctrlKey && e.key === "f") {
        setSearchOpen(true);
        return false;
      }
      if (e.key === "Escape") {
        setSearchOpen((open) => {
          if (open) {
            searchAddon.clearDecorations();
            setSearchQuery("");
            return false;
          }
          return false;
        });
      }
      if (onShortcut?.(e)) return false;
      return true;
    });

    let unlistenData: UnlistenFn | undefined;
    let unlistenExit: UnlistenFn | undefined;
    let disposed = false;

    (async () => {
      unlistenData = await listen<PtyDataPayload>("pty-data", (event) => {
        if (event.payload.id !== sessionId) return;
        term.write(event.payload.data);
      });
      unlistenExit = await listen<PtyExitPayload>("pty-exit", (event) => {
        if (event.payload.id !== sessionId) return;
        const code = event.payload.exit_code ?? 0;
        term.writeln(`\r\n[process exited with code ${code}]`);
        onExit?.(code);
      });

      if (disposed) return;

      try {
        await invoke("pty_start", {
          args: {
            id: sessionId,
            command,
            args,
            cwd,
            env: env ?? {},
            rows: term.rows,
            cols: term.cols,
          },
        });
      } catch (err) {
        term.writeln(`\r\n[failed to start pty: ${String(err)}]`);
      }
    })();

    const writeDisposable = term.onData((data) => {
      invoke("pty_write", { id: sessionId, data }).catch(() => {});
    });

    const resizeDisposable = term.onResize(({ rows, cols }) => {
      invoke("pty_resize", { id: sessionId, rows, cols }).catch(() => {});
    });

    const observer = new ResizeObserver(() => fitAddon.fit());
    observer.observe(containerRef.current);

    return () => {
      disposed = true;
      observer.disconnect();
      writeDisposable.dispose();
      resizeDisposable.dispose();
      unlistenData?.();
      unlistenExit?.();
      invoke("pty_kill", { id: sessionId }).catch(() => {});
      term.dispose();
      xtermRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
    };
  }, [sessionId]);

  useEffect(() => {
    if (searchQuery) {
      searchRef.current?.findNext(searchQuery, { incremental: true });
    } else {
      searchRef.current?.clearDecorations();
    }
  }, [searchQuery]);

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />

      {searchOpen && (
        <div
          className="absolute right-3 top-2 z-20 flex items-center gap-1 rounded border border-border bg-card/95 px-2 py-1 shadow-lg backdrop-blur-sm"
          style={{ minWidth: "220px" }}
        >
          <input
            id="terminal-search"
            aria-label="Search terminal"
            autoFocus
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.shiftKey ? findPrev() : findNext();
              if (e.key === "Escape") closeSearch();
            }}
            placeholder="Search…"
            className="min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/40"
          />
          <button
            type="button"
            onClick={findPrev}
            title="Previous (Shift+Enter)"
            className="rounded p-0.5 text-muted-foreground/50 hover:text-foreground"
          >
            <ChevronUp className="size-3" />
          </button>
          <button
            type="button"
            onClick={findNext}
            title="Next (Enter)"
            className="rounded p-0.5 text-muted-foreground/50 hover:text-foreground"
          >
            <ChevronDown className="size-3" />
          </button>
          <button
            type="button"
            onClick={closeSearch}
            title="Close (Escape)"
            className="rounded p-0.5 text-muted-foreground/50 hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        </div>
      )}
    </div>
  );
});
