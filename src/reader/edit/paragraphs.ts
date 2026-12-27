// A text without times, as paragraphs that can be corrected one at a time.

/** As long as a paragraph of a text with times gets (transcript.ts). */
const PARAGRAPH_CHARS = 420;

export interface Paragraph {
  text: string;
  /** Where it stands in the whole text. */
  from: number;
  to: number;
}

/** At line breaks; a long block also at the end of a sentence. */
export const paragraphsOf = (text: string): Paragraph[] => {
  const paragraphs: Paragraph[] = [];
  let from: number | null = null;
  const words = [...text.matchAll(/\S+/g)];
  words.forEach((match, i) => {
    const word = match[0];
    from ??= match.index;
    const to = match.index + word.length;
    const next = words[i + 1];
    if (
      !next ||
      text.slice(to, next.index).includes("\n") ||
      (to - from >= PARAGRAPH_CHARS && /[.!?…]["'”“’»)\]]*$/.test(word))
    ) {
      paragraphs.push({ text: text.slice(from, to), from, to });
      from = null;
    }
  });
  return paragraphs;
};

/** The whole text with paragraph `index` reworded; "" takes it out. */
export const rewrite = (
  text: string,
  index: number,
  wording: string,
): string => {
  const paragraphs = paragraphsOf(text);
  const { from, to } = paragraphs[index];
  const words = wording.trim().replace(/\s+/g, " ");
  if (words === paragraphs[index].text.replace(/\s+/g, " ")) return text;
  if (words) return text.slice(0, from) + words + text.slice(to);
  const next = paragraphs[index + 1];
  return next
    ? text.slice(0, from) + text.slice(next.from)
    : text.slice(0, paragraphs[index - 1]?.to ?? 0);
};
