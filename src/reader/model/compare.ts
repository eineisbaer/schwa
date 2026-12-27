// Where a text written again differs from the one before.
import type { Cue } from "@/bindings";

export interface Comparison {
  /** How many places differ; changes next to each other are one. */
  places: number;
  /** The current cues at those places. */
  cues: Set<number>;
}

// Both texts belong to the same sound, so a word is only looked for around the
// time it was said. That keeps hours of speech quick to compare.
const NEARBY_MS = 8000;

interface Spoken {
  word: string;
  at: number;
  cue: number;
}

const spoken = (cues: Cue[]): Spoken[] => {
  let latest = 0;
  return cues.flatMap(({ text, start_ms, end_ms }, cue) => {
    const words = text
      .toLowerCase()
      .split(/\s+/)
      .map((word) => word.replace(/[^\p{L}\p{M}\p{N}]/gu, ""))
      .filter(Boolean);
    return words.map((word, i) => {
      // A cue of several words says them one after the other.
      const at = start_ms + ((end_ms - start_ms) * i) / words.length;
      latest = Math.max(latest, at);
      return { word, at: latest, cue };
    });
  });
};

/** The longest run of words both have, in order, as pairs of positions. */
const matches = (a: Spoken[], b: Spoken[]): [number, number][] => {
  // Row i covers the words of b near a[i - 1]: positions base[i] to end[i] of
  // b, each holding how many words match up to there.
  const base = new Int32Array(a.length + 1);
  const end = new Int32Array(a.length + 1);
  const offset = new Int32Array(a.length + 1);
  let size = 1;
  let low = 0;
  let high = 0;
  for (let i = 1; i <= a.length; i += 1) {
    const { at } = a[i - 1];
    while (low < b.length && b[low].at < at - NEARBY_MS) low += 1;
    while (high < b.length && b[high].at <= at + NEARBY_MS) high += 1;
    base[i] = low;
    end[i] = Math.max(low, high);
    offset[i] = size;
    size += end[i] - base[i] + 1;
  }
  const counts = new Int32Array(size);
  const count = (i: number, j: number) =>
    counts[offset[i] + Math.min(j, end[i]) - base[i]];
  for (let i = 1; i <= a.length; i += 1) {
    const { word } = a[i - 1];
    counts[offset[i]] = count(i - 1, base[i]);
    for (let j = base[i] + 1; j <= end[i]; j += 1) {
      const here = offset[i] + j - base[i];
      counts[here] =
        b[j - 1].word === word
          ? count(i - 1, j - 1) + 1
          : Math.max(count(i - 1, j), counts[here - 1]);
    }
  }

  const pairs: [number, number][] = [];
  let i = a.length;
  let j = b.length;
  while (i > 0 && j > 0) {
    j = Math.min(j, end[i]);
    if (j > base[i] && a[i - 1].word === b[j - 1].word) {
      i -= 1;
      j -= 1;
      pairs.push([i, j]);
    } else if (j > base[i] && count(i, j - 1) === count(i, j)) {
      j -= 1;
    } else {
      i -= 1;
    }
  }
  return pairs.reverse();
};

export const compareCues = (before: Cue[], after: Cue[]): Comparison => {
  const a = spoken(before);
  const b = spoken(after);
  const cues = new Set<number>();
  let places = 0;
  let lastA = -1;
  let lastB = -1;
  for (const [i, j] of [...matches(a, b), [a.length, b.length]]) {
    if (i > lastA + 1 || j > lastB + 1) {
      places += 1;
      for (let at = lastB + 1; at < j; at += 1) cues.add(b[at].cue);
      // Words that are gone: the one beside them shows where.
      const beside = b[lastB] ?? b[j];
      if (j === lastB + 1 && beside) cues.add(beside.cue);
    }
    lastA = i;
    lastB = j;
  }
  return { places, cues };
};
