import i18n from "i18next";
import { create } from "zustand";
import { commands, events, type HistoryEntry } from "@/bindings";
import { entryTitle } from "@/shell/entryInfo";
import { notify, useNoticeStore } from "./noticeStore";

const PAGE_SIZE = 40;

/** Gone from the list, but not deleted until its notice is. */
export interface Discarded {
  entry: HistoryEntry;
  wasOpen: boolean;
}

export interface SearchTarget {
  /** `null` without times, or if only the name matched. */
  atMs: number | null;
  query: string;
}

interface TranscriptsStore {
  /** Newest first. */
  entries: HistoryEntry[];
  loading: boolean;
  hasMore: boolean;
  selectedId: number | null;
  /** Finished in the background and not opened yet. */
  unseen: ReadonlySet<number>;
  /** Why the last transcription of an entry failed, until it runs again. */
  failures: Readonly<Record<number, string>>;
  initialized: boolean;
  initialize: () => Promise<void>;
  loadMore: () => Promise<void>;
  /** Loads the rest of the list if one of these is not in it yet. */
  ensureLoaded: (ids: number[]) => Promise<void>;
  select: (id: number | null) => void;
  /** Where a search result points: the reader goes there and marks it. */
  target: SearchTarget | null;
  openAt: (id: number, target: SearchTarget) => void;
  /** The reader has gone there. */
  targetReached: () => void;
  toggleSaved: (id: number) => Promise<void>;
  /** Entries whose voices are being told apart. */
  separating: ReadonlySet<number>;
  /** Tells the voices of an entry apart; returns why it could not. */
  separateSpeakers: (id: number) => Promise<string | null>;
  /** Bytes that all recordings take up, once known. */
  storage: number | null;
  refreshStorage: () => Promise<void>;
  /** Deletes the recording and keeps the text. Rejects if that failed. */
  removeAudio: (id: number) => Promise<void>;
  /** Deletes the entry and its recording. Rejects if that failed. */
  remove: (id: number) => Promise<void>;
  /** Takes the entry away at once and deletes it unless someone undoes that. */
  discard: (id: number) => void;
  /** Undoes `discard`. */
  restore: (id: number) => void;
  discarded: ReadonlyMap<number, Discarded>;
  /** Names the entry; an empty name brings its own title back. */
  rename: (id: number, name: string) => Promise<void>;
}

const patch = (
  entries: HistoryEntry[],
  id: number,
  change: (entry: HistoryEntry) => HistoryEntry,
) => entries.map((entry) => (entry.id === id ? change(entry) : entry));

export const hasText = (entry: HistoryEntry) =>
  entry.transcription_text.trim().length > 0;

/** The list without one entry; if that was open, its neighbour opens. */
const without = (
  entries: HistoryEntry[],
  selectedId: number | null,
  id: number,
) => {
  const index = entries.findIndex((entry) => entry.id === id);
  const rest = entries.filter((entry) => entry.id !== id);
  return {
    entries: rest,
    selectedId:
      selectedId === id
        ? (rest[index]?.id ?? rest[rest.length - 1]?.id ?? null)
        : selectedId,
  };
};

const noticeKey = (id: number) => `discard:${id}`;

// A long title must not push "deleted" out of the notice.
const short = (title: string) =>
  title.length > 36 ? `${title.slice(0, 35).trimEnd()}…` : title;

export const useTranscriptsStore = create<TranscriptsStore>()((set, get) => ({
  entries: [],
  loading: true,
  hasMore: true,
  selectedId: null,
  target: null,
  unseen: new Set(),
  failures: {},
  separating: new Set(),
  storage: null,
  discarded: new Map(),
  initialized: false,

  initialize: async () => {
    if (get().initialized) return;
    set({ initialized: true });

    await events.historyUpdatePayload.listen(({ payload }) => {
      if (payload.action === "added") {
        set(({ entries, selectedId }) => ({
          entries: [
            payload.entry,
            ...entries.filter((entry) => entry.id !== payload.entry.id),
          ],
          // Never pull someone away from what they are reading.
          selectedId: selectedId ?? payload.entry.id,
        }));
        void get().refreshStorage();
      } else if (payload.action === "updated") {
        const { id } = payload.entry;
        set(({ entries, discarded }) => {
          const gone = discarded.get(id);
          return {
            entries: patch(entries, id, () => payload.entry),
            discarded: gone
              ? new Map(discarded).set(id, { ...gone, entry: payload.entry })
              : discarded,
          };
        });
      }
      // "deleted" and "toggled" come from this store, which already applied
      // them.
    });

    await events.transcriptionJob.listen(({ payload }) => {
      const { entry_id: id, status } = payload;
      set(({ failures, unseen, selectedId, entries }) => {
        const { [id]: _, ...others } = failures;
        if (status.state === "failed") {
          return { failures: { ...others, [id]: status.error } };
        }
        // A cancelled job also ends as finished, but leaves no text.
        const done =
          status.state === "finished" &&
          id !== selectedId &&
          entries.some((entry) => entry.id === id && hasText(entry));
        return {
          failures: others,
          unseen: done ? new Set([...unseen, id]) : unseen,
        };
      });
    });

    void get().refreshStorage();
    await get().loadMore();
    set(({ entries, selectedId }) => ({
      loading: false,
      selectedId: selectedId ?? entries.find(hasText)?.id ?? null,
    }));
  },

  loadMore: async () => {
    const { entries, hasMore } = get();
    if (!hasMore) return;
    const cursor = entries[entries.length - 1]?.id ?? null;
    const result = await commands.getHistoryEntries(cursor, PAGE_SIZE);
    if (result.status !== "ok") {
      console.error("Failed to load transcripts:", result.error);
      set({ hasMore: false });
      return;
    }
    set((state) => {
      const known = new Set(state.entries.map((entry) => entry.id));
      return {
        entries: [
          ...state.entries,
          ...result.data.entries.filter(
            (entry) => !known.has(entry.id) && !state.discarded.has(entry.id),
          ),
        ],
        hasMore: result.data.has_more,
      };
    });
  },

  ensureLoaded: async (ids) => {
    const { entries, discarded, hasMore } = get();
    const known = new Set(entries.map((entry) => entry.id));
    if (!hasMore || ids.every((id) => known.has(id) || discarded.has(id))) {
      return;
    }
    const result = await commands.getHistoryEntries(null, null);
    if (result.status !== "ok") {
      console.error("Failed to load transcripts:", result.error);
      return;
    }
    set((state) => {
      const local = new Map(state.entries.map((entry) => [entry.id, entry]));
      return {
        entries: result.data.entries
          .filter((entry) => !state.discarded.has(entry.id))
          .map((entry) => local.get(entry.id) ?? entry),
        hasMore: false,
      };
    });
  },

  select: (id) =>
    set(({ unseen }) => ({
      selectedId: id,
      unseen: new Set([...unseen].filter((other) => other !== id)),
    })),

  openAt: (id, target) => {
    get().select(id);
    set({ target });
  },

  targetReached: () => set({ target: null }),

  toggleSaved: async (id) => {
    const flip = () =>
      set(({ entries }) => ({
        entries: patch(entries, id, (entry) => ({
          ...entry,
          saved: !entry.saved,
        })),
      }));
    flip();
    const result = await commands.toggleHistoryEntrySaved(id);
    if (result.status !== "ok") flip();
  },

  separateSpeakers: async (id) => {
    set(({ separating }) => ({ separating: new Set([...separating, id]) }));
    try {
      const result = await commands.separateSpeakers(id);
      return result.status === "ok" ? null : result.error;
    } finally {
      set(({ separating }) => ({
        separating: new Set([...separating].filter((other) => other !== id)),
      }));
    }
  },

  refreshStorage: async () => {
    const result = await commands.getRecordingsSize();
    if (result.status === "ok") set({ storage: result.data });
    else console.error("Failed to measure the recordings:", result.error);
  },

  removeAudio: async (id) => {
    const result = await commands.deleteHistoryAudio(id);
    if (result.status !== "ok") throw new Error(result.error);
    void get().refreshStorage();
  },

  remove: async (id) => {
    const result = await commands.deleteHistoryEntry(id);
    if (result.status !== "ok") throw new Error(result.error);
    void get().refreshStorage();
    set(({ entries, selectedId }) => without(entries, selectedId, id));
  },

  discard: (id) => {
    const { entries, selectedId } = get();
    const entry = entries.find((other) => other.id === id);
    if (!entry) return;
    // A running transcription goes on until the delete itself ends it.
    set((state) => ({
      ...without(state.entries, state.selectedId, id),
      discarded: new Map(state.discarded).set(id, {
        entry,
        wasOpen: selectedId === id,
      }),
    }));
    const forget = () =>
      set(({ discarded }) => {
        const others = new Map(discarded);
        others.delete(id);
        return { discarded: others };
      });
    // Runs when the notice is gone, also because of `restore`.
    const commit = () => {
      if (!get().discarded.has(id)) return;
      get()
        .remove(id)
        .then(forget)
        .catch((error) => {
          console.error("Failed to delete an entry:", error);
          get().restore(id);
          notify({ title: i18n.t("list.deleteFailed") });
        });
    };
    notify({
      key: noticeKey(id),
      level: "info",
      title: i18n.t("list.deleted", { title: short(entryTitle(entry)) }),
      action: { label: i18n.t("list.undo"), onClick: () => get().restore(id) },
      onEnd: commit,
    });
  },

  restore: (id) => {
    const gone = get().discarded.get(id);
    if (!gone) return;
    set(({ entries, discarded }) => {
      const others = new Map(discarded);
      others.delete(id);
      const older = entries.findIndex((entry) => entry.id < id);
      const at = older < 0 ? entries.length : older;
      return {
        entries: [...entries.slice(0, at), gone.entry, ...entries.slice(at)],
        discarded: others,
      };
    });
    if (gone.wasOpen) get().select(id);
    useNoticeStore.getState().clearLocal(noticeKey(id));
  },

  rename: async (id, name) => {
    const before = get().entries.find((entry) => entry.id === id)?.name ?? null;
    const wanted = name.trim() || null;
    if (wanted === before) return;
    const show = (shown: string | null) =>
      set(({ entries }) => ({
        entries: patch(entries, id, (entry) => ({ ...entry, name: shown })),
      }));
    show(wanted);
    const result = await commands.renameHistoryEntry(id, wanted ?? "");
    if (result.status === "ok") return;
    console.error("Failed to rename an entry:", result.error);
    show(before);
    notify({ title: i18n.t("list.renameFailed") });
  },
}));

/** The entry being read. */
export const useSelectedEntry = () =>
  useTranscriptsStore(
    (state) =>
      state.entries.find((entry) => entry.id === state.selectedId) ?? null,
  );
