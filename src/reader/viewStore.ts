import { create } from "zustand";

/** Paragraphs, who said what, or subtitles as a video shows them. */
export type View = "passages" | "talk" | "subtitles";

interface ViewStore {
  view: View;
  setView: (view: View) => void;
  /** The passage under the pointer, in the text or on the timeline. */
  hovered: number | null;
  hover: (passage: number | null) => void;
  /** First and last second of the text on screen. */
  visible: readonly [number, number] | null;
  setVisible: (visible: readonly [number, number] | null) => void;
  /** What is searched in the open text; "" for nothing. */
  query: string;
  /** Which hit is being looked at. */
  hit: number;
  search: (query: string, hit?: number) => void;
  /** Cues that differ from the former text, while they are marked. */
  changed: ReadonlySet<number> | null;
  setChanged: (changed: ReadonlySet<number> | null) => void;
  /** For another recording: the view stays, the rest goes. */
  reset: () => void;
}

export const useViewStore = create<ViewStore>()((set) => ({
  view: "passages",
  setView: (view) => set({ view, hovered: null }),
  hovered: null,
  hover: (hovered) => set({ hovered }),
  visible: null,
  setVisible: (visible) => set({ visible }),
  query: "",
  hit: 0,
  search: (query, hit = 0) => set({ query, hit }),
  changed: null,
  setChanged: (changed) => set({ changed }),
  reset: () =>
    set({ hovered: null, visible: null, query: "", hit: 0, changed: null }),
}));
