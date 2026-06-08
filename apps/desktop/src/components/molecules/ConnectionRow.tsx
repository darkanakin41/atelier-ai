import { useState } from "react";
import { Trash2 } from "lucide-react";
import { StatusDot } from "@/components/atoms/StatusDot";
import { Button } from "@/components/ui/button";
import type { Connection } from "@atelier/shared";

type TestResult = { ok: boolean; message?: string };
type TestState = { phase: "idle" } | { phase: "pending" } | { phase: "done"; result: TestResult };

export function ConnectionRow({
  connection,
  onTest,
  onRemove,
}: {
  connection: Connection;
  onTest: () => Promise<TestResult>;
  onRemove: () => void;
}) {
  const [test, setTest] = useState<TestState>({ phase: "idle" });

  const runTest = async () => {
    setTest({ phase: "pending" });
    try {
      const result = await onTest();
      setTest({ phase: "done", result });
    } catch (e) {
      setTest({ phase: "done", result: { ok: false, message: e instanceof Error ? e.message : "Failed" } });
    }
  };

  return (
    <div className="flex items-center gap-3 rounded px-2 py-2">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center gap-2">
          <span className="truncate font-mono text-[11px] text-foreground">{connection.name}</span>
          <span className="font-mono text-[9px] text-muted-foreground/60">{connection.provider}</span>
        </div>
        <span className="truncate font-mono text-[10px] text-muted-foreground/60">
          {connection.baseUrl}
        </span>
      </div>

      {test.phase !== "idle" && (
        <div className="flex items-center gap-1.5">
          <StatusDot
            status={
              test.phase === "pending" ? "working" : test.result.ok ? "done" : "exited"
            }
          />
          {test.phase === "done" && (
            <span className="font-mono text-[10px] text-muted-foreground/70">
              {test.result.ok ? "OK" : test.result.message ?? "Failed"}
            </span>
          )}
        </div>
      )}

      <Button variant="outline" size="sm" onClick={() => void runTest()} disabled={test.phase === "pending"}>
        Test
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        onClick={onRemove}
        aria-label={`Remove ${connection.name}`}
      >
        <Trash2 className="size-3" />
      </Button>
    </div>
  );
}
