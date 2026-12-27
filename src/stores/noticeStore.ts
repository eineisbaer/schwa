import { create } from "zustand";
import {
  commands,
  events,
  type Notice,
  type NoticeLevel,
  type NoticeSource,
} from "@/bindings";

/** How long an "info" notice stays. */
const INFO_MS = 8000;

/** "info" is news, not a failure: it ends by itself and never waits in the footer. */
export type LocalLevel = NoticeLevel | "info";

/** A message from the frontend, so the backend doesn't hold it. */
export interface LocalNotice {
  id: string;
  level: LocalLevel;
  title: string;
  detail?: string;
  action?: { label: string; onClick: () => void };
  /** Waits in the footer after its toast, like a backend notice. */
  kept: boolean;
  /** Called once the notice is gone, however it went. */
  onEnd?: () => void;
}

export interface NotifyOptions {
  title: string;
  detail?: string;
  level?: LocalLevel;
  action?: LocalNotice["action"];
  onEnd?: LocalNotice["onEnd"];
  /**
   * Keeps the notice in the footer until it's dismissed or cleared with this
   * key. Without one it's a click's result, and ends with its toast.
   */
  key?: string;
}

// The one place the frontend handles notices. A new one pops up as a toast.
// Dismissing it ends it; otherwise the toast times out and a kept notice waits
// in the footer, which can open the full list.
interface NoticeStore {
  // Mirrors the backend's active notices, newest first.
  notices: Notice[];
  // Newest first.
  local: LocalNotice[];
  // What's popped up right now: a notice's source, or a local notice's id.
  toasts: string[];
  panelOpen: boolean;
  // Decides where the card sits: there's no footer during onboarding.
  footerShown: boolean;
  initialized: boolean;
  initialize: () => Promise<void>;
  notify: (options: NotifyOptions) => void;
  openPanel: () => void;
  /** Takes everything off screen. Kept notices wait in the footer. */
  hide: () => void;
  /** Ends a backend notice: here, in the tray and in the footer. */
  dismiss: (notice: Notice) => void;
  clearLocal: (id: string) => void;
  /** Stops the clock of the "info" notices while someone is at the card. */
  hold: (held: boolean) => void;
  setFooterShown: (shown: boolean) => void;
}

// Drops toasts whose notice has ended, and closes the panel once it's empty.
const prune = (
  state: Pick<NoticeStore, "notices" | "local" | "toasts" | "panelOpen">,
) => ({
  ...state,
  toasts: state.toasts.filter(
    (id) =>
      state.local.some((notice) => notice.id === id) ||
      state.notices.some((notice) => notice.source === id),
  ),
  panelOpen: state.panelOpen && state.notices.length + state.local.length > 0,
});

const clocks = new Map<string, ReturnType<typeof setTimeout>>();
let held = false;

const stopClock = (id: string) => {
  clearTimeout(clocks.get(id));
  clocks.delete(id);
};

const startClock = (id: string) => {
  stopClock(id);
  if (held) return;
  const end = () => useNoticeStore.getState().clearLocal(id);
  clocks.set(id, setTimeout(end, INFO_MS));
};

export const useNoticeStore = create<NoticeStore>()((set, get) => ({
  notices: [],
  local: [],
  toasts: [],
  panelOpen: false,
  footerShown: false,
  initialized: false,

  initialize: async () => {
    if (get().initialized) return;
    set({ initialized: true });

    // Listen first so nothing is missed. An event then outranks the snapshot,
    // which may have been read before it.
    let changed = false;
    await events.noticesChanged.listen(({ payload: { notices, raised } }) => {
      changed = true;
      set(({ toasts, panelOpen, local }) => {
        // The open panel is already showing it.
        const popped: NoticeSource[] =
          raised && !panelOpen ? [raised.source] : [];
        return prune({
          notices,
          local,
          toasts: [...new Set([...toasts, ...popped])],
          panelOpen,
        });
      });
    });
    const notices = await commands.getActiveNotices();
    if (!changed) set({ notices });
  },

  notify: ({ title, detail, level = "error", action, key, onEnd }) => {
    // The same failure twice is one row.
    const id = key ?? `${title}|${detail ?? ""}`;
    const kept = key !== undefined && level !== "info";
    set(({ local, toasts, panelOpen }) => ({
      local: [
        { id, level, title, detail, action, kept, onEnd },
        ...local.filter((notice) => notice.id !== id),
      ],
      toasts: panelOpen ? toasts : [...new Set([...toasts, id])],
    }));
    if (level === "info") startClock(id);
  },

  openPanel: () => set({ panelOpen: true, toasts: [] }),

  // An "info" notice has its own time, so it stays.
  hide: () =>
    set(({ local }) => ({
      panelOpen: false,
      toasts: local
        .filter((notice) => notice.level === "info")
        .map((notice) => notice.id),
      local: local.filter((notice) => notice.kept || notice.level === "info"),
    })),

  dismiss: (notice) => {
    commands.dismissNotice(notice.source, notice.code);
  },

  clearLocal: (id) =>
    set((state) =>
      prune({
        ...state,
        local: state.local.filter((notice) => notice.id !== id),
      }),
    ),

  hold: (next) => {
    held = next;
    for (const { id, level } of get().local) {
      if (level !== "info") continue;
      if (held) stopClock(id);
      else startClock(id);
    }
  },

  setFooterShown: (footerShown) => set({ footerShown }),
}));

useNoticeStore.subscribe(({ local }, before) => {
  if (local === before.local) return;
  const still = new Set(local.map((notice) => notice.id));
  for (const notice of before.local) {
    if (still.has(notice.id)) continue;
    stopClock(notice.id);
    notice.onEnd?.();
  }
});

/** Shows a message from the frontend. It's the app's only toast. */
export const notify = (options: NotifyOptions) =>
  useNoticeStore.getState().notify(options);
