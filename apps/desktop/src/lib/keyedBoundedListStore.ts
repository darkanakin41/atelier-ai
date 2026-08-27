import { create, type StoreApi, type UseBoundStore } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";

// Prepends `item` onto `list`, dropping any existing entry with the same
// dedupeKey and capping the result at `max` — the record/add logic shared by
// every "recently used, capped, no dupes" list in this app (recentFiles,
// sessionMru, remoteBrowsePaths).
export function boundedPrepend<T>(list: T[], item: T, max: number, dedupeKey: (item: T) => unknown): T[] {
  const key = dedupeKey(item);
  const deduped = list.filter((existing) => dedupeKey(existing) !== key);
  return [item, ...deduped].slice(0, max);
}

type KeyedBoundedListState<T, EntriesField extends string, AddMethod extends string> = Record<
  EntriesField,
  Record<string, T[]>
> &
  Record<AddMethod, (key: string, item: T) => void> & {
    loaded: boolean;
    load: () => Promise<void>;
    // Part of the generic keyed-bounded-list contract (dropping a key
    // entirely, e.g. once its owning workspace is deleted) even for a
    // consumer that doesn't call it yet — see remoteBrowsePaths.ts.
    clear: (key: string) => void;
  };

// Field/method names already used by the fixed part of the state shape
// (`loaded`, `load`, `clear`) — an `entriesField`/`addMethod` colliding with
// one of these, or with each other, would silently overwrite it via the
// object literal's last-writer-wins semantics below, with `as State` letting
// the mismatch through unnoticed by the type checker. The `extends … ? never`
// mapping (rather than a plain `Exclude`, which doesn't bite on a bare
// generic) turns that into a compile error at the call site instead.
type Reserved = "loaded" | "load" | "clear";

type KeyedBoundedListConfig<T, EntriesField extends string, AddMethod extends string> = {
  // The state field holding the `Record<key, T[]>` map, and the method name
  // for recording an item — kept configurable (rather than a fixed
  // `entries`/`add`) so each store built from this factory can preserve its
  // own existing public shape (e.g. recentFiles' `files`/`add`,
  // remoteBrowsePaths' `paths`/`record`) with no call-site churn.
  entriesField: EntriesField extends Reserved ? never : EntriesField;
  addMethod: AddMethod extends Reserved | EntriesField ? never : AddMethod;
  fileName: string;
  storageKey: string;
  max: number;
  dedupeKey: (item: T) => unknown;
};

// Builds a Zustand store for the `Record<key, T[]>` shape shared by
// recentFiles.ts and remoteBrowsePaths.ts: load from a LazyStore-backed file,
// record an item under a key (dedupe + prepend + cap via `boundedPrepend`,
// persisting the result), and clear a key entirely.
export function createKeyedBoundedListStore<T, EntriesField extends string, AddMethod extends string>(
  config: KeyedBoundedListConfig<T, EntriesField, AddMethod>,
): UseBoundStore<StoreApi<KeyedBoundedListState<T, EntriesField, AddMethod>>> {
  const { entriesField, addMethod, fileName, storageKey, max, dedupeKey } = config;
  const store = new LazyStore(fileName);
  type State = KeyedBoundedListState<T, EntriesField, AddMethod>;
  type Entries = Record<string, T[]>;

  return create<State>(
    (set, get) =>
      ({
        [entriesField]: {},
        loaded: false,

        load: async () => {
          const saved = await getPersisted<Entries>(store, storageKey, {});
          set({ [entriesField]: saved, loaded: true } as Partial<State>);
        },

        [addMethod]: (key: string, item: T) => {
          const all = get()[entriesField] as Entries;
          const updated = boundedPrepend(all[key] ?? [], item, max, dedupeKey);
          const entries: Entries = { ...all, [key]: updated };
          set({ [entriesField]: entries } as Partial<State>);
          void setPersisted(store, storageKey, entries);
        },

        clear: (key: string) => {
          const current = get()[entriesField] as Entries;
          if (!(key in current)) return;
          const { [key]: _removed, ...entries } = current;
          set({ [entriesField]: entries } as Partial<State>);
          void setPersisted(store, storageKey, entries);
        },
      }) as State,
  );
}
