import { withTimeout } from "@/lib/withTimeout";

export const HOST_READ_TIMEOUT_MS = 30_000;

const lastReadByHost = new Map<string, Promise<unknown>>();

/** Queues a background read behind the others of its host, and gives up on it 30 s after it starts. */
export function queueHostRead<T>(host: string, read: () => Promise<T>): Promise<T> {
  const start = () => withTimeout(read(), HOST_READ_TIMEOUT_MS);
  const next = (lastReadByHost.get(host) ?? Promise.resolve()).then(start, start);
  lastReadByHost.set(host, next);
  return next;
}
