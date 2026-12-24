import { useLayoutEffect, useRef, useState } from "react";
import { PROMPT_NOT_READ } from "@/lib/attentionApproval";
import { useElementWidth } from "@/lib/useElementWidth";
import type { SessionAttention } from "@/lib/workspaceTypes";

type Props = { attention: Pick<SessionAttention, "command" | "complete"> };

/** What a blocked session asks to run, on Home: its first lines, and what is missing from them. */
export function LiveSessionCommand({ attention: { command, complete } }: Props) {
  const [boxRef, width] = useElementWidth<HTMLDivElement>();
  const codeRef = useRef<HTMLElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const code = codeRef.current;
    setCut(!!code && code.scrollHeight > code.clientHeight);
  }, [command, width]);

  return (
    <div ref={boxRef} className="flex flex-col gap-1">
      {command && (
        <code
          ref={codeRef}
          className="line-clamp-6 font-mono text-xs break-all whitespace-pre-wrap text-foreground select-text"
        >
          {command}
        </code>
      )}
      {cut && (
        <p className="text-xs text-signal-amber">The command is cut here. Open the pane to read all of it.</p>
      )}
      {!complete && <p className="text-xs text-signal-amber">{PROMPT_NOT_READ}</p>}
    </div>
  );
}
