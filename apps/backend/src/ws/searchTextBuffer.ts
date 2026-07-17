type FlushFn = (text: string) => Promise<void>;

export type SearchTextBuffer = {
  append: (text: string) => void;
  flush: () => Promise<void>;
};

const DEFAULT_FLUSH_INTERVAL_MS = 1500;
const DEFAULT_FLUSH_THRESHOLD_BYTES = 8192;

// Bounds how often callers write to the DB regardless of how chatty the
// underlying stream is: appends accumulate in memory and are sent to flushFn
// either after flushIntervalMs of inactivity-free accumulation, or as soon as
// flushThresholdBytes is crossed — whichever comes first.
export function createSearchTextBuffer(
  flushFn: FlushFn,
  opts: { flushIntervalMs?: number; flushThresholdBytes?: number } = {},
): SearchTextBuffer {
  const flushIntervalMs = opts.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
  const flushThresholdBytes = opts.flushThresholdBytes ?? DEFAULT_FLUSH_THRESHOLD_BYTES;

  let buffer = "";
  let timer: ReturnType<typeof setTimeout> | undefined;

  // Chains flush calls so overlapping flushes (a slow flushFn plus a
  // fast-arriving second threshold-crossing) reach flushFn in the order
  // their text was captured, never concurrently or out of order.
  let flushChain: Promise<void> = Promise.resolve();

  function scheduleFlush(): void {
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      void flush();
    }, flushIntervalMs);
  }

  function flush(): Promise<void> {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (!buffer) return flushChain;
    const text = buffer;
    buffer = "";
    // thisFlush (returned to the caller of *this* flush() call) reflects
    // whether this specific flushFn(text) call succeeded. flushChain (what
    // the *next* flush() call waits on) is a derived promise that always
    // resolves — so one rejected flushFn call surfaces to whoever awaited
    // this call, without permanently blocking every later flush.
    const thisFlush = flushChain.then(() => flushFn(text));
    flushChain = thisFlush.catch(() => {});
    return thisFlush;
  }

  function append(text: string): void {
    if (!text) return;
    buffer += text;
    if (Buffer.byteLength(buffer) >= flushThresholdBytes) {
      void flush();
    } else {
      scheduleFlush();
    }
  }

  return { append, flush };
}
