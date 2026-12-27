// Run with: bun src/reader/edit/editSentence.test.ts
import assert from "node:assert/strict";
import type { Cue, CueMark, Cues, TranscriptStyle } from "@/bindings";
import { toSubtitles } from "../subtitles";
import { toPassages } from "../transcript";
import { editorText, editSentence, wordRange } from "./editSentence";

/** A word a second, each 800 ms long; "~" marks a filler, "-" a broken one. */
const cuesOf = (text: string, more: Partial<Cues> = {}): Cues => ({
  kind: "word",
  items: text.split(" ").map((raw, i): Cue => {
    const mark: CueMark | null = raw.startsWith("~")
      ? "filler"
      : raw.endsWith("-")
        ? "broken"
        : null;
    return {
      start_ms: i * 1000,
      end_ms: i * 1000 + 800,
      text: raw.replace(/^~/, ""),
      speaker: 0,
      ...(mark && { mark }),
    };
  }),
  notes: [],
  pauses: [],
  ...more,
});

const sentence = (cues: Cues, index = 0, style: TranscriptStyle = "verbatim") =>
  toPassages(cues, style).flatMap(({ sentences }) => sentences)[index];

const edit = (
  cues: Cues,
  text: string,
  index = 0,
  style: TranscriptStyle = "verbatim",
) => editSentence(cues, sentence(cues, index, style), text);

const said = ({ items }: Cues) => items.map((cue) => cue.text).join(" ");
const times = ({ items }: Cues) =>
  items.map((cue) => [cue.start_ms, cue.end_ms]);

const inOrder = ({ items }: Cues, label: string) =>
  items.forEach((cue, i) => {
    assert.ok(cue.end_ms >= cue.start_ms, `${label}: ${cue.text} backwards`);
    assert.ok(
      i === 0 || cue.start_ms >= items[i - 1].end_ms,
      `${label}: ${cue.text} overlaps`,
    );
  });

const tree = cuesOf("Der Baum ist alt. Er fällt.");

assert.equal(
  editorText(sentence(tree)),
  "Der Baum ist alt.",
  "the field shows the sentence",
);
assert.equal(edit(tree, "Der Baum ist alt."), tree, "nothing changed");
assert.equal(edit(tree, "  Der  Baum ist alt. "), tree, "only spaces");

const one = edit(tree, "Der Ahorn ist alt.");
assert.equal(said(one), "Der Ahorn ist alt. Er fällt.");
assert.deepEqual(times(one), times(tree), "one word for one keeps its time");
assert.equal(one.items[1].speaker, 0);
assert.equal(one.items[0], tree.items[0], "other words are left alone");

const two = edit(
  tree,
  "Der alte Ahorn ist alt.".replace("alte Ahorn", "ab cd"),
);
assert.equal(said(two), "Der ab cd ist alt. Er fällt.");
assert.deepEqual(
  times(two).slice(1, 3),
  [
    [1000, 1400],
    [1400, 1800],
  ],
  "new words share the time of the old one by length",
);

const merged = edit(tree, "Derbaum ist alt.");
assert.deepEqual(times(merged)[0], [0, 1800], "one word for two spans both");

const between = edit(tree, "Der Baum ist sehr alt.");
assert.equal(said(between), "Der Baum ist sehr alt. Er fällt.");
assert.deepEqual(
  times(between).slice(2, 5),
  [
    [2000, 2343],
    [2343, 2800],
    [3000, 3800],
  ],
  "a word added takes a share of its neighbour's time",
);
assert.equal(between.items[3].speaker, 0);

const first = edit(tree, "Nun der Baum ist alt.");
assert.deepEqual(times(first).slice(0, 2), [
  [0, 400],
  [400, 800],
]);

const fewer = edit(tree, "Der Baum alt.");
assert.equal(said(fewer), "Der Baum alt. Er fällt.");
assert.deepEqual(times(fewer)[2], [3000, 3800]);

assert.equal(said(edit(tree, "")), "Er fällt.", "the sentence is removed");
assert.equal(said(edit(tree, "Er fiel.", 1)), "Der Baum ist alt. Er fiel.");

// The smoothed style hides what is marked, which then stays where it is.
const um = cuesOf("~Ähm, das ist ~äh gut. Ja.");
assert.equal(editorText(sentence(um, 0, "smooth")), "Das ist gut.");
assert.equal(edit(um, "Das ist gut.", 0, "smooth"), um, "nothing changed");
const better = edit(um, "Das ist prima.", 0, "smooth");
assert.equal(said(better), "Ähm, das ist äh prima. Ja.");
assert.deepEqual(times(better), times(um));
assert.equal(better.items[3].mark, "filler");
const replaced = edit(um, "Das war wirklich gut.", 0, "smooth");
assert.equal(said(replaced), "Ähm, das war wirklich äh gut. Ja.");
inOrder(replaced, "around a hidden word");
assert.equal(
  said(edit(um, "", 0, "smooth")),
  "Ja.",
  "hidden words go with the sentence",
);

// A subtitle is only part of a sentence: clearing it leaves the rest.
const whole = sentence(um);
const part = { ...whole, words: whole.words.slice(0, 2) };
assert.equal(said(editSentence(um, part, "")), "ist äh gut. Ja.");

// A full stop the smoothed text took from a hidden word is not stored twice.
const trailing = cuesOf("Ein Haus, ~äh. Ja.");
assert.equal(editorText(sentence(trailing, 0, "smooth")), "Ein Haus.");
const hof = edit(trailing, "Ein Hof.", 0, "smooth");
assert.equal(said(hof), "Ein Hof, äh. Ja.");

// Marks stay with words whose letters stay.
const broken = cuesOf("Das Br- Brett.");
assert.equal(editorText(sentence(broken)), "Das Br/ Brett.");
const comma = edit(broken, "Das Br/, Brett.");
assert.equal(comma.items[1].text, "Br,");
assert.equal(comma.items[1].mark, "broken");
const filled = cuesOf("~Ähm ja.");
assert.equal(edit(filled, "Ähm, ja.").items[0].mark, "filler");
assert.equal(edit(filled, "Ach ja.").items[0].mark, undefined);

// Notes are shown in brackets; pauses are measured and not shown.
const laugh = cuesOf("Das war gut. Ja.", {
  notes: [{ at_ms: 1900, text: "lacht" }],
  pauses: [{ start_ms: 800, end_ms: 1800 }],
});
assert.equal(editorText(sentence(laugh)), "Das war (lacht) gut.");
assert.equal(edit(laugh, "Das war (lacht) gut."), laugh);
assert.deepEqual(
  edit(laugh, "Das war (lacht) fein.").notes,
  laugh.notes,
  "a note that stays keeps its place",
);
assert.deepEqual(edit(laugh, "Das war gut.").notes, [], "removed");
assert.deepEqual(
  edit(laugh, "Das war (seufzt) gut.").notes,
  [{ at_ms: 1800, text: "seufzt" }],
  "changed",
);
const added = edit(tree, "Der Baum (lacht) ist alt. (unverständlich)");
assert.equal(said(added), said(tree), "a note is no word");
assert.deepEqual(added.notes, [
  { at_ms: 1800, text: "lacht" },
  { at_ms: 3800, text: "unverständlich" },
]);
assert.equal(
  editorText(sentence(added)),
  "Der Baum (lacht) ist alt. (unverständlich)",
  "and it comes back where it was typed",
);
assert.deepEqual(
  edit(tree, "(lacht) Der Baum ist alt.").notes,
  [{ at_ms: 1, text: "lacht" }],
  "at the very start",
);
const dotted = edit(tree, "Der Baum ist alt (lacht).");
assert.equal(said(dotted), said(tree), "the full stop stays on its word");

const afterNote = edit(laugh, "Das war (lacht) ganz gut.");
assert.equal(
  editorText(sentence(afterNote)),
  "Das war (lacht) ganz gut.",
  "a word typed behind a note stays behind it",
);
inOrder(afterNote, "behind a note");

// Cues that are whole segments keep their times and share out the words.
const segments: Cues = {
  kind: "segment",
  items: [
    { start_ms: 0, end_ms: 4000, text: "Der Baum ist", speaker: 1 },
    { start_ms: 4000, end_ms: 8000, text: "sehr alt.", speaker: 1 },
  ],
  notes: [],
};
assert.equal(editorText(sentence(segments)), "Der Baum ist sehr alt.");
assert.equal(edit(segments, "Der Baum ist sehr alt."), segments);
const word = edit(segments, "Der Ahorn ist wirklich sehr alt.");
assert.deepEqual(
  word.items.map((cue) => cue.text),
  ["Der Ahorn ist wirklich", "sehr alt."],
);
assert.deepEqual(times(word), times(segments));
assert.equal(word.items[1], segments.items[1]);
const gone = edit(segments, "sehr alt.");
assert.deepEqual(gone.items, [segments.items[1]]);
assert.deepEqual(edit(segments, "").items, []);
const spanning = edit(segments, "Der Baum war uralt.");
assert.equal(said(spanning), "Der Baum war uralt.");
assert.equal(spanning.items.length, 2);

// Whatever is typed, times never overlap and never run backwards.
let seed = 7;
const random = (below: number) => {
  seed = (seed * 48271) % 2147483647;
  return seed % below;
};
const VOCABULARY = ["Holz", "und", "a", "sehr,", "alt.", "(lacht)", "Werkbank"];
let cues = cuesOf("Eins zwei ~äh drei vier. Fünf sechs sieben.");
for (let round = 0; round < 400; round += 1) {
  const style = random(2) ? "smooth" : "verbatim";
  const all = toPassages(cues, style).flatMap(({ sentences }) => sentences);
  if (all.length === 0) cues = cuesOf("Neu anfangen.");
  const index = random(Math.max(1, all.length));
  const words = editorText(sentence(cues, index, style)).split(" ");
  for (let change = random(3) + 1; change > 0; change -= 1) {
    const at = random(words.length + 1);
    const added = Array.from(
      { length: random(3) },
      () => VOCABULARY[random(VOCABULARY.length)],
    );
    words.splice(at, random(3), ...added);
  }
  cues = edit(cues, words.join(" "), index, style);
  inOrder(cues, `round ${round}`);
}

// The marks of a name and of stress stay, in whatever style it is edited.
const named = cuesOf("Frag mal Anna Berg. Sie weiß es.");
const marked = edit(named, "Frag _mal_ @@ Anna Berg ##.");
assert.equal(said(marked), "Frag _mal_ @@ Anna Berg ##. Sie weiß es.");
assert.deepEqual(times(marked), times(named), "marking moves nothing");
assert.equal(marked.items.length, named.items.length);
for (const style of ["verbatim", "smooth", "uni"] as const) {
  const field = editorText(sentence(marked, 0, style));
  assert.equal(field, "Frag _mal_ @@ Anna Berg ##.", style);
  assert.equal(edit(marked, field, 0, style), marked, style);
  const other = edit(marked, field.replace("Frag", "Frage"), 0, style);
  assert.equal(said(other), "Frage _mal_ @@ Anna Berg ##. Sie weiß es.");
  const [from, to] = wordRange(sentence(marked, 0, style), 2)!;
  assert.equal(field.slice(from, to), "Anna", style);
}
assert.equal(
  said(edit(marked, "Frag mal Anna Berg.", 0, "smooth")),
  "Frag mal Anna Berg. Sie weiß es.",
  "marks can be taken out again",
);

// In "Uni" the field has the words as stored, not as the style writes them.
const heard = cuesOf("Mhm. Das war.", {
  notes: [{ at_ms: 1900, text: "unverständlich" }],
});
assert.equal(editorText(sentence(heard, 0, "uni")), "Mhm.");
assert.equal(
  editorText(sentence(heard, 1, "uni")),
  "Das (unverständlich) war.",
);
assert.equal(edit(heard, "Das (unverständlich) war.", 1, "uni"), heard);
assert.equal(edit(heard, "Das war.", 1, "uni").notes?.length, 0);

// A subtitle is corrected with its marks, too.
const [subtitle] = toSubtitles(marked, []);
assert.equal(editorText(subtitle.sentences[0]), "Frag _mal_ @@ Anna Berg ##.");
assert.deepEqual(subtitle.lines, ["Frag mal Anna Berg."]);

console.log("editSentence: ok");
