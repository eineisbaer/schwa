import assert from "node:assert/strict";
import type { Cue, Cues, TranscriptStyle } from "@/bindings";
import examples from "../../tests/fixtures/transcript-style.json";
import { passageText, toPassages, uniCodes, unmarked } from "./transcript";

const shown = (cues: unknown, style: TranscriptStyle) =>
  toPassages(cues as Cues, style).map((passage) => ({
    speaker: passage.speaker,
    text: passageText(passage),
  }));
const wanted = (paragraphs: { speaker: number | null; text: string }[]) =>
  paragraphs.map(({ speaker, text }) => ({ speaker, text }));

for (const { name, cues, verbatim, smooth, uni } of examples.cases) {
  assert.deepEqual(shown(cues, "verbatim"), wanted(verbatim), name);
  assert.deepEqual(shown(cues, "smooth"), wanted(smooth), name);
  assert.deepEqual(shown(cues, "uni"), wanted(uni), name);
}

for (const { name, names, said, codes } of examples.codes) {
  const items = said.map(([speaker, text]) => ({ speaker, text }) as Cue);
  assert.deepEqual(uniCodes(items, names), codes, name);
}

// Only a pair of underscores around letters is a mark.
assert.equal(unmarked("_wirk_lich"), "wirklich");
assert.equal(unmarked("@@ Hans"), "Hans");
assert.equal(unmarked("Brugger ##?"), "Brugger?");
assert.equal(unmarked("a_1 x_y __ _12_"), "a_1 x_y __ _12_");
console.log("transcript.test.ts: ok");
