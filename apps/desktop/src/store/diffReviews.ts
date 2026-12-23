import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { EMPTY_REVIEW, parseDiffReviews, type DiffReview, type DiffReviews } from "@/lib/diffReview";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";
import { omitKey } from "@/lib/omitKey";

const KEY = "reviews";
const PERSIST_DEBOUNCE_MS = 300;
const store = new LazyStore("diff-reviews.json");

type State = {
  reviews: DiffReviews;
  loaded: boolean;
  load: () => Promise<void>;
  update: (workspaceId: string, root: string, change: (review: DiffReview) => Partial<DiffReview>) => void;
  clear: (workspaceId: string) => void;
  // Writes a pending change now, for right before the app quits.
  flush: () => Promise<void>;
};

export const useDiffReviews = create<State>((set, get) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing = Promise.resolve();
  // Changes made before the saved reviews are read, to apply again on top of them.
  let early: ((reviews: DiffReviews) => DiffReviews)[] = [];

  const persist = async () => {
    try {
      await setPersisted(store, KEY, get().reviews);
    } catch (e) {
      console.error("Failed to persist diff reviews", e);
    }
  };

  const schedulePersist = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void get().flush(), PERSIST_DEBOUNCE_MS);
  };

  const apply = (change: (reviews: DiffReviews) => DiffReviews) => {
    set({ reviews: change(get().reviews) });
    if (get().loaded) schedulePersist();
    else early.push(change);
  };

  return {
    reviews: {},
    loaded: false,

    load: async () => {
      const saved = await getPersisted<unknown>(store, KEY, {});
      if (get().loaded) return;
      set({ reviews: early.reduce((reviews, change) => change(reviews), parseDiffReviews(saved)), loaded: true });
      if (early.length > 0) schedulePersist();
      early = [];
    },

    update: (workspaceId, root, change) =>
      apply((reviews) => {
        const roots = reviews[workspaceId] ?? {};
        const review = roots[root] ?? EMPTY_REVIEW;
        return { ...reviews, [workspaceId]: { ...roots, [root]: { ...review, ...change(review) } } };
      }),

    clear: (workspaceId) => {
      if (get().loaded && !(workspaceId in get().reviews)) return;
      apply((reviews) => omitKey(reviews, workspaceId));
    },

    flush: () => {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
        writing = persist();
      }
      return writing;
    },
  };
});
