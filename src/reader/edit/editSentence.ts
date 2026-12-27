// A sentence as it stands in the field while it is corrected, and what the new
// wording does to the cues.
import type { Cue, Cues, Note } from "@/bindings";
import { toPassages, unmarked, type Sentence } from "../transcript";

/** A word of the sentence; for cues that are segments, a part of one. */
interface Piece {
  /** As the field shows it. */
  shown: string;
  /** The cue it is part of, or takes after. */
  cue: number;
  /** Milliseconds. */
  start: number;
  end: number;
  /** Set if it was typed anew: how it is stored. */
  typed?: { text: string; mark: Cue["mark"] };
}

interface Token {
  text: string;
  /** Unset for a note. */
  piece?: Piece;
  /** Which of the notes it is; unset for one typed anew. */
  note?: number;
}

const ENDING = /[.!?…]+["'”“’»)\]]*$/;

const isNote = (token: string) => /^\(.*\)$/.test(token);

const bare = (word: string) =>
  word.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();

const tokensOf = (wording: string): string[] => {
  const tokens: string[] = [];
  let word = -1;
  // "@@" and "##" stay with the first and last word of the name.
  let opening = "";
  const spaced = wording.replace(/([.,;:!?…])\(/g, "$1 (");
  for (const token of spaced.match(/(?<!\S)\([^()]*\)(?=$|[\s.,;:!?…])|\S+/g) ??
    []) {
    if (isNote(token)) {
      const inside = token.slice(1, -1).trim();
      if (inside) tokens.push(`(${inside})`);
    } else if (
      word >= 0 &&
      /^[.,;:!?…]+$/.test(token) &&
      isNote(tokens[tokens.length - 1])
    ) {
      // "(lacht)." ends the sentence, not the note.
      tokens[word] += token;
    } else if (token.endsWith("@@")) {
      opening += `${token} `;
    } else if (word >= 0 && !opening && token.startsWith("##")) {
      tokens[word] += ` ${token}`;
    } else {
      word = tokens.push(opening + token) - 1;
      opening = "";
    }
  }
  if (opening) tokens.push(opening.trim());
  return tokens;
};

/** Cuts a stretch of time into one part per word, by length. */
const share = (start: number, end: number, words: string[]) => {
  const total = words.reduce((sum, word) => sum + word.length, 0);
  let before = 0;
  const at = () => start + Math.round(((end - start) * before) / total);
  return words.map((word): [number, number] => {
    const from = at();
    before += word.length;
    return [from, at()];
  });
};

/**
 * What is in the field: the words with their marks, and the notes in their
 * brackets.
 */
export const editorText = ({ words }: Sentence): string =>
  words
    .flatMap(({ marked, after }) => [
      marked,
      ...after
        .filter(({ kind }) => kind === "note")
        .map((aside) => aside.marked),
    ])
    .join(" ");

/** Where the word of a cue stands in `editorText`, without its punctuation. */
export const wordRange = (
  sentence: Sentence,
  cue: number,
): [number, number] | null => {
  let from = 0;
  for (const word of sentence.words) {
    if (word.cue === cue) {
      const lead = word.marked.match(/^[^\p{L}\p{N}]*/u)![0].length;
      const core = word.marked.slice(lead).replace(/[^\p{L}\p{N}/]+$/u, "");
      return core
        ? [from + lead, from + lead + core.length]
        : [from, from + word.marked.length];
    }
    from += editorText({ ...sentence, words: [word] }).length + 1;
  }
  return null;
};

const shownTokens = (cues: Cues, sentence: Sentence): Token[] => {
  const tokens: Token[] = [];
  const taken = new Set<number>();
  for (const word of sentence.words) {
    const { start_ms, end_ms } = cues.items[word.cue];
    const parts = tokensOf(word.marked);
    share(start_ms, end_ms, parts).forEach(([start, end], i) =>
      tokens.push({
        text: parts[i],
        piece: { shown: parts[i], cue: word.cue, start, end },
      }),
    );
    for (const aside of word.after) {
      if (aside.kind !== "note") continue;
      const note = (cues.notes ?? []).findIndex(
        ({ at_ms, text }, i) =>
          !taken.has(i) &&
          at_ms === Math.round(aside.at * 1000) &&
          `(${text})` === aside.marked,
      );
      taken.add(note);
      tokens.push({ text: aside.marked, note });
    }
  }
  return tokens;
};

/** Which old token each typed one is, if it stayed. */
const match = (old: string[], typed: string[]): (number | undefined)[] => {
  const longest = Array.from({ length: old.length + 1 }, () =>
    new Array<number>(typed.length + 1).fill(0),
  );
  for (let i = old.length - 1; i >= 0; i -= 1) {
    for (let j = typed.length - 1; j >= 0; j -= 1) {
      longest[i][j] =
        old[i] === typed[j]
          ? longest[i + 1][j + 1] + 1
          : Math.max(longest[i + 1][j], longest[i][j + 1]);
    }
  }
  // Filled, since `every` would pass over holes.
  const kept = new Array<number | undefined>(typed.length).fill(undefined);
  for (let i = 0, j = 0; i < old.length && j < typed.length; ) {
    if (old[i] === typed[j]) {
      kept[j] = i;
      i += 1;
      j += 1;
    } else if (longest[i + 1][j] >= longest[i][j + 1]) i += 1;
    else j += 1;
  }
  return kept;
};

/** New words get the time of those they replace, by length. */
const replace = (gone: Piece[], words: string[], cues: Cues): Piece[] => {
  // Hidden words in between stay, so each unbroken run is a stretch of its own.
  const runs: Piece[][] = [];
  for (const piece of gone) {
    const run = runs[runs.length - 1];
    if (run && piece.cue - run[run.length - 1].cue <= 1) run.push(piece);
    else runs.push([piece]);
  }
  const lengths = runs.map((run) => run[run.length - 1].end - run[0].start);
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const taking: string[][] = runs.map(() => []);
  share(0, total, words).forEach(([from, to], i) => {
    let middle = (from + to) / 2;
    let run = 0;
    while (run < runs.length - 1 && middle > lengths[run]) {
      middle -= lengths[run];
      run += 1;
    }
    taking[run].push(words[i]);
  });
  return runs.flatMap((run, r) => {
    const last = run[run.length - 1];
    return share(run[0].start, last.end, taking[r]).map(
      ([start, end], i): Piece => {
        const word = taking[r][i];
        const middle = (start + end) / 2;
        const source =
          [...run].reverse().find((piece) => piece.start <= middle) ?? run[0];
        const same = gone.find(
          (piece) => bare(word) && bare(piece.shown) === bare(word),
        );
        const mark = same ? cues.items[same.cue].mark : null;
        let text = mark === "broken" ? word.replace(/\//g, "") : word;
        // The smoothed text takes a full stop from a hidden word, which keeps
        // it: stored with this one too, it would be there twice.
        const own = cues.items[last.cue].text;
        const borrowed = last.shown.match(ENDING)?.[0];
        if (
          cues.kind === "word" &&
          i === taking[r].length - 1 &&
          borrowed &&
          !ENDING.test(own) &&
          text.endsWith(borrowed)
        ) {
          text =
            text.slice(0, -borrowed.length) + (own.match(/[,;:]+$/)?.[0] ?? "");
        }
        return {
          shown: word,
          cue: source.cue,
          start,
          end,
          typed: { text, mark },
        };
      },
    );
  });
};

/** A word added takes a share of its neighbour's time. */
const insert = (
  neighbour: Piece,
  words: string[],
  behind: boolean,
): Piece[] => {
  const { shown, cue } = neighbour;
  const parts = share(
    neighbour.start,
    neighbour.end,
    behind ? [shown, ...words] : [...words, shown],
  );
  [neighbour.start, neighbour.end] = behind ? parts.shift()! : parts.pop()!;
  return words.map((word, i) => ({
    shown: word,
    cue,
    start: parts[i][0],
    end: parts[i][1],
    typed: { text: word, mark: null },
  }));
};

/** The typed sentence with a time for every word. */
const placeWords = (
  old: Token[],
  typed: string[],
  kept: (number | undefined)[],
  cues: Cues,
): Token[] => {
  // A word that only got or lost a mark keeps its time.
  const result: Token[] = typed.map((text, i) => {
    if (kept[i] === undefined) return { text };
    const token = old[kept[i]!];
    return !token.piece || token.text === text
      ? token
      : { text, piece: replace([token.piece], [text], cues)[0] };
  });
  const stayed = new Set(kept);
  const piecesOf = (tokens: Token[]) =>
    tokens.flatMap(({ piece }) => (piece ? [piece] : []));
  const fill = (slots: number[], pieces: Piece[]) =>
    slots.forEach((slot, i) => (result[slot].piece = pieces[i]));
  const newWords = (from: number, to: number) =>
    typed
      .map((_, i) => i)
      .slice(from, to)
      .filter((i) => kept[i] === undefined && !isNote(typed[i]));
  const texts = (slots: number[]) => slots.map((i) => typed[i]);

  if (!old.some((token, i) => token.piece && stayed.has(i))) {
    const slots = newWords(0, typed.length);
    fill(slots, replace(piecesOf(old), texts(slots), cues));
    return result;
  }

  // What lies between two tokens that stayed was replaced or added.
  let from = 0;
  let before = -1;
  for (let to = 0; to <= typed.length; to += 1) {
    if (to < typed.length && kept[to] === undefined) continue;
    const after = kept[to] ?? old.length;
    const gone = piecesOf(old.slice(before + 1, after));
    const slots = newWords(from, to);
    if (slots.length > 0 && gone.length > 0) {
      fill(slots, replace(gone, texts(slots), cues));
    } else if (slots.length > 0) {
      const stays = (token: Token, i: number) => !!token.piece && stayed.has(i);
      // Also one that was just added: it may hold the end of a word's time.
      const previous = result
        .slice(0, slots[0])
        .reverse()
        .find(({ piece }) => piece)?.piece;
      const next = old.find((token, i) => i >= after && stays(token, i))?.piece;
      // A note in between says which side the words belong to.
      const followsWord = !!old[before]?.piece && !isNote(typed[from]);
      const leadsWord = !!old[after]?.piece && !isNote(typed[to - 1]);
      const behind = !!previous && (followsWord || !leadsWord || !next);
      fill(slots, insert(behind ? previous : next!, texts(slots), behind));
    }
    from = to + 1;
    before = after;
  }
  return result;
};

/** The word cues that one cue became. */
const wordsOf = (cue: Cue, parts: Piece[]): Cue[] => {
  const { mark: _, ...plain } = cue;
  const items: Cue[] = [];
  let untouched: Piece[] = [];
  const settle = () => {
    if (untouched.length === 0) return;
    const start_ms = untouched[0].start;
    const end_ms = untouched[untouched.length - 1].end;
    const text =
      untouched.length === tokensOf(cue.text).length
        ? cue.text
        : untouched.map(({ shown }) => shown).join(" ");
    const same =
      text === cue.text && start_ms === cue.start_ms && end_ms === cue.end_ms;
    items.push(same ? cue : { ...cue, text, start_ms, end_ms });
    untouched = [];
  };
  for (const part of parts) {
    if (!part.typed) {
      untouched.push(part);
      continue;
    }
    settle();
    const { text, mark } = part.typed;
    items.push({
      ...plain,
      text,
      start_ms: part.start,
      end_ms: part.end,
      ...(mark && { mark }),
    });
  }
  settle();
  return items;
};

/** A segment keeps its times; only its words change. */
const segmentOf = (cue: Cue, parts: Piece[]): Cue[] => {
  if (parts.length === 0) return [];
  const same =
    parts.every((part) => !part.typed) &&
    parts.length === tokensOf(cue.text).length;
  const text = parts.map((part) => part.typed?.text ?? part.shown).join(" ");
  return [same ? cue : { ...cue, text }];
};

/**
 * The cues after `sentence` was reworded; the same ones if nothing changed.
 * `names` are the names of the voices, as the sentence was made with them.
 */
export const editSentence = (
  cues: Cues,
  sentence: Sentence,
  wording: string,
  names: string[] = [],
): Cues => {
  const old = shownTokens(cues, sentence);
  const typed = tokensOf(wording);
  const kept = match(
    old.map(({ text }) => unmarked(text)),
    typed.map(unmarked),
  );
  if (
    typed.length === old.length &&
    typed.every((text, i) => text === old[i].text)
  ) {
    return cues;
  }

  const result = placeWords(old, typed, kept, cues);
  const pieces = result.flatMap(({ piece }) => (piece ? [piece] : []));

  // The same sentence with its hidden words, and whether a paragraph begins.
  const first = sentence.words[0].cue;
  const passage = toPassages(cues, "verbatim", names).find((passage) =>
    passage.sentences.some(({ words }) => words.some((w) => w.cue === first)),
  )!;
  const whole = passage.sentences.find(({ words }) =>
    words.some((word) => word.cue === first),
  )!;
  const opens = whole === passage.sentences[0];

  const parts = new Map<number, Piece[]>();
  for (const { piece } of old) if (piece) parts.set(piece.cue, []);
  // Nothing left to read: what was hidden in it goes too. Not if this was only
  // a part of it, as a subtitle can be.
  const shown = new Set(sentence.words.map(({ cue }) => cue));
  if (
    pieces.length === 0 &&
    whole.words.every(({ cue, mark }) => mark || shown.has(cue))
  ) {
    for (const { cue } of whole.words) parts.set(cue, []);
  }
  for (const piece of pieces) parts.get(piece.cue)!.push(piece);
  const rebuild = cues.kind === "segment" ? segmentOf : wordsOf;
  const items = cues.items.flatMap((cue, i) => {
    const mine = parts.get(i);
    return mine ? rebuild(cue, mine) : [cue];
  });

  const stayed = new Set(result.map(({ note }) => note));
  const dropped = new Set(
    old.flatMap(({ note }) =>
      note !== undefined && !stayed.has(note) ? [note] : [],
    ),
  );
  const notes: Note[] = (cues.notes ?? []).filter((_, i) => !dropped.has(i));
  result.forEach(({ text, piece, note }, i) => {
    if (piece || note !== undefined) return;
    const previous = result
      .slice(0, i)
      .reverse()
      .find((t) => t.piece)?.piece;
    const next = result.slice(i + 1).find((t) => t.piece)?.piece;
    // Behind the word before it; with none, right where the sentence begins.
    const at_ms = previous
      ? Math.max(previous.start + 1, previous.end)
      : next
        ? next.start + (opens ? 1 : 0)
        : cues.items[first].start_ms;
    notes.push({ at_ms, text: text.slice(1, -1) });
  });
  notes.sort((a, b) => a.at_ms - b.at_ms);

  return { ...cues, items, notes };
};
