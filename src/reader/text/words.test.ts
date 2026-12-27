// Run with: bun src/reader/text/words.test.ts
import assert from "node:assert/strict";
import type { Cues } from "@/bindings";
import { toPassages } from "../transcript";
import { firstWhere, indexAt, nearest, spokenWords, wordAt } from "./words";

const cues: Cues = {
  kind: "word",
  items: "Er kam an. Dann ging er.".split(" ").map((text, i) => ({
    start_ms: 1000 + i * 500,
    end_ms: 1400 + i * 500,
    text,
  })),
  notes: [],
};
const words = spokenWords(toPassages(cues));
assert.equal(words.length, 6);
assert.deepEqual(words[3], { cue: 3, start: 2.5, end: 2.9, passage: 0 });
assert.equal(wordAt(words, 0), -1, "before the first word");
assert.equal(wordAt(words, 1), 0);
assert.equal(wordAt(words, 1.99), 2, "a seek may land a hair early");
assert.equal(wordAt(words, 60), 5);
assert.equal(wordAt([], 5), -1);

assert.equal(indexAt(words, 2.5), 3, "the word that starts there");
assert.equal(indexAt(words, 2.7), 3, "or the one said then");
assert.equal(indexAt(words, 0), 0);
assert.equal(indexAt(words, 60), 5);

assert.equal(
  firstWhere(5, (i) => i >= 3),
  3,
);
assert.equal(
  firstWhere(5, () => false),
  5,
);

const hits = [{ at: 2 }, { at: 10 }, { at: 30 }];
assert.equal(nearest(hits, 12_000), 1);
assert.equal(nearest(hits, 25_000), 2);
assert.equal(nearest(hits, null), 0);
assert.equal(nearest([], 4), 0);
console.log("words.test.ts: ok");
