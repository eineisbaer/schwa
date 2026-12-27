// The suggestions of the open recording, and one run of going through them.
import { create } from "zustand";
import { commands, type Cues, type Suggestion } from "@/bindings";
import { useDocumentStore } from "../documentStore";
import { accept, startAt, type Place, type Step } from "./places";

/** What one answer did, for the summary and for ⌘Z. */
interface Answer {
  index: number;
  accepted: number;
  later: number;
  rejected: Suggestion[];
  /** The text as accepting left it. */
  cues: Cues | null;
}

export interface Run {
  /** The suggestions of each question, as they were when it started. */
  queue: Suggestion[][];
  index: number;
  answers: Answer[];
  done: boolean;
}

export const sameSuggestion = (a: Suggestion, b: Suggestion) =>
  a.kind === b.kind && a.start_ms === b.start_ms && a.text === b.text;

interface ReviewStore {
  id: number | null;
  found: Suggestion[];
  rejected: Suggestion[];
  /** Where the last run stopped. */
  at: Suggestion | null;
  /** Whether the decisions were read; from then on they are kept here. */
  loaded: boolean;
  run: Run | null;
  /** What the text marks: these words, and the note that would be written. */
  looked: { cues: number[]; note: string | null } | null;
  load: (id: number) => Promise<void>;
  /** Goes on where the last run stopped, or begins at question `from`. */
  start: (steps: Step[], from?: number) => void;
  /** Marks or notes `chosen`; `left` are places of the same name that are none. */
  accept: (chosen: Place[], left: Place[], note: string) => void;
  reject: (places: Place[]) => void;
  later: (places: Place[]) => void;
  /** Takes the last answer back; `false` if there is none that can be. */
  back: () => boolean;
  stop: () => void;
  look: (looked: ReviewStore["looked"]) => void;
}

export const useReviewStore = create<ReviewStore>()((set, get) => {
  const keep = () => {
    const { id, rejected, at } = get();
    if (id === null) return;
    void commands
      .saveReviewDecisions(id, { rejected, at })
      .then((result) => {
        if (result.status === "error") console.error(result.error);
      })
      .catch((error) => console.error(error));
  };

  /** Notes what was answered and goes on to the next question. */
  const answer = (
    given: Partial<Omit<Answer, "index">> & { rejected?: Suggestion[] },
  ) => {
    const { run, rejected } = get();
    if (!run || run.done) return;
    const added = given.rejected ?? [];
    const done = run.index + 1 >= run.queue.length;
    set({
      rejected: [...rejected, ...added],
      at: done ? null : run.queue[run.index + 1][0],
      run: {
        ...run,
        index: done ? run.index : run.index + 1,
        done,
        answers: [
          ...run.answers,
          {
            index: run.index,
            accepted: 0,
            later: 0,
            cues: null,
            ...given,
            rejected: added,
          },
        ],
      },
      ...(done && { looked: null }),
    });
    keep();
  };

  return {
    id: null,
    found: [],
    rejected: [],
    at: null,
    loaded: false,
    run: null,
    looked: null,

    load: async (id) => {
      if (get().id !== id) {
        set({
          id,
          found: [],
          rejected: [],
          at: null,
          loaded: false,
          run: null,
          looked: null,
        });
      }
      const result = await commands.getReview(id);
      if (get().id !== id) return;
      if (result.status === "error") {
        console.error("Could not look for suggestions:", result.error);
        return;
      }
      const { found, rejected, at } = result.data;
      set(get().loaded ? { found } : { found, rejected, at, loaded: true });
    },

    start: (steps, from) => {
      if (steps.length === 0) return;
      const queue = steps.map(({ places }) =>
        places.map(({ suggestion }) => suggestion),
      );
      const index = from ?? startAt(steps, get().at);
      set({ run: { queue, index, answers: [], done: false } });
    },

    accept: (chosen, left, note) => {
      const document = useDocumentStore.getState();
      if (chosen.length > 0) {
        void document.change(({ cues }) =>
          cues ? { cues: accept(cues, chosen, note) } : {},
        );
      }
      answer({
        accepted: chosen.length,
        cues:
          chosen.length > 0
            ? (useDocumentStore.getState().content?.cues ?? null)
            : null,
        rejected: left.map(({ suggestion }) => suggestion),
      });
    },

    reject: (places) =>
      answer({ rejected: places.map(({ suggestion }) => suggestion) }),

    later: (places) => answer({ later: places.length }),

    back: () => {
      const { run, rejected } = get();
      // A question that dropped out answered nothing, and would again.
      const answers = [...(run?.answers ?? [])];
      let last = answers.pop();
      while (last && !(last.accepted || last.later || last.rejected.length)) {
        last = answers.pop();
      }
      if (!run || !last) return false;
      if (last.cues) {
        const { content, undo } = useDocumentStore.getState();
        // Something else was edited since: ⌘Z is about that.
        if (
          content?.cues?.items !== last.cues.items ||
          content.cues.notes !== last.cues.notes
        ) {
          return false;
        }
        void undo();
      }
      const { index, rejected: added } = last;
      set({
        rejected: rejected.filter((one) => !added.includes(one)),
        at: run.queue[index][0],
        run: { ...run, index, done: false, answers },
      });
      keep();
      return true;
    },

    stop: () => {
      const { run } = get();
      if (!run) return;
      const at = run.done ? null : run.queue[run.index][0];
      set({ run: null, looked: null, at });
      keep();
    },

    look: (looked) => set({ looked }),
  };
});
