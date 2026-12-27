import { create } from "zustand";
import type { LinkItem } from "@/bindings";

/** What someone put in and has not started yet. */
export interface Asked {
  /** Paths of files. */
  files: string[];
  links: LinkItem[];
  /** Length in ms of what was just recorded and waits in the backend. */
  recording: number | null;
}

interface AddStore {
  /** While set, the window asks for the model and the speakers. */
  asked: Asked | null;
  /** Everything that comes in goes through here: dropped, picked or pasted. */
  ask: (asked: Partial<Asked>) => void;
  dismiss: () => void;
}

export const useAddStore = create<AddStore>()((set) => ({
  asked: null,
  ask: ({ files = [], links = [], recording = null }) =>
    set(({ asked }) => ({
      asked: {
        files: [...(asked?.files ?? []), ...files],
        links: [...(asked?.links ?? []), ...links],
        recording: recording ?? asked?.recording ?? null,
      },
    })),
  dismiss: () => set({ asked: null }),
}));
