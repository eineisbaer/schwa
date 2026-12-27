// Run with: bun src/reader/search.test.ts
import assert from "node:assert/strict";
import type { Cues } from "@/bindings";
import { findHits } from "./search";
import { toPassages } from "./transcript";

const cues: Cues = {
  kind: "word",
  items: "Der Baum, ein Kirschbaum. Der baum fällt."
    .split(" ")
    .map((text, i) => ({
      start_ms: i * 500,
      end_ms: i * 500 + 400,
      text,
    })),
  notes: [],
};
const found = (query: string) =>
  findHits(toPassages(cues), query).map((hit) => hit.cues);

assert.deepEqual(found("baum"), [[1], [3], [5]], "any case, within words");
assert.deepEqual(
  found("der baum"),
  [
    [0, 1],
    [4, 5],
  ],
  "phrases",
);
assert.deepEqual(found("Baum ein"), [[1, 2]], "across a comma");
assert.deepEqual(found("  "), []);
assert.equal(findHits(toPassages(cues), "baum")[2].at, 2.5);
console.log("search.test.ts: ok");
