// Run with: bun src/reader/model/compare.test.ts
import assert from "node:assert/strict";
import type { Cue } from "@/bindings";
import { compareCues } from "./compare";

/** One cue a word, half a second each. */
const cues = (text: string, from = 0): Cue[] =>
  text.split(" ").map((word, i) => ({
    start_ms: from + i * 500,
    end_ms: from + i * 500 + 400,
    text: word,
  }));

const compare = (before: string, after: string) => {
  const { places, cues: marked } = compareCues(cues(before), cues(after));
  return [places, [...marked]];
};

assert.deepEqual(compare("der Baum fällt", "der Baum fällt"), [0, []]);
assert.deepEqual(
  compare("Ja, der Baum – fällt.", "ja der baum fällt"),
  [0, []],
  "case, punctuation and lone dashes",
);
assert.deepEqual(compare("der Baum fällt", "der Raum fällt"), [1, [1]]);
assert.deepEqual(
  compare("der alte Baum fällt um", "der kalte Raum fällt um"),
  [1, [1, 2]],
  "neighbouring changes are one place",
);
assert.deepEqual(
  compare("eins zwei drei vier fünf", "eins zwo drei vier fümf"),
  [2, [1, 4]],
);
assert.deepEqual(compare("der Baum", "der große Baum"), [1, [1]], "added");
assert.deepEqual(
  compare("der große Baum", "der Baum"),
  [1, [0]],
  "removed: the word before shows where",
);
assert.deepEqual(
  compare("also der Baum", "der Baum"),
  [1, [0]],
  "removed at the start: the word after",
);
assert.deepEqual(compare("der Baum", ""), [1, []]);
assert.deepEqual(compare("", "der Baum"), [1, [0, 1]]);

// Another model hears the same words at slightly other times.
assert.equal(
  compareCues(cues("der Baum fällt um"), cues("der Baum fällt um", 2500))
    .places,
  0,
  "drift",
);

// Cues that are whole sentences.
const sentence: Cue[] = [
  { start_ms: 0, end_ms: 4000, text: "Der Baum, ein Kirschbaum, fällt." },
  { start_ms: 4000, end_ms: 6000, text: "Der Hund bellt." },
];
const words = cues("der Baum ein Kirschbaum fällt der Hund bellt");
assert.equal(compareCues(sentence, words).places, 0, "segments against words");
assert.deepEqual(
  [...compareCues(words, sentence).cues],
  [],
  "words against segments",
);
words[6].text = "Mund";
assert.deepEqual([...compareCues(words, sentence).cues], [1]);

// Three hours, with every fifth word heard differently.
const WORDS = "der die das Holz Baum Lack Geige Ton und oder aber ist".split(
  " ",
);
const long: Cue[] = Array.from({ length: 25_000 }, (_, i) => ({
  start_ms: i * 430,
  end_ms: i * 430 + 300,
  text: WORDS[(i * 7 + (i >> 3)) % WORDS.length],
}));
const other = long.map((cue, i) => ({
  ...cue,
  start_ms: cue.start_ms + (i % 11) * 40,
  text: i % 5 === 0 ? "anders" : cue.text,
}));
const started = performance.now();
const result = compareCues(long, other);
const took = performance.now() - started;
assert.equal(result.places, 5000);
assert.equal(result.cues.size, 5000);
assert.ok(took < 50, `three hours took ${Math.round(took)} ms`);

console.log(`compare: ok, three hours in ${Math.round(took)} ms`);
