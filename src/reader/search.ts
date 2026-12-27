import type { Passage } from "./transcript";

export interface Hit {
  passage: number;
  /** The cues it touches, in order. */
  cues: number[];
  /** Seconds. */
  at: number;
}

const plain = (text: string) =>
  text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Finds words and phrases, whatever their case and punctuation. */
export const findHits = (passages: Passage[], query: string): Hit[] => {
  const wanted = query.split(/\s+/).map(plain).filter(Boolean).join(" ");
  if (!wanted) return [];
  return passages.flatMap((passage) => {
    const words = passage.sentences
      .flatMap((sentence) => sentence.words)
      .map((word) => ({ word, text: plain(word.text) }))
      .filter(({ text }) => text);
    const starts: number[] = [];
    let line = "";
    for (const { text } of words) {
      starts.push(line.length);
      line += `${text} `;
    }
    const hits: Hit[] = [];
    let from = line.indexOf(wanted);
    while (from >= 0) {
      const end = from + wanted.length;
      const touched = words.filter(
        ({ text }, i) => starts[i] < end && starts[i] + text.length > from,
      );
      hits.push({
        passage: passage.index,
        cues: touched.map(({ word }) => word.cue),
        at: touched[0].word.start,
      });
      from = line.indexOf(wanted, end);
    }
    return hits;
  });
};
