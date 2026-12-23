import { useDiffReviews } from "@/store/diffReviews";
import { useSettings } from "@/store/settings";

/** Writes what the debounced stores still hold. Call it before the process ends. */
export async function flushPendingWrites(): Promise<void> {
  await Promise.all([useSettings.getState().flushLayoutPersist(), useDiffReviews.getState().flush()]);
}
