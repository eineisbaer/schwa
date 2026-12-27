import { create } from "zustand";
import { commands, type Cues, type HistoryEntry } from "@/bindings";
import i18n from "@/i18n";
import { notify } from "@/stores/noticeStore";
import { hasText, useTranscriptsStore } from "@/stores/transcriptsStore";
import { isLocked } from "./edit/lock";

/** What can be edited about a transcript. */
export interface Content {
  /** `null` without times; then `text` is what is edited. */
  cues: Cues | null;
  /** The names of the voices, "" for one without; empty if not told apart. */
  names: string[];
  text: string;
}

interface DocumentStore {
  /** The entry `content` belongs to. */
  id: number | null;
  /** `null` while nothing is open or it is still loading. */
  content: Content | null;
  canUndo: boolean;
  canRedo: boolean;
  /** Loads an entry, or what someone else changed about it. */
  open: (entry: HistoryEntry | null) => Promise<void>;
  /** Shows an edit at once, stores it, and makes it one step to undo. */
  change: (edit: (now: Content) => Partial<Content>) => Promise<void>;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  /** Resolves once the edits made so far are stored. */
  saved: () => Promise<void>;
}

const KEPT_STEPS = 100;

/** What belongs to one opened entry, also after another one is opened. */
interface Session {
  id: number;
  /** The stored state that the next edit builds on. */
  revision: number;
  /** Edits on their way to the backend, one after the other. */
  pending: number;
  saving: Promise<void>;
  /** A save failed: what was built on it is not sent. */
  broken: boolean;
  past: Content[];
  future: Content[];
}

const sameWords = (a: Cues, b: Cues) =>
  a.items.length === b.items.length &&
  a.items.every(
    (cue, i) =>
      cue.text === b.items[i].text &&
      cue.start_ms === b.items[i].start_ms &&
      cue.end_ms === b.items[i].end_ms,
  );

/** Who said what and what was noted, to tell whether that changed. */
const marking = ({ cues, names }: Content) =>
  JSON.stringify([
    names,
    cues?.items.map(({ speaker }) => speaker ?? null),
    cues?.notes,
  ]);

export const useDocumentStore = create<DocumentStore>()((set, get) => {
  let session: Session | null = null;
  // Loading takes a moment; only the entry opened last may appear.
  let turn = 0;

  const show = (content: Content | null) =>
    set({
      id: session?.id ?? null,
      content,
      canUndo: (session?.past.length ?? 0) > 0,
      canRedo: (session?.future.length ?? 0) > 0,
    });

  const load = async (entry: HistoryEntry) => {
    const mine = ++turn;
    if (session?.id !== entry.id) {
      session = null;
      show(null);
    }
    const result = entry.has_cues
      ? await commands.getHistoryCues(entry.id)
      : null;
    if (mine !== turn) return;
    if (result?.status === "error") console.error(result.error);
    const cues = result?.status === "ok" ? result.data : null;
    const loaded: Content = {
      cues: cues && cues.items.length > 0 ? cues : null,
      names: entry.speaker_names,
      text: entry.post_processed_text ?? entry.transcription_text,
    };
    const before = session && !session.broken ? session : null;
    const { content } = get();
    session = {
      id: entry.id,
      revision: entry.revision,
      pending: 0,
      saving: Promise.resolve(),
      broken: false,
      past: [],
      future: [],
    };
    // Changed by someone else, but the words are the same: the voices were
    // told apart, say. What could be undone still can, and this can too.
    if (
      before &&
      content?.cues &&
      loaded.cues &&
      sameWords(content.cues, loaded.cues)
    ) {
      const changed = marking(content) !== marking(loaded);
      session.past = changed ? [...before.past, content] : before.past;
      session.future = changed ? [] : before.future;
    }
    show(loaded);
    if (!cues || cues.pauses) return;
    // From before pauses were kept.
    const measured = await commands.measurePauses(entry.id);
    const now = get().content;
    if (mine !== turn || measured.status !== "ok" || !now?.cues) return;
    show({ ...now, cues: { ...now.cues, pauses: measured.data } });
  };

  const save = (content: Content): Promise<void> => {
    const current = session!;
    current.pending += 1;
    current.saving = current.saving.then(async () => {
      if (current.broken) return;
      const { id, revision } = current;
      let result;
      try {
        result = content.cues
          ? await commands.saveHistoryCues(
              id,
              revision,
              content.cues,
              content.names,
            )
          : await commands.saveHistoryText(id, revision, content.text);
      } catch (error) {
        result = { status: "error" as const, error };
      }
      current.pending -= 1;
      if (result.status === "ok") {
        current.revision = result.data;
        return;
      }
      current.broken = true;
      console.error("Failed to save an edit:", result.error);
      notify({ title: i18n.t("edit.saveFailed") });
      // What is on screen was never stored: back to what was.
      const entry = useTranscriptsStore
        .getState()
        .entries.find((other) => other.id === id);
      if (entry && session === current) await load(entry);
    });
    return current.saving;
  };

  /** Goes one step from one pile to the other. */
  const step = (from: "past" | "future", to: "past" | "future") => {
    const { content } = get();
    if (!session || session.broken || !content || isLocked(session.id)) {
      return Promise.resolve();
    }
    const next = session[from].pop();
    if (!next) return Promise.resolve();
    session[to].push(content);
    // Pauses may have been measured since.
    const pauses = content.cues?.pauses;
    const restored = next.cues
      ? { ...next, cues: { ...next.cues, pauses } }
      : next;
    show(restored);
    return save(restored);
  };

  return {
    id: null,
    content: null,
    canUndo: false,
    canRedo: false,

    open: async (entry) => {
      // Every edit made here comes back as an update of the entry, also the one
      // that removed the last word and can still be undone.
      if (
        entry &&
        session?.id === entry.id &&
        entry.revision <= session.revision + session.pending
      ) {
        return;
      }
      if (!entry || !hasText(entry)) {
        turn += 1;
        session = null;
        show(null);
        return;
      }
      await load(entry);
    },

    change: (edit) => {
      const { content } = get();
      if (!session || session.broken || !content) return Promise.resolve();
      const next = { ...content, ...edit(content) };
      if (
        next.cues === content.cues &&
        next.names === content.names &&
        next.text === content.text
      ) {
        return Promise.resolve();
      }
      session.past = [...session.past.slice(1 - KEPT_STEPS), content];
      session.future = [];
      show(next);
      return save(next);
    },

    undo: () => step("past", "future"),
    redo: () => step("future", "past"),
    saved: () => session?.saving ?? Promise.resolve(),
  };
});
