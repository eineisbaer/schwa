// Run with: bun src/reader/edit/editWord.test.ts
import assert from "node:assert/strict";
import type { Cue, CueMark, Cues, TranscriptStyle } from "@/bindings";
import { toPassages } from "../transcript";
import { editWord, splitWord } from "./editWord";

/** A word a second, each 800 ms long; "~" marks a filler. */
const cuesOf = (words: string[], more: Partial<Cues> = {}): Cues => ({
  kind: "word",
  items: words.map((raw, i): Cue => {
    const mark: CueMark | null = raw.startsWith("~") ? "filler" : null;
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

const edit = (
  cues: Cues,
  cue: number,
  typed: string,
  style: TranscriptStyle = "verbatim",
) => {
  const sentence = toPassages(cues, style)
    .flatMap(({ sentences }) => sentences)
    .find(({ words }) => words.some((word) => word.cue === cue))!;
  return editWord(cues, sentence, cue, typed, []);
};

const said = ({ items }: Cues) => items.map((cue) => cue.text).join(" ");
const times = ({ items }: Cues) =>
  items.map((cue) => [cue.start_ms, cue.end_ms]);

assert.deepEqual(splitWord("Haus."), ["", "Haus", "."]);
assert.deepEqual(splitWord("„Haus“,"), ["„", "Haus", "“,"]);
assert.deepEqual(splitWord("@@ Anna ##."), ["@@ ", "Anna", " ##."]);
assert.deepEqual(splitWord("_Haus_boot!"), ["", "_Haus_boot", "!"]);
assert.deepEqual(splitWord("Sor/"), ["", "Sor/", ""], "a broken word");
assert.deepEqual(splitWord("//mhm//."), ["//", "mhm", "//."]);
assert.deepEqual(splitWord("…"), ["", "…", ""], "nothing but punctuation");

const tree = cuesOf("Der Baum ist alt. Er fällt.".split(" "));

assert.equal(edit(tree, 1, "Baum"), tree, "nothing changed");
assert.equal(edit(tree, 3, " alt "), tree, "only spaces");

const one = edit(tree, 3, "jung");
assert.equal(said(one), "Der Baum ist jung. Er fällt.", "the full stop stays");
assert.deepEqual(times(one), times(tree), "one word for one keeps its time");
assert.equal(one.items[3].speaker, 0);
assert.equal(one.items[2], tree.items[2], "other words are left alone");

assert.equal(
  said(edit(tree, 3, "jung?")),
  "Der Baum ist jung? Er fällt.",
  "typed punctuation replaces the old one",
);

// A word that also stands next to it: only this one is touched.
const twice = cuesOf("die die Frau".split(" "));
const other = edit(twice, 1, "der die");
assert.equal(said(other), "die der die Frau");
assert.deepEqual(
  times(other),
  [
    [0, 800],
    [1000, 1400],
    [1400, 1800],
    [2000, 2800],
  ],
  "several words share the time of the one",
);

const gone = edit(tree, 1, "");
assert.equal(said(gone), "Der ist alt. Er fällt.");
assert.deepEqual(times(gone)[1], [2000, 2800]);

assert.equal(
  said(edit(tree, 3, "  ")),
  "Der Baum ist. Er fällt.",
  "the end of the sentence goes to the word before",
);
assert.equal(
  said(edit(cuesOf(["Ja,", "gut."]), 1, "")),
  "Ja.",
  "and takes the place of a comma",
);
assert.equal(
  said(edit(cuesOf(["Ja!", "Gut."]), 1, "")),
  "Ja!",
  "a sentence of its own takes its full stop with it",
);
assert.equal(said(edit(cuesOf(["Ja."]), 0, "")), "", "the only word");

const named = cuesOf(["Bei", "@@ Anna", "Schmidt ##", "heute."]);
assert.equal(
  said(edit(named, 1, "Berta")),
  "Bei @@ Berta Schmidt ## heute.",
  "a name stays marked",
);
assert.equal(said(edit(named, 2, "Schmitt")), "Bei @@ Anna Schmitt ## heute.");
assert.equal(
  said(edit(named, 1, "")),
  "Bei @@ Schmidt ## heute.",
  "the opening of a name goes to the next word",
);
assert.equal(said(edit(named, 2, "")), "Bei @@ Anna ## heute.");
assert.equal(
  said(edit(cuesOf(["Bei", "@@ Anna ##", "heute."]), 1, "")),
  "Bei heute.",
);

const stressed = cuesOf(["Das", "_Haus_boot."]);
assert.equal(
  said(edit(stressed, 1, "_Haus_boote")),
  "Das _Haus_boote.",
  "the stress stays",
);

// A pause and a note behind the word stay where they are.
const noted = cuesOf(["Er", "lacht", "laut."], {
  notes: [{ at_ms: 1800, text: "räuspert sich" }],
  pauses: [{ start_ms: 1800, end_ms: 2000 }],
});
const reworded = edit(noted, 1, "weint");
assert.deepEqual(reworded.notes, noted.notes);
assert.equal(said(reworded), "Er weint laut.");
assert.deepEqual(edit(noted, 1, "").notes, noted.notes);

// Smoothed, the filler is not shown and stays as it is.
const smoothed = cuesOf(["Wir", "~äh", "gehen."]);
assert.equal(
  said(edit(smoothed, 2, "laufen", "smooth")),
  "Wir äh laufen.",
  "what is hidden stays",
);
assert.equal(said(edit(smoothed, 0, "Sie", "smooth")), "Sie äh gehen.");

console.log("editWord.test.ts: ok");
