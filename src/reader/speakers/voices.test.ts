// Run with: bun src/reader/speakers/voices.test.ts
import assert from "node:assert/strict";
import type { Cues } from "@/bindings";
import { toPassages } from "../transcript";
import {
  giveTo,
  mergeVoices,
  newVoice,
  nameVoice,
  voiceShares,
  withoutVoices,
} from "./voices";

/** One word a second, said by the voice of its digit. */
const cuesOf = (voices: string): Cues => ({
  kind: "word",
  items: [...voices].map((voice, i) => ({
    start_ms: i * 1000,
    end_ms: i * 1000 + 800,
    text: `w${i}.`,
    speaker: Number(voice),
  })),
  notes: [],
});
const nameOf = (names: string[]) => (voice: number) =>
  names[voice] || `Sprecher ${voice + 1}`;
const speakers = ({ items }: Cues) =>
  items.map((cue) => cue.speaker ?? "-").join("");

const cues = cuesOf("0112");
const names = ["", "Frau Albers", ""];

assert.deepEqual(voiceShares(cues, names), [
  { voice: 0, share: 0.25 },
  { voice: 1, share: 0.5 },
  { voice: 2, share: 0.25 },
]);
assert.deepEqual(
  voiceShares(cues, ["Jo", "Frau Albers", "Jo"]),
  [
    { voice: 0, share: 0.5 },
    { voice: 1, share: 0.5 },
  ],
  "one name, one voice",
);

assert.deepEqual(nameVoice(names, 0, " Jo ", nameOf(names)), {
  names: ["Jo", "Frau Albers", ""],
  into: null,
});
assert.deepEqual(nameVoice(names, 1, "  ", nameOf(names)).names, ["", "", ""]);
assert.deepEqual(
  nameVoice(names, 0, "Frau Albers", nameOf(names)),
  { names: ["Frau Albers", "Frau Albers", ""], into: 1 },
  "the name of another voice merges the two",
);
assert.deepEqual(
  nameVoice(names, 0, "Sprecher 3", nameOf(names)),
  { names: ["Sprecher 3", "Frau Albers", "Sprecher 3"], into: 2 },
  "also the name it only goes by",
);
const merged = ["Jo", "Jo", ""];
assert.deepEqual(nameVoice(merged, 0, "Kim", nameOf(merged)).names, [
  "Kim",
  "Kim",
  "",
]);
assert.deepEqual(
  nameVoice(merged, 0, "", nameOf(merged)).names,
  merged,
  "merged voices are not split by taking their name away",
);

assert.deepEqual(mergeVoices(names, 0, 1, nameOf(names)), [
  "Frau Albers",
  "Frau Albers",
  "",
]);
assert.deepEqual(
  mergeVoices(names, 1, 0, nameOf(names)),
  ["Frau Albers", "Frau Albers", ""],
  "a given name wins over none",
);
assert.deepEqual(mergeVoices(names, 2, 0, nameOf(names)), [
  "Sprecher 1",
  "Frau Albers",
  "Sprecher 1",
]);
assert.deepEqual(
  mergeVoices(merged, 0, 2, nameOf(merged)),
  ["Jo", "Jo", "Jo"],
  "all of a merged voice comes along",
);

// A passage moves to another voice, with what the smoothed text hides.
const talk: Cues = {
  kind: "word",
  items: cuesOf("00111").items.map((cue, i) =>
    i === 2 || i === 4 ? { ...cue, mark: "filler" as const } : cue,
  ),
  notes: [],
};
const shown = toPassages(talk, "smooth");
assert.equal(shown[1].sentences[0].words[0].cue, 3);
assert.equal(speakers(giveTo(talk, shown, 1, 0)), "00000");
assert.equal(speakers(giveTo(talk, shown, 0, 1)), "11111");
assert.equal(giveTo(talk, shown, 1, 0).items[0], talk.items[0]);

assert.deepEqual(newVoice(cues, names), {
  voice: 3,
  names: [...names, ""],
});
assert.deepEqual(
  newVoice(cuesOf("00"), ["", "Alt"]),
  { voice: 1, names: ["", ""] },
  "a voice nothing is left of is used again",
);

const bare = withoutVoices(cues);
assert.equal(speakers(bare), "----");
assert.equal(bare.items[1].text, "w1.");

console.log("voices: ok");
