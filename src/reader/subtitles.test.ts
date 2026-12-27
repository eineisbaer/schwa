// Run with: bun src/reader/subtitles.test.ts
// The cases of src-tauri/src/transcript_export.rs, so both cut alike.
import assert from "node:assert/strict";
import type { Cue, Cues } from "@/bindings";
import { editSentence } from "./edit/editSentence";
import { toSubtitles } from "./subtitles";

const cue = (
  start_ms: number,
  end_ms: number,
  text: string,
  speaker?: number,
): Cue => ({ start_ms, end_ms, text, speaker });
const words = (items: Cue[]): Cues => ({ kind: "word", items, notes: [] });
const segments = (items: Cue[]): Cues => ({
  kind: "segment",
  items,
  notes: [],
});
/** One word after the other, a tenth of a second each. */
const spoken = (text: string): Cue[] =>
  text
    .split(/\s+/)
    .filter(Boolean)
    .map((word, n) => cue(n * 100, n * 100 + 100, word));
const texts = (cues: Cues, names: string[] = []) =>
  toSubtitles(cues, names, "de").map((sub) => sub.lines.join("\n"));
const lineLengths = (cues: Cues, names: string[] = []) =>
  toSubtitles(cues, names, "de").flatMap((sub) =>
    sub.lines.map((line) => [...line].length),
  );

// Segments wrap at 42 characters, counting umlauts once.
const fits = `${"ä".repeat(20)} ${"ö".repeat(21)}`;
const over = `${"ä".repeat(21)} ${"ö".repeat(21)}`;
assert.deepEqual(texts(segments([cue(0, 1000, fits)])), [fits]);
assert.equal(texts(segments([cue(0, 1000, over)]))[0].split("\n").length, 2);
const long = toSubtitles(
  segments([cue(0, 20_000, "wort ".repeat(60))]),
  [],
  "de",
);
assert.equal(long.length, 1);
assert.equal(long[0].end, 20);
assert.ok(long[0].lines.every((line) => line.length <= 42));
assert.equal(long[0].lines.join(" ").split(/\s+/).length, 60);

// Words break at sentence ends and pauses.
assert.deepEqual(
  texts(
    words([
      cue(0, 100, "Ja."),
      cue(100, 200, "Und"),
      cue(200, 300, "dann"),
      cue(999, 1100, "weiter"),
      cue(1800, 1900, "nun"),
    ]),
  ),
  ["Ja.", "Und dann weiter", "nun"],
);

// Two lines and six seconds at most.
const many = toSubtitles(
  words(
    Array.from({ length: 40 }, (_, i) => cue(i * 10, i * 10 + 10, "Wörter")),
  ),
  [],
  "de",
);
assert.ok(many.length > 1);
assert.ok(
  many.every(
    (sub) => sub.lines.length <= 2 && sub.lines.every((l) => l.length <= 42),
  ),
);
const slow = Array.from({ length: 8 }, (_, i) =>
  cue(i * 1000, i * 1000 + 900, "a"),
);
assert.deepEqual(texts(words(slow)), ["a a a a", "a a a a"]);
assert.equal(toSubtitles(words([cue(0, 9000, "Hmm")]), [])[0].end, 6);

// Dates, titles and initials do not end a sentence.
for (const text of [
  "Am 3. März kam Holz.",
  "Dr. Albers, z. B. gestern.",
  "(vgl. Seite 4.)",
]) {
  assert.deepEqual(texts(words(spoken(text))), [text]);
}
assert.equal(texts(words(spoken("Er kam. Sie ging."))).length, 2);

// A long sentence does not end in a lone word.
assert.deepEqual(
  texts(
    words(
      spoken(
        "Guten Tag, Frau Albers, wie lange liegt das Holz bei Ihnen, bevor Sie es trocken anfassen?",
      ),
    ),
  ),
  [
    "Guten Tag, Frau Albers,\nwie lange liegt das",
    "Holz bei Ihnen, bevor\nSie es trocken anfassen?",
  ],
);

// An overlong word gets its own line.
const huge = "x".repeat(50);
assert.deepEqual(
  texts(words([cue(0, 1, "a"), cue(1, 2, huge), cue(2, 3, "b")]))
    .join("\n")
    .split("\n"),
  ["a", huge, "b"],
);

// Punctuation attaches without a space.
const punctuated = words([
  cue(0, 100, "Hallo"),
  cue(100, 110, ","),
  cue(120, 200, "Welt"),
  cue(200, 210, "!"),
]);
assert.deepEqual(texts(punctuated), ["Hallo, Welt!"]);
assert.deepEqual(toSubtitles(punctuated, [])[0].shown, [
  "Hallo",
  ",",
  " Welt",
  "!",
]);

// Overlaps and reversed times are repaired.
const repaired = toSubtitles(
  segments([
    cue(1000, 3000, "a"),
    cue(2000, 1500, "b"),
    cue(500, 4000, "c"),
    cue(3900, 5000, "d"),
  ]),
  [],
);
assert.equal(repaired.length, 4);
assert.ok(repaired.every((sub) => sub.start <= sub.end));
assert.ok(repaired.slice(1).every((sub, i) => repaired[i].end <= sub.start));

// Without words there are no subtitles.
assert.deepEqual(toSubtitles(words([]), []), []);
assert.deepEqual(toSubtitles(segments([cue(0, 1, "  ")]), []), []);

/** One word every half second, each with its speaker. */
const talk = (turns: [number, string][]): Cues =>
  words(
    turns
      .flatMap(([speaker, text]) =>
        text
          .split(/\s+/)
          .filter(Boolean)
          .map((word) => [speaker, word] as const),
      )
      .map(([speaker, word], n) => cue(n * 500, n * 500 + 400, word, speaker)),
  );

// Subtitles never mix speakers; the name is written at each change.
const three = talk([
  [0, "und dann"],
  [1, "ja genau so"],
  [0, "eben"],
]);
assert.deepEqual(texts(three, ["Anna", "Ben"]), [
  "Anna: und dann",
  "Ben: ja genau so",
  "Anna: eben",
]);
assert.deepEqual(texts(three, ["A", "A"]), ["A: und dann ja genau so eben"]);
assert.deepEqual(texts(three, ["", ""])[1], "Sprecher 2: ja genau so");
assert.deepEqual(texts(three), ["und dann", "ja genau so", "eben"]);
// On screen the name stands above, once per turn, and not in the words.
const shown = toSubtitles(three, ["Anna", "Ben"]);
assert.deepEqual(
  shown.map((sub) => [sub.speaker, sub.newVoice, sub.shown.join("")]),
  [
    [0, true, "und dann"],
    [1, true, "ja genau so"],
    [0, true, "eben"],
  ],
);

// A long name keeps lines short and is written once.
const name = `${"x".repeat(50)} Freiherr von und zu Langenhausen`;
const sentence = "Das ist ein ziemlich langer Satz ".repeat(8);
for (const cues of [
  talk([
    [0, sentence],
    [1, "ja"],
  ]),
  segments([cue(0, 1000, sentence, 0)]),
]) {
  assert.ok(lineLengths(cues, [name, "B"]).every((length) => length <= 42));
  assert.equal(texts(cues, [name, "B"]).join("\n").split("Freiherr").length, 2);
}

// Each word stays clickable: it knows its cue and its time.
const [first] = toSubtitles(words(spoken("Er kam an. Sie ging.")), []);
assert.deepEqual(
  first.sentences[0].words.map((word) => [word.cue, word.start]),
  [
    [0, 0],
    [1, 0.1],
    [2, 0.2],
  ],
);

// Marked words are left out, and so are pauses and notes.
const marked: Cues = {
  ...words(
    spoken("Ähm, nein. Wir wir Sor- gehen, äh. Gut.").map((item, i) => ({
      ...item,
      mark: (
        [
          "filler",
          null,
          "repeat",
          null,
          "broken",
          null,
          "filler",
          null,
        ] as const
      )[i],
    })),
  ),
  pauses: [],
  notes: [{ at_ms: 100, text: "lacht" }],
};
assert.deepEqual(texts(marked), ["Nein.", "Wir gehen.", "Gut."]);
const [, second] = toSubtitles(marked, []);
assert.deepEqual(second.shown, ["Wir", " gehen."]);
assert.deepEqual(
  second.sentences[0].words.map((word) => [word.cue, word.text, word.after]),
  [
    [3, "Wir", []],
    [5, "gehen.", []],
  ],
);
assert.deepEqual(
  toSubtitles(words([{ ...cue(0, 100, "Ähm."), mark: "filler" }]), []),
  [],
);
// Correcting a subtitle keeps what it leaves out.
const [sentenceShown] = second.sentences;
assert.equal(editSentence(marked, sentenceShown, "Wir gehen."), marked);
assert.equal(
  editSentence(marked, sentenceShown, "Wir laufen.")
    .items.map((item) => item.text)
    .join(" "),
  "Ähm, nein. Wir wir Sor- laufen, äh. Gut.",
);
console.log("subtitles.test.ts: ok");
