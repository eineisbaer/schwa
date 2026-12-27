// Turns cues into the passages someone reads: word for word, smoothed, or as
// the university course wants it, "Uni" (section 7a of the reading window
// spec). The exporter applies the same rules
// (src-tauri/src/transcript_style.rs), and both are tested against
// tests/fixtures/transcript-style.json.
import type { Cue, CueMark, Cues, Pause, TranscriptStyle } from "@/bindings";

/** Something between the words, as it is shown: "(..)", "(lacht)". */
export interface Aside {
  kind: "pause" | "note";
  text: string;
  /** As it is edited: a note in its brackets, also where dots stand for it. */
  marked: string;
  /** Seconds. */
  at: number;
  /** How long a pause or an unintelligible passage is, in seconds; else 0. */
  length: number;
}

export interface Word {
  /** Which cue it is. */
  cue: number;
  /** Seconds. */
  start: number;
  end: number;
  /** As the style writes it; "Uni" keeps the `_` around a stressed syllable. */
  text: string;
  /** As it is edited, with the marks of names and of stress. */
  marked: string;
  mark: CueMark | null;
  after: Aside[];
}

export interface Sentence {
  /** Position among all sentences shown. */
  index: number;
  start: number;
  end: number;
  words: Word[];
}

export interface Passage {
  index: number;
  start: number;
  end: number;
  /** The voice, counted from 0; `null` if the voices were not told apart. */
  speaker: number | null;
  /** Someone else spoke before, so the name is worth saying. */
  newVoice: boolean;
  /** Silence after it in whole seconds, if long enough to mention. */
  pauseAfter: number | null;
  sentences: Sentence[];
}

type Voice = (speaker: number | null | undefined) => number | null;

/** Voices given the same name are one: that is how a split voice is mended. */
export const voicesBy =
  (names: string[]): Voice =>
  (speaker) => {
    if (speaker == null) return null;
    return names[speaker] ? names.indexOf(names[speaker]) : speaker;
  };

/** A stressed syllable. Only a pair of underscores around letters counts. */
export const STRESS = /_([\p{L}\p{M}]+)_/gu;

export const unstressed = (text: string): string => text.replace(STRESS, "$1");

/** The text without the marks of stress and of names: "@@ Name ##". */
export const unmarked = (text: string): string =>
  unstressed(text).replace(/@@ ?| ?##/g, "");

/** "mhm", "hm", "aha" and the like, but no "äh" or "ähm". */
const LISTENING = /^(?:(?=h*m)(?=m*h)[hm]{2,}|m{3,}|a+h+a+)$/i;

/** Listening sounds as "Uni" writes them: "//mhm//", punctuation outside. */
const slashed = (text: string): string =>
  text.replace(/\S+/g, (token) => {
    const [, lead, core, trail] = /^([^\p{L}]*)(.*?)([^\p{L}]*)$/u.exec(token)!;
    return !/[_/]/.test(lead) && LISTENING.test(core.replace(/-/g, ""))
      ? `${lead}//${core}//${trail}`
      : token;
  });

/** A voice that already is called one of these keeps it. */
const CODE = /^(I|B\d*)$/;
const QUESTION = /\?["'”“’»«)\]}]*$/;

/**
 * "I" for who asks, "B" (or "B1", "B2") for who is asked, by voice as in
 * `names`; "" for a voice that says nothing, and nothing without names.
 */
export const uniCodes = (items: Cue[], names: string[]): string[] => {
  const voice = voicesBy(names);
  // By voice, in the order they speak: how many questions each asks.
  const questions = new Map<number, number>();
  for (const { speaker, text } of items) {
    const at = voice(speaker);
    if (at === null || at >= names.length) continue;
    const asked = unmarked(text)
      .split(/\s+/)
      .filter((word) => QUESTION.test(word)).length;
    questions.set(at, (questions.get(at) ?? 0) + asked);
  }
  const spoke = [...questions.keys()];
  const codes = new Map<number, string>();
  const taken = () => [...codes.values()];
  for (const at of spoke) {
    const name = names[at].trim();
    if (CODE.test(name)) codes.set(at, name);
  }
  if (!taken().includes("I")) {
    const most = spoke
      .filter((at) => !codes.has(at))
      .sort((a, b) => questions.get(b)! - questions.get(a)!)[0];
    if (most !== undefined) codes.set(most, "I");
  }
  const several = spoke.filter((at) => codes.get(at) !== "I").length > 1;
  let number = 0;
  for (const at of spoke) {
    if (codes.has(at)) continue;
    let code = "B";
    if (several) {
      do code = `B${(number += 1)}`;
      while (taken().includes(code));
    }
    codes.set(at, code);
  }
  return names.map((_, i) => codes.get(voice(i)!) ?? "");
};

// Milliseconds and characters, as in transcript_style.rs.
const PARAGRAPH_PAUSE = 2000;
const TORN_PAUSE = 8000;
const PARAGRAPH_CHARS = 420;
const LONG_SENTENCE = 220;
const LONGEST_SENTENCE = 320;
const BREATH = 250;
const LONG_PAUSE = 2500;
const PAUSE_WORTH_MENTIONING = 3000;

const SENTENCE_END = /[.!?…]["'”“’»«)\]}]*$/;
// Dots that do not end a sentence: "z. B.", "3. März", "Dr. Albers".
const ABBREVIATION =
  /^["'„“(]*(\p{L}|\d+|Dr|Prof|Nr|Hr|Fr|St|ca|bzw|usw|vgl|Mr|Mrs|Ms)\.$/iu;

const closesSentence = (text: string): boolean => {
  const word = unmarked(text).trim().split(/\s+/).pop() ?? "";
  return SENTENCE_END.test(word) && !ABBREVIATION.test(word);
};

/** Either a pause or a note, in milliseconds. */
interface Heard {
  at: number;
  pause: number;
  note: string | null;
}

const gapsBetween = (items: Cue[]): Pause[] =>
  items.slice(1).flatMap((next, index) => {
    const start_ms = items[index].end_ms;
    return next.start_ms - start_ms >= 300
      ? [{ start_ms, end_ms: next.start_ms }]
      : [];
  });

/** What is heard behind each cue, in order. */
const heardAfter = ({ items, pauses, notes }: Cues): Heard[][] => {
  const after: Heard[][] = items.map(() => []);
  // How many cues start before `ms`.
  const started = (ms: number): number => {
    let low = 0;
    let high = items.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (items[middle].start_ms < ms) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  for (const { start_ms, end_ms } of pauses ?? gapsBetween(items)) {
    const pause = end_ms - start_ms;
    const before = started(start_ms + Math.floor(pause / 2));
    // Silence before the first word or after the last is no pause in the talk.
    if (before > 0 && before < items.length) {
      after[before - 1].push({ at: start_ms, pause, note: null });
    }
  }
  for (const { at_ms, text } of notes ?? []) {
    after[Math.max(0, started(at_ms) - 1)]?.push({
      at: at_ms,
      pause: 0,
      note: text,
    });
  }
  for (const heard of after) heard.sort((a, b) => a.at - b.at);
  return after;
};

const silenceIn = (heard: Heard[]): number =>
  heard.reduce((total, { pause }) => total + pause, 0);

/**
 * Where sentences close, and the cues of each passage. The same for all
 * styles, so switching between them moves nothing.
 */
const divide = (items: Cue[], after: Heard[][], voice: Voice) => {
  const closed: boolean[] = [];
  const ranges: [number, number][] = [];
  let from = 0;
  let passage = 0;
  let sentence = 0;
  items.forEach((cue, i) => {
    // Marks do not count: they must not move where a paragraph ends.
    const text = unmarked(cue.text);
    passage += text.length + 1;
    sentence += text.length + 1;
    const silence = silenceIn(after[i]);
    closed[i] =
      closesSentence(text) ||
      sentence >= LONGEST_SENTENCE ||
      (sentence >= LONG_SENTENCE && (silence >= BREATH || text.endsWith(",")));
    if (closed[i]) sentence = 0;
    const next = items[i + 1];
    const full = silence >= PARAGRAPH_PAUSE || passage >= PARAGRAPH_CHARS;
    if (
      !next ||
      voice(next.speaker) !== voice(cue.speaker) ||
      silence >= TORN_PAUSE ||
      (closed[i] && full)
    ) {
      ranges.push([from, i + 1]);
      from = i + 1;
      passage = 0;
      sentence = 0;
    }
  });
  return { closed, ranges };
};

const pauseText = (ms: number): string | null => {
  if (ms >= 3500) return `(${Math.round(ms / 1000)})`;
  if (ms >= 2500) return "(...)";
  if (ms >= 1500) return "(..)";
  return ms >= 500 ? "(.)" : null;
};

const pauseAside = ({ at, pause }: Heard, text: string): Aside => ({
  kind: "pause",
  text,
  marked: text,
  at: at / 1000,
  length: pause / 1000,
});
const noteAside = ({ at, note }: Heard): Aside => ({
  kind: "note",
  text: `(${note})`,
  marked: `(${note})`,
  at: at / 1000,
  length: 0,
});

const wordOf = (cue: Cue, index: number, text: string): Word => ({
  cue: index,
  start: cue.start_ms / 1000,
  end: cue.end_ms / 1000,
  text,
  marked: text,
  mark: cue.mark ?? null,
  after: [],
});

/** A broken-off word ends in "/", before whatever punctuation follows it. */
const brokenOff = (text: string): string => {
  const [, word, tail] = /^(.*?)([,.;:!?…"'”»]*)$/s.exec(text)!;
  return `${word.replace(/[-‐‑–—/]+$/, "")}/${tail}`;
};

const verbatim = (cue: Cue, index: number, heard: Heard[]): Word => {
  const text = cue.mark === "broken" ? brokenOff(cue.text) : cue.text;
  const word = wordOf(cue, index, text);
  for (const item of heard) {
    if (item.note !== null) word.after.push(noteAside(item));
    else {
      const mark = pauseText(item.pause);
      if (mark) word.after.push(pauseAside(item, mark));
    }
  }
  return word;
};

const seconds = (ms: number) => Math.round(ms / 1000);

const isUnclear = (note: string) =>
  /^(unverständlich|inaudible)$/i.test(note.trim());

/** Everything as it was said, with a dash for each second of silence. */
const uni = (items: Cue[], index: number, heard: Heard[]): Word => {
  const cue = items[index];
  const word = wordOf(cue, index, cue.text);
  word.text = slashed(cue.text);
  // An unintelligible passage lasts from this word to the next, and no pause
  // is written in there.
  const unclear = heard.some(({ note }) => note !== null && isUnclear(note));
  const gap = (items[index + 1]?.start_ms ?? cue.end_ms) - cue.end_ms;
  for (const item of heard) {
    if (item.note !== null) {
      const aside = noteAside(item);
      if (isUnclear(item.note)) {
        aside.length = Math.max(1, seconds(gap));
        aside.text = ".".repeat(aside.length);
      }
      word.after.push(aside);
    } else if (!unclear && item.pause >= 500) {
      word.after.push(pauseAside(item, "-".repeat(seconds(item.pause))));
    }
  }
  return word;
};

/** The words that stay of the cues `from` to `to`, by cue. */
const smooth = (
  items: Cue[],
  after: Heard[][],
  from: number,
  to: number,
): Map<number, Word> => {
  const words = new Map<number, Word>();
  let last: Word | undefined;
  // Notes from before the first word that stays.
  let held: Aside[] = [];
  let silence: Aside | undefined;
  let opens = true;
  let capital = false;
  for (let i = from; i < to; i += 1) {
    const cue = items[i];
    if (cue.mark) {
      // What a dropped word leaves behind: its capital or its full stop.
      const text = unmarked(cue.text);
      if (opens) {
        capital ||= /^\p{Lu}/u.test(text);
      } else if (closesSentence(text)) {
        if (last) {
          const end = text.replace(/^[\p{L}\p{N}-]+/u, "");
          last.marked = last.marked.replace(/[,;:]+$/, "") + end;
        }
        opens = true;
      }
    } else {
      if (silence && last) last.after.push(silence);
      silence = undefined;
      const text = capital
        ? cue.text.replace(/\p{L}/u, (letter) => letter.toUpperCase())
        : cue.text;
      last = wordOf(cue, i, text);
      last.after.push(...held);
      held = [];
      capital = false;
      opens = closesSentence(cue.text);
      words.set(i, last);
    }
    for (const item of after[i]) {
      if (item.note !== null) (last?.after ?? held).push(noteAside(item));
      else if (item.pause >= LONG_PAUSE) silence ??= pauseAside(item, "(...)");
    }
  }
  return words;
};

/** `names` are the names given to the voices. */
export const toPassages = (
  cues: Cues,
  style: TranscriptStyle = "verbatim",
  names: string[] = [],
): Passage[] => {
  const { items } = cues;
  const voice = voicesBy(names);
  const after = heardAfter(cues);
  const { closed, ranges } = divide(items, after, voice);
  const passages: Passage[] = [];
  let sentenceCount = 0;
  for (const [from, to] of ranges) {
    const kept =
      style === "smooth" ? smooth(items, after, from, to) : undefined;
    const sentences: Sentence[] = [];
    let words: Word[] = [];
    for (let i = from; i < to; i += 1) {
      const word = kept
        ? kept.get(i)
        : style === "uni"
          ? uni(items, i, after[i])
          : verbatim(items[i], i, after[i]);
      if (word) {
        // The other styles show a name plain and no stress.
        if (style !== "uni") word.text = unmarked(word.marked);
        words.push(word);
      }
      if ((closed[i] || i === to - 1) && words.length > 0) {
        sentences.push({
          index: sentenceCount,
          start: words[0].start,
          end: words[words.length - 1].end,
          words,
        });
        sentenceCount += 1;
        words = [];
      }
    }
    if (sentences.length === 0) continue;
    const speaker = voice(items[from].speaker);
    const silence = silenceIn(after[to - 1]);
    passages.push({
      index: passages.length,
      start: items[from].start_ms / 1000,
      end: items[to - 1].end_ms / 1000,
      speaker,
      newVoice:
        speaker !== null && passages[passages.length - 1]?.speaker !== speaker,
      pauseAfter:
        silence >= PAUSE_WORTH_MENTIONING ? Math.round(silence / 1000) : null,
      sentences,
    });
  }
  return passages;
};

/** The passage as one line of text, with everything between its words. */
export const passageText = ({ sentences }: Passage): string =>
  sentences
    .flatMap(({ words }) => words)
    .flatMap(({ text, after }) => [text, ...after.map((aside) => aside.text)])
    .join(" ");
