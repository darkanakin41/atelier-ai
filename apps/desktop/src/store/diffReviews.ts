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
};

export const useDiffReviews = create<State>((set, get) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Notes change on every keystroke. Nothing is written before the saved reviews
  // are read, or that write would replace them.
  const schedulePersist = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (get().loaded) void setPersisted(store, KEY, get().reviews);
    }, PERSIST_DEBOUNCE_MS);
  };

  return {
    reviews: {},
    loaded: false,

    load: async () => {
      const saved = await getPersisted<unknown>(store, KEY, {});
      set({ reviews: parseDiffReviews(saved), loaded: true });
    },

    update: (workspaceId, root, change) => {
      const roots = get().reviews[workspaceId] ?? {};
      const review = roots[root] ?? EMPTY_REVIEW;
      set({
        reviews: { ...get().reviews, [workspaceId]: { ...roots, [root]: { ...review, ...change(review) } } },
      });
      schedulePersist();
    },

    clear: (workspaceId) => {
      if (!(workspaceId in get().reviews)) return;
      set({ reviews: omitKey(get().reviews, workspaceId) });
      schedulePersist();
    },
  };
});
