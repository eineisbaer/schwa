import type { Passage } from "../transcript";

export interface SpokenWord {
  cue: number;
  /** Seconds. */
  start: number;
  end: number;
  passage: number;
}

/** All words in the order they are shown, which is the order they are said. */
export const spokenWords = (passages: Passage[]): SpokenWord[] =>
  passages.flatMap((passage, index) =>
    passage.sentences.flatMap((sentence) =>
      sentence.words.map(({ cue, start, end }) => ({
        cue,
        start,
        end,
        passage: index,
      })),
    ),
  );

/** The first of `count` for which `test` holds, or `count`; it must stay true. */
export const firstWhere = (
  count: number,
  test: (index: number) => boolean,
): number => {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (test(middle)) high = middle;
    else low = middle + 1;
  }
  return low;
};

/** The word being said at `time`, or -1 before the first. */
export const wordAt = (words: SpokenWord[], time: number): number =>
  firstWhere(words.length, (i) => words[i].start > time + 0.02) - 1;

/**
 * The first word that starts at `start`; if none does any more, the last one
 * before it.
 */
export const indexAt = (words: SpokenWord[], start: number): number => {
  const i = firstWhere(words.length, (i) => words[i].start >= start - 0.001);
  return words[i]?.start <= start + 0.001 ? i : Math.max(0, i - 1);
};

/** Which hit lies closest to `atMs`. */
export const nearest = (
  hits: { at: number }[],
  atMs: number | null,
): number => {
  if (atMs === null) return 0;
  const apart = (i: number) => Math.abs(hits[i].at - atMs / 1000);
  return hits.reduce((best, _, i) => (apart(i) < apart(best) ? i : best), 0);
};
