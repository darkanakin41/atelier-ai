import type { PromptCapture } from "./extractAttention";
import type { SessionAttention } from "./workspaceTypes";

// Enter, a digit, Esc and Ctrl+C can each answer or dismiss a prompt.
const ANSWERING_INPUT = /^(?:\d|\x1b|\x03)$|\r/;

let promptCount = 0;

type Screen = { capture: PromptCapture | null; cols: number };

/**
 * Gives each prompt that a pane shows its own id.
 *
 * The screen carries no identifier, so a prompt is "the same" while its text is
 * the same and nothing suggests that it was answered. A redraw, a spinner and a
 * moved cursor keep the id. A change of width keeps it too: Claude folds the text
 * elsewhere, so only the text without its whitespace is compared then.
 *
 * It cannot tell apart two prompts with the same text when no reading fell
 * between them and no answer passed through this pane, or two prompts that
 * differ only in whitespace when the pane also changed width.
 */
export function createPromptTracker(previous?: SessionAttention) {
  let current: SessionAttention | undefined;
  let earlier = previous;
  let replayed: PromptCapture | null = null;
  let lastCols = 0;
  let answered = false;
  let printedSinceAnswer = false;

  return {
    /** The prompt restored from scrollback belongs to a process that is gone. */
    ignoreReplayed(capture: PromptCapture | null) {
      replayed = capture;
    },

    observe({ capture, cols }: Screen): SessionAttention | undefined {
      const widthChanged = cols !== lastCols;
      lastCols = cols;

      if (replayed && capture && sameText(replayed, capture, widthChanged)) return undefined;
      replayed = null;

      const asked = !!capture && !!current && sameText(current, capture, widthChanged);
      if (asked && !(answered && printedSinceAnswer)) {
        current = { ...current!, ...capture };
        return current;
      }

      answered = false;
      printedSinceAnswer = false;
      const knownSince = capture && earlier && sameText(earlier, capture, true) ? earlier.capturedAt : Date.now();
      earlier = undefined;
      current = capture ? { ...capture, id: `prompt-${++promptCount}`, capturedAt: knownSince } : undefined;
      return current;
    },

    noteInput(data: string) {
      if (!ANSWERING_INPUT.test(data)) return;
      if (/^\d$/.test(data) && !current?.options[Number(data) - 1]) return;
      answered = true;
      printedSinceAnswer = false;
    },

    noteOutput() {
      if (answered) printedSinceAnswer = true;
    },

    /** Whether `id` is the prompt last observed, fully read, with no answer already on its way. */
    canAnswer(id: string): boolean {
      return current?.id === id && current.complete && !answered;
    },
  };
}

function sameText(a: PromptCapture, b: PromptCapture, ignoreWhitespace: boolean): boolean {
  const text = ({ tool, command, detail, options }: PromptCapture) => {
    const joined = JSON.stringify([tool, command, detail, options]);
    return ignoreWhitespace ? joined.replace(/\\n|\s/g, "") : joined;
  };
  return text(a) === text(b);
}
