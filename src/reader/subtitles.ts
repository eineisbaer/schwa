// Cuts cues into subtitles exactly as the exported .srt file does
// (src-tauri/src/transcript_export.rs); both are tested with the same cases.
import type { Cue, Cues } from "@/bindings";
import { toPassages, voicesBy, type Passage, type Word } from "./transcript";

/** A subtitle, as a passage of one sentence. */
export interface Subtitle extends Passage {
  /** The lines as the file has them, "Name: " included. */
  lines: string[];
  /** Each word as it is shown, with the space or line break before it. */
  shown: string[];
}

const LINE_CHARS = 42;
const MAX_LINES = 2;
const MAX_DURATION = 6000;
const PAUSE = 700;

const size = (text: string): number => [...text].length;
const tokensOf = (text: string): string[] => text.split(/\s+/).filter(Boolean);

/** Greedy line filling. */
const fillLines = (words: string[]): string[] => {
  const lines: string[] = [];
  for (const word of words) {
    const last = lines[lines.length - 1];
    if (last !== undefined && size(last) + 1 + size(word) <= LINE_CHARS) {
      lines[lines.length - 1] = `${last} ${word}`;
    } else {
      lines.push(word);
    }
  }
  return lines;
};

/** The lines of a subtitle; two are evened out. */
const wrap = (text: string): string[] => {
  const words = tokensOf(text);
  const lines = fillLines(words);
  if (lines.length !== 2) return lines;
  let best = lines;
  let difference = Infinity;
  for (let at = 1; at < words.length; at += 1) {
    const pair = [words.slice(0, at).join(" "), words.slice(at).join(" ")];
    if (pair.some((line) => size(line) > LINE_CHARS)) continue;
    const apart = Math.abs(size(pair[0]) - size(pair[1]));
    if (apart < difference) [best, difference] = [pair, apart];
  }
  return best;
};

// Dots that do not end a sentence: "z. B.", "3. März", "Dr. Albers".
const ABBREVIATION =
  /^["'„“(]*(\p{L}|\d+|dr|prof|nr|hr|fr|st|ca|bzw|usw|vgl|mr|mrs|ms)\.$/iu;

const endsSentence = (text: string): boolean =>
  /[.!?…]$/.test(text.replace(/[)\]}"'”“’»«]+$/, "")) &&
  !ABBREVIATION.test(text);

const TRAILING = /^[.,;:!?…)\]}"'”“’»]+$/;

/** A word with its punctuation, and the cues it is made of. */
interface Unit {
  text: string;
  start: number;
  end: number;
  speaker: number | null;
  cues: number[];
}

/** What a subtitle is made of, before it is shown. */
interface Cut {
  start: number;
  end: number;
  speaker: number | null;
  lines: string[];
  cues: number[];
}

const textOf = (units: Unit[]): string =>
  units.map((unit) => unit.text).join(" ");

const endOf = (units: Unit[]): number =>
  units.reduce((latest, unit) => Math.max(latest, unit.end), 0);

/** Whether the units make one subtitle; a single one always does. */
const fits = (units: Unit[]): boolean =>
  units.length === 1 ||
  (endOf(units) - units[0].start <= MAX_DURATION &&
    fillLines(tokensOf(textOf(units))).length <= MAX_LINES);

const cutOf = (units: Unit[]): Cut => {
  const { start, speaker } = units[0];
  return {
    start,
    end: Math.min(endOf(units), start + MAX_DURATION),
    speaker,
    lines: wrap(textOf(units)),
    cues: units.flatMap((unit) => unit.cues),
  };
};

/** How many of the units from `from` on go into one subtitle. */
const fill = (units: Unit[], from: number): number => {
  let take = 1;
  while (
    from + take < units.length &&
    fits(units.slice(from, from + take + 1))
  ) {
    take += 1;
  }
  return take;
};

const charsIn = (units: Unit[]): number =>
  units.reduce((total, unit) => total + size(unit.text) + 1, 0);

/** As few subtitles as possible; the last two share their words evenly. */
const splitSentence = (sentence: Unit[], out: Cut[]) => {
  let rest = sentence;
  while (rest.length > 0) {
    let take = fill(rest, 0);
    if (take < rest.length && take + fill(rest, take) === rest.length) {
      let least = Infinity;
      for (let n = 1, most = take; n <= most; n += 1) {
        if (!fits(rest.slice(n))) continue;
        // A comma near the middle is a better place than the middle.
        const bonus = /[,;:]$/.test(rest[n - 1].text) ? LINE_CHARS / 2 : 0;
        const apart = Math.max(
          0,
          Math.abs(charsIn(rest.slice(0, n)) - charsIn(rest.slice(n))) - bonus,
        );
        if (apart < least) [take, least] = [n, apart];
      }
    }
    out.push(cutOf(rest.slice(0, take)));
    rest = rest.slice(take);
  }
};

type Label = (speaker: number | null) => string | null;

const groupWords = (items: Cue[], units: Unit[], label: Label): Cut[] => {
  const cuts: Cut[] = [];
  let from = 0;
  units.forEach((unit, i) => {
    const next = units[i + 1];
    if (
      next &&
      next.start - unit.end < PAUSE &&
      !endsSentence(unit.text) &&
      next.speaker === unit.speaker
    ) {
      return;
    }
    const sentence = units.slice(from, i + 1);
    from = i + 1;
    // Named only now, so the name cannot change where sentences end.
    const name = label(sentence[0].speaker);
    if (name) {
      sentence[0] = { ...sentence[0], text: `${name} ${sentence[0].text}` };
    }
    splitSentence(sentence, cuts);
  });
  return cuts;
};

/** Models overlap neighbours slightly; the earlier subtitle gives way. */
const repairTimes = (cuts: Cut[]) => {
  cuts.forEach((cut, i) => {
    cut.end = Math.max(cut.end, cut.start);
    const previous = cuts[i - 1];
    if (previous && cut.start < previous.end) {
      previous.end = Math.max(cut.start, previous.start);
      cut.start = previous.end;
      cut.end = Math.max(cut.end, cut.start);
    }
  });
};

/** "Name:", with words cut so that no line gets too long from the name alone. */
const prefix = (name: string): string =>
  `${tokensOf(name)
    .map((word) => [...word].slice(0, LINE_CHARS - 1).join(""))
    .join(" ")}:`;

/** The words of a cut, found again in its lines. */
const wordsOf = (
  cut: Cut,
  items: Cue[],
  marked: string[],
  name: string | null,
) => {
  const text = cut.lines.join("\n");
  const words: Word[] = [];
  const shown: string[] = [];
  let at = 0;
  for (const token of tokensOf(name ?? "")) {
    at = text.indexOf(token, at) + token.length;
  }
  for (const index of cut.cues) {
    const cue = items[index];
    let start = -1;
    let end = at;
    for (const token of tokensOf(cue.text)) {
      const found = text.indexOf(token, end);
      if (start < 0) start = found;
      end = found + token.length;
    }
    const before = words.length > 0 ? text.slice(at, start) : "";
    shown.push(before + text.slice(start, end));
    words.push({
      cue: index,
      start: cue.start_ms / 1000,
      end: cue.end_ms / 1000,
      text: cue.text.trim(),
      marked: marked[index].trim(),
      mark: cue.mark ?? null,
      after: [],
    });
    at = end;
  }
  return { words, shown };
};

/**
 * The cues as the smoothed transcript reads them: a marked word is left empty,
 * and its neighbour takes its capital or full stop. `marked` is the same with
 * the marks of names and of stress, for the editor.
 */
const withoutMarked = (cues: Cues, names: string[]) => {
  const kept = new Map(
    toPassages(cues, "smooth", names)
      .flatMap(({ sentences }) => sentences)
      .flatMap(({ words }) => words)
      .map((word) => [word.cue, word]),
  );
  return {
    items: cues.items.map((cue, i) => ({
      ...cue,
      text: kept.get(i)?.text ?? "",
    })),
    marked: cues.items.map((_, i) => kept.get(i)?.marked ?? ""),
  };
};

/** `language` is the app's, for the name of an unnamed voice. */
export const toSubtitles = (
  cues: Cues,
  names: string[],
  language = globalThis.document?.documentElement.lang ?? "",
): Subtitle[] => {
  const { kind } = cues;
  const { items, marked } = withoutMarked(cues, names);
  const merged = voicesBy(names);
  const voice = (speaker: number | null | undefined) =>
    names.length > 0 && (speaker ?? 0) >= names.length ? null : merged(speaker);
  const word = language.startsWith("de") ? "Sprecher" : "Speaker";
  let written: number | null = null;
  const label: Label = (speaker) => {
    const name =
      names.length > 0 && speaker !== null && speaker !== written
        ? prefix(names[speaker].trim() || `${word} ${speaker + 1}`)
        : null;
    if (name) written = speaker;
    return name;
  };

  const units: Unit[] = [];
  items.forEach((cue, index) => {
    const text = cue.text.trim();
    if (!text) return;
    const last = units[units.length - 1];
    if (kind === "word" && last && TRAILING.test(text)) {
      last.text += text;
      last.end = Math.max(last.end, cue.end_ms);
      last.cues.push(index);
      return;
    }
    units.push({
      text,
      start: cue.start_ms,
      end: cue.end_ms,
      speaker: voice(cue.speaker),
      cues: [index],
    });
  });
  const cuts =
    kind === "word"
      ? groupWords(items, units, label)
      : units.map((unit): Cut => {
          const name = label(unit.speaker);
          return {
            start: unit.start,
            end: unit.end,
            speaker: unit.speaker,
            lines: wrap(name ? `${name} ${unit.text}` : unit.text),
            cues: unit.cues,
          };
        });
  repairTimes(cuts);

  written = null;
  let spoke: number | null = null;
  return cuts.map((cut, index) => {
    const name = label(cut.speaker);
    const { words, shown } = wordsOf(cut, items, marked, name);
    const start = cut.start / 1000;
    const end = cut.end / 1000;
    const newVoice = cut.speaker !== null && cut.speaker !== spoke;
    spoke = cut.speaker;
    return {
      index,
      start,
      end,
      speaker: cut.speaker,
      newVoice,
      pauseAfter: null,
      sentences: [{ index, start, end, words }],
      lines: cut.lines,
      shown,
    };
  });
};
