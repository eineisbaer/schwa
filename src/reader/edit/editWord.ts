// What typing one word anew does to the cues.
import type { Cues } from "@/bindings";
import type { Sentence } from "../transcript";
import { editorText, editSentence } from "./editSentence";

/**
 * A word apart from the punctuation and the marks of a name around it, as
 * `[before, word, behind]`. The stress marks and the "/" of a broken word are
 * part of the word.
 */
export const splitWord = (text: string): [string, string, string] => {
  let [, lead, core, trail] =
    /^([^\p{L}\p{N}_]*)(.*?)([^\p{L}\p{N}_]*)$/su.exec(text)!;
  // Nothing but punctuation is a word of its own.
  if (!core) return ["", text, ""];
  if (/^\/(?!\/)/.test(trail)) {
    core += "/";
    trail = trail.slice(1);
  }
  return [lead, core, trail];
};

const ENDING = /[.!?…]/g;
const ENDS = /[.!?…]["'”“’»)\]]*( ##)?$/;

/**
 * The cues after the word of `cue` was typed anew; the same ones if it stayed.
 * `sentence` is the shown one it stands in. Typing nothing removes it.
 */
export const editWord = (
  cues: Cues,
  sentence: Sentence,
  cue: number,
  typed: string,
  names: string[],
): Cues => {
  const at = sentence.words.findIndex((word) => word.cue === cue);
  const word = sentence.words[at];
  if (!word) return cues;
  const [lead, core, trail] = splitWord(word.marked);
  const text = typed.replace(/\s+/g, " ").trim();
  if (text === core) return cues;

  // Only this word, so that no other one can be taken for it.
  const alone = { ...sentence, words: [word] };
  const notes = editorText({
    ...sentence,
    words: [{ ...word, marked: "" }],
  }).trim();
  // Punctuation that was typed replaces the one that stood there.
  const behind = /[.,;:!?…]$/.test(text)
    ? trail.replace(/[.,;:!?…]/g, "")
    : trail;
  const wording = [text && lead + text + behind, notes]
    .filter(Boolean)
    .join(" ");
  const next = editSentence(cues, alone, wording, names);
  if (text) return next;

  // What stood around the removed word and is still needed moves to a
  // neighbour.
  const changed = new Map<number, string>();
  const before = sentence.words[at - 1]?.cue;
  const after = sentence.words[at + 1]?.cue;
  if (before !== undefined) {
    let other = cues.items[before].text;
    const ending = trail.match(ENDING)?.join("");
    if (ending && !ENDS.test(other)) {
      other = other.replace(/[,;:]+$/, "") + ending;
    }
    if (trail.includes("##") && !lead.includes("@@")) {
      other = other.replace(/([.,;:!?…]*)$/, " ##$1");
    }
    changed.set(before, other);
  }
  if (after !== undefined && lead.includes("@@") && !trail.includes("##")) {
    changed.set(after, `@@ ${cues.items[after].text}`);
  }
  if (changed.size === 0) return next;
  const replaced = new Map(
    Array.from(changed, ([i, value]) => [cues.items[i], value]),
  );
  return {
    ...next,
    items: next.items.map((item) => {
      const value = replaced.get(item);
      return value === undefined || value === item.text
        ? item
        : { ...item, text: value };
    }),
  };
};
