import { create } from "zustand";
import { commands, events, type LinkImport } from "@/bindings";

interface LinkImportsStore {
  /** Links on their way into the transcripts, oldest first. */
  imports: LinkImport[];
  /** Percent of yt-dlp itself, while the app fetches a new version of it. */
  toolPercent: number | null;
  initialized: boolean;
  initialize: () => Promise<void>;
}

export const useLinkImportsStore = create<LinkImportsStore>()((set, get) => ({
  imports: [],
  toolPercent: null,
  initialized: false,

  initialize: async () => {
    if (get().initialized) return;
    set({ initialized: true });
    // Listen first: an event outranks the snapshot, which may be older.
    let changed = false;
    await events.linkImportsChanged.listen(({ payload }) => {
      changed = true;
      set({ imports: payload.imports });
    });
    await events.ytDlpProgress.listen(({ payload }) =>
      set({ toolPercent: payload.percent }),
    );
    const result = await commands.getLinkImports();
    if (!changed && result.status === "ok") set({ imports: result.data });
  },
}));
