// Which suggestions are still open in the text as it is now, and what accepting
// one writes. Suggestions are tied to time (src-tauri/src/review.rs), so editing
// the text neither loses nor shifts them.
import type { Cues, Suggestion, SuggestionKind } from "@/bindings";

interface Span {
  cue: number;
  from: number;
  to: number;
}

/** A suggestion as it stands in the text now. */
export interface Place {
  suggestion: Suggestion;
  /** The words it is about; for a note the word it goes behind. */
  cues: number[];
  /** For a name: where its first and last word stand. */
  name?: [Span, Span];
}

/** One question: a name with all its places, or a single other place. */
export interface Step {
  kind: SuggestionKind;
  text: string;
  places: Place[];
}

/** A word of the text, without punctuation and marks. */
interface Token extends Span {
  word: string;
  /** Without its possessive. */
  stem: string;
  /** Milliseconds, its share of the cue's time. */
  start: number;
  marked: boolean;
}

const tokensOf = ({ items }: Cues): Token[] => {
  let marked = false;
  return items.flatMap((cue, index) => {
    const found = [...cue.text.matchAll(/\S+/g)];
    const total = found.reduce((sum, [token]) => sum + token.length, 0);
    let before = 0;
    return found.flatMap(({ 0: token, index: offset }) => {
      const start =
        cue.start_ms +
        Math.floor(((cue.end_ms - cue.start_ms) * before) / total);
      before += token.length;
      marked ||= token.includes("@@");
      const inside = marked;
      if (token.includes("##")) marked = false;
      const core = /[\p{L}\p{N}_](?:.*[\p{L}\p{N}_])?/u.exec(token);
      if (!core) return [];
      const word = core[0].replace(/_/g, "");
      const stem = word.replace(/['’]s$/, "");
      return [
        {
          cue: index,
          from: offset + core.index,
          to: offset + core.index + core[0].length,
          word,
          stem,
          start,
          marked: inside,
        },
      ];
    });
  });
};

/** How far a time may be off, as in a segment whose words were edited. */
const NEAR_MS = 2000;
/** A note this close to a place is taken to be about it. */
const NOTE_NEAR_MS = 500;

const overlaps = (a: Suggestion, b: Suggestion): boolean => {
  const shared =
    Math.min(a.end_ms, b.end_ms) - Math.max(a.start_ms, b.start_ms);
  const shorter = Math.min(a.end_ms - a.start_ms, b.end_ms - b.start_ms);
  return shared * 2 > shorter || a.start_ms === b.start_ms;
};

/** Whether two suggestions are about the same place, also after writing again. */
export const samePlace = (a: Suggestion, b: Suggestion): boolean =>
  a.kind === b.kind && overlaps(a, b);

/** The last word that starts before `ms`, or the first. */
const wordBefore = ({ items }: Cues, ms: number): number => {
  let at = 0;
  while (at + 1 < items.length && items[at + 1].start_ms < ms) at += 1;
  return at;
};

const noted = (cues: Cues, { start_ms, end_ms }: Suggestion): boolean => {
  const first = cues.items[0].start_ms;
  // A note goes behind a word: before the first one, it lands behind that.
  const until = Math.max(
    end_ms + NOTE_NEAR_MS,
    start_ms < first ? first + 1 : 0,
  );
  return (cues.notes ?? []).some(
    ({ at_ms }) => at_ms >= start_ms - NOTE_NEAR_MS && at_ms <= until,
  );
};

/**
 * The words of `name` nearest to the time of `suggestion` that no other
 * suggestion has taken.
 */
const findWords = (
  tokens: Token[],
  name: string[],
  { start_ms }: Suggestion,
  taken: Set<Token>,
  key: "word" | "stem",
): Token[] | null => {
  let best: Token[] | null = null;
  let off = NEAR_MS;
  tokens.forEach((token, i) => {
    const distance = Math.abs(token.start - start_ms);
    if (distance >= off || taken.has(token)) return;
    const run = tokens.slice(i, i + name.length);
    if (run.length < name.length) return;
    if (!run.every((each, n) => each[key] === name[n])) return;
    best = run;
    off = distance;
  });
  return best;
};

const placeOf = (
  cues: Cues,
  tokens: Token[],
  suggestion: Suggestion,
  taken: Set<Token>,
): Place | null => {
  const { kind, text, start_ms } = suggestion;
  if (kind === "name" || kind === "drawn") {
    const run = findWords(
      tokens,
      text.split(" "),
      suggestion,
      taken,
      kind === "name" ? "stem" : "word",
    );
    if (!run) return null;
    run.forEach((token) => taken.add(token));
    const first = run[0];
    const last = run[run.length - 1];
    if (kind === "drawn") {
      const next = cues.items[first.cue + 1]?.start_ms ?? Infinity;
      const done = (cues.notes ?? []).some(
        ({ at_ms }) => at_ms > cues.items[first.cue].start_ms && at_ms <= next,
      );
      return done ? null : { suggestion, cues: [first.cue] };
    }
    if (run.some((token) => token.marked)) return null;
    return {
      suggestion,
      cues: [...new Set(run.map((token) => token.cue))],
      // A possessive stays outside of the mark.
      name: [
        first,
        { ...last, to: last.to - (last.word.length - last.stem.length) },
      ],
    };
  }
  if (noted(cues, suggestion)) return null;
  if (
    kind === "unclear" &&
    cues.items.some(({ start_ms: from, end_ms: to }) => {
      const middle = (from + to) / 2;
      return middle > start_ms && middle < suggestion.end_ms;
    })
  ) {
    return null;
  }
  return { suggestion, cues: [wordBefore(cues, start_ms)] };
};

/** What is asked, in this order: names first, each once, then by time. */
export const openSteps = (
  cues: Cues,
  found: Suggestion[],
  rejected: Suggestion[],
): Step[] => {
  if (cues.items.length === 0) return [];
  const tokens = tokensOf(cues);
  const taken = new Set<Token>();
  const places = [...found]
    .sort((a, b) => a.start_ms - b.start_ms)
    .flatMap((suggestion) => {
      if (rejected.some((other) => samePlace(other, suggestion))) return [];
      return placeOf(cues, tokens, suggestion, taken) ?? [];
    });

  const names = new Map<string, Place[]>();
  const rest: Step[] = [];
  for (const place of places) {
    const { kind, text } = place.suggestion;
    if (kind !== "name") {
      rest.push({ kind, text, places: [place] });
      continue;
    }
    names.set(text, [...(names.get(text) ?? []), place]);
  }
  // A genitive is the same name.
  for (const [name, its] of names) {
    const base = name.endsWith("s") ? names.get(name.slice(0, -1)) : undefined;
    if (!base) continue;
    base.push(...its);
    base.sort((a, b) => a.suggestion.start_ms - b.suggestion.start_ms);
    names.delete(name);
  }
  const named = [...names].map(([text, places]): Step => {
    return { kind: "name", text, places };
  });
  named.sort(
    (a, b) => a.places[0].suggestion.start_ms - b.places[0].suggestion.start_ms,
  );
  return [...named, ...rest];
};

/** Where to go on: at the place `at`, or the next one behind it. */
export const startAt = (steps: Step[], at: Suggestion | null): number => {
  if (!at) return 0;
  const own = steps.findIndex((step) =>
    step.places.some(({ suggestion }) => samePlace(suggestion, at)),
  );
  if (own >= 0) return own;
  const rank = ({ kind, start_ms }: Suggestion) =>
    (kind === "name" ? 0 : 1e10) + start_ms;
  const next = steps.findIndex(
    ({ places }) => rank(places[0].suggestion) >= rank(at),
  );
  return Math.max(0, next);
};

/** The cues with these places marked as names, or noted as `note`. */
export const accept = (cues: Cues, places: Place[], note: string): Cues => {
  const marks = places.flatMap(({ name }) =>
    name
      ? [
          { cue: name[0].cue, at: name[0].from, mark: "@@ " },
          { cue: name[1].cue, at: name[1].to, mark: " ##" },
        ]
      : [],
  );
  // From the back, so that the places before stay where they are.
  marks.sort((a, b) => b.at - a.at);
  const items = marks.length
    ? cues.items.map((cue, i) => {
        const text = marks
          .filter((mark) => mark.cue === i)
          .reduce(
            (text, { at, mark }) => text.slice(0, at) + mark + text.slice(at),
            cue.text,
          );
        return text === cue.text ? cue : { ...cue, text };
      })
    : cues.items;
  const added = places
    .filter(({ name }) => !name)
    .map(({ suggestion: { kind, start_ms }, cues: [behind] }) => {
      const word = cues.items[behind];
      // Behind that word, so after its start.
      const at = kind === "drawn" ? word.end_ms : start_ms;
      return { at_ms: Math.max(at, word.start_ms + 1), text: note };
    });
  if (added.length === 0) return { ...cues, items };
  const notes = [...(cues.notes ?? []), ...added].sort(
    (a, b) => a.at_ms - b.at_ms,
  );
  return { ...cues, items, notes };
};
