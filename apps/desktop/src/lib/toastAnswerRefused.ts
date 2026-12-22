import { toast } from "sonner";
import type { AnswerOutcome } from "@/lib/terminalBufferRegistry";

export function toastAnswerRefused(outcome: Exclude<AnswerOutcome, "sent">) {
  if (outcome === "changed") {
    toast.warning("The prompt changed", { description: "Nothing was sent. Read the current prompt, then answer it." });
  } else {
    toast.error("Couldn't reach the pane", { description: "Nothing was sent. Open the pane and answer there." });
  }
}
