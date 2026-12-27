// What "Betonen" and "Name" do to the text in the field, for what is selected
// in it, or the word at the cursor.
import { STRESS, unstressed } from "../transcript";

/** Put `text` in place of what stands from `from` to `to`. */
export interface Change {
  from: number;
  to: number;
  text: string;
}

const NAME = /@@ ?(.*?) ?##/g;

/** The selection without its spaces, out to where the words end. */
const words = (text: string, from: number, to: number): [number, number] => {
  while (from < to && /\s/.test(text[from])) from += 1;
  while (to > from && /\s/.test(text[to - 1])) to -= 1;
  while (from > 0 && !/\s/.test(text[from - 1])) from -= 1;
  while (to < text.length && !/\s/.test(text[to])) to += 1;
  return [from, to];
};

/** The marks of a kind that the selection touches. */
const touched = (text: string, mark: RegExp, from: number, to: number) =>
  [...text.matchAll(mark)].filter(
    ({ index, 0: found }) =>
      index < Math.max(to, from + 1) && index + found.length > from,
  );

/** Underlines the letters as stressed, or takes that back. */
export const stress = (
  text: string,
  from: number,
  to: number,
): Change | null => {
  if (from === to) [from, to] = words(text, from, to);
  const stressed = touched(text, STRESS, from, to);
  if (stressed.length > 0) {
    const last = stressed[stressed.length - 1];
    from = Math.min(from, stressed[0].index);
    to = Math.max(to, last.index + last[0].length);
    return { from, to, text: unstressed(text.slice(from, to)) };
  }
  const selected = text.slice(from, to);
  // Notes are no speech.
  const changed = selected.replace(/\([^()]*\)|[\p{L}\p{M}]+/gu, (found) =>
    found.startsWith("(") ? found : `_${found}_`,
  );
  return changed === selected ? null : { from, to, text: changed };
};

/** Marks whole words as a real name, or takes that back. */
export const markName = (
  text: string,
  from: number,
  to: number,
): Change | null => {
  const [name] = touched(text, NAME, from, to);
  if (name) {
    return {
      from: name.index,
      to: name.index + name[0].length,
      text: name[1],
    };
  }
  [from, to] = words(text, from, to);
  // Punctuation stays outside.
  const [, lead, found] = /^([^\p{L}\p{N}_]*)(.*?)[^\p{L}\p{N}_]*$/su.exec(
    text.slice(from, to),
  )!;
  if (!found) return null;
  return {
    from: from + lead.length,
    to: from + lead.length + found.length,
    text: `@@ ${found} ##`,
  };
};
