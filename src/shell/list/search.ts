import type { SearchHit } from "@/bindings";

export interface Answer {
  query: string;
  /** `null` if the search failed. */
  hits: SearchHit[] | null;
}

const MIN_LETTERS = 2;

/** Asks while someone types, and only ever shows the answer to the last question. */
export const createSearcher = (
  ask: (query: string) => Promise<SearchHit[]>,
  show: (answer: Answer | null) => void,
  delay = 120,
) => {
  let turn = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (text: string) => {
    const query = text.trim();
    const mine = ++turn;
    clearTimeout(timer);
    if (query.length < MIN_LETTERS) {
      show(null);
      return;
    }
    timer = setTimeout(async () => {
      const hits = await ask(query).catch((error) => {
        console.error("Failed to search:", error);
        return null;
      });
      if (mine === turn) show({ query, hits });
    }, delay);
  };
};
