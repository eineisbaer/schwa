// Who says what. Voices with the same name count as one (see `voicesBy`).
import type { Cues } from "@/bindings";
import { voicesBy, type Passage } from "../transcript";

/** How a voice is called, also one without a name. */
type NameOf = (voice: number) => string;

/** The voices that say anything, each with its part of the talking time. */
export const voiceShares = ({ items }: Cues, names: string[]) => {
  const voiceOf = voicesBy(names);
  const times = new Map<number, number>();
  let total = 0;
  for (const { speaker, start_ms, end_ms } of items) {
    const voice = voiceOf(speaker);
    if (voice === null) continue;
    times.set(voice, (times.get(voice) ?? 0) + end_ms - start_ms);
    total += end_ms - start_ms;
  }
  return [...times]
    .sort(([a], [b]) => a - b)
    .map(([voice, time]) => ({ voice, share: total ? time / total : 0 }));
};

/** All entries of `names` that are the same voice as `voice`. */
const sameAs = (names: string[], voice: number): number[] =>
  names[voice]
    ? names.flatMap((name, i) => (name === names[voice] ? [i] : []))
    : [voice];

const renamed = (names: string[], voices: number[], name: string) =>
  names.map((old, i) => (voices.includes(i) ? name : old));

/** Makes two voices one, under a name one of them had if either did. */
export const mergeVoices = (
  names: string[],
  from: number,
  into: number,
  nameOf: NameOf,
): string[] =>
  renamed(
    names,
    [...sameAs(names, from), ...sameAs(names, into)],
    names[into] || names[from] || nameOf(into),
  );

/**
 * Gives a voice a name. `into` is the voice it was merged with by that, if the
 * name was already another one's.
 */
export const nameVoice = (
  names: string[],
  voice: number,
  name: string,
  nameOf: NameOf,
): { names: string[]; into: number | null } => {
  const wanted = name.trim();
  const mine = sameAs(names, voice);
  const other = names.findIndex(
    (_, i) => !mine.includes(i) && nameOf(i) === wanted,
  );
  if (other >= 0) {
    const all = [...mine, ...sameAs(names, other)];
    return { names: renamed(names, all, wanted), into: other };
  }
  // Without a name, voices that were merged would come apart again.
  if (!wanted && mine.length > 1) return { names, into: null };
  return { names: renamed(names, mine, wanted), into: null };
};

/** Gives the words of one passage to a voice. */
export const giveTo = (
  cues: Cues,
  passages: Passage[],
  index: number,
  voice: number,
): Cues => {
  const cuesIn = ({ sentences }: Passage) =>
    sentences.flatMap(({ words }) => words.map(({ cue }) => cue));
  const own = cuesIn(passages[index]);
  const before = index > 0 ? cuesIn(passages[index - 1]).pop()! : -1;
  const after = passages[index + 1]
    ? cuesIn(passages[index + 1])[0]
    : cues.items.length;
  let from = own[0];
  let to = own[own.length - 1];
  // The hidden words around it, said in the same breath, go along.
  const speaker = cues.items[from].speaker;
  while (from - 1 > before && cues.items[from - 1].speaker === speaker) {
    from -= 1;
  }
  while (to + 1 < after && cues.items[to + 1].speaker === speaker) to += 1;
  return {
    ...cues,
    items: cues.items.map((cue, i) =>
      i >= from && i <= to ? { ...cue, speaker: voice } : cue,
    ),
  };
};

/** A voice that says nothing yet, and the names with room for it. */
export const newVoice = (
  { items }: Cues,
  names: string[],
): { voice: number; names: string[] } => {
  const used = new Set(items.map(({ speaker }) => speaker));
  const free = names.findIndex((_, i) => !used.has(i));
  const voice = free < 0 ? names.length : free;
  const next = [...names];
  next[voice] = "";
  return { voice, names: next };
};

export const withoutVoices = (cues: Cues): Cues => ({
  ...cues,
  items: cues.items.map(({ speaker: _, ...cue }) => cue),
});

/** The colour of a voice; there are six, then they repeat. */
export const voiceColor = (voice: number) => `var(--color-voice-${voice % 6})`;
export const voiceTextColor = (voice: number) =>
  `var(--color-voice-text-${voice % 6})`;
