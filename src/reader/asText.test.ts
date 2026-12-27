// Run with: bun src/reader/asText.test.ts
import assert from "node:assert/strict";
import type { Cues } from "@/bindings";
import { asText } from "./asText";
import { toSubtitles } from "./subtitles";
import { toPassages } from "./transcript";

// [word, voice, second it starts]
const spoken: [string, number, number][] = [
  ["Wer", 0, 0],
  ["fragt?", 0, 0.5],
  ["Ähm,", 1, 1],
  ["ich.", 1, 1.5],
  ["Und", 1, 6],
  ["weiter.", 1, 6.5],
];
const cues = (speakers: boolean): Cues => ({
  kind: "word",
  items: spoken.map(([text, speaker, start]) => ({
    start_ms: start * 1000,
    end_ms: start * 1000 + 400,
    text,
    ...(speakers && { speaker }),
    ...(text === "Ähm," && { mark: "filler" as const }),
  })),
  notes: [],
});
const nameOf = (speaker: number) => ["Anna", "Ben"][speaker];

assert.equal(
  asText(toPassages(cues(true)), nameOf),
  "Anna: Wer fragt?\n\nBen: Ähm, ich. (4)\n\nUnd weiter.",
  "a name where the voice changes, pauses as shown",
);
assert.equal(
  asText(toPassages(cues(true), "smooth"), nameOf),
  "Anna: Wer fragt?\n\nBen: Ich.\n\nUnd weiter.",
  "smoothed as on screen",
);
assert.equal(
  asText(toPassages(cues(false), "smooth"), nameOf),
  "Wer fragt? Ich.\n\nUnd weiter.",
  "no names without voices",
);
assert.equal(asText([], nameOf), "");

const long =
  "Wichtig ist, dass der Baum langsam gewachsen ist, auf magerem Boden.";
const line: Cues = {
  kind: "word",
  items: long.split(" ").map((text, i) => ({
    start_ms: i * 300,
    end_ms: i * 300 + 250,
    text,
    speaker: 0,
  })),
  notes: [],
};
const subtitles = toSubtitles(line, ["Anna"], "de");
assert.equal(subtitles.length, 1);
const copied = asText(subtitles, nameOf);
assert.ok(copied.includes("\n"), "subtitles keep their lines");
assert.equal(
  copied.replace(/\n/g, " "),
  `Anna: ${long}`,
  "with the name once, and every word",
);

const marked: Cues = {
  kind: "word",
  items: ["_Nein_,", "@@ Anna", "Berg ##."].map((text, i) => ({
    start_ms: i * 300,
    end_ms: i * 300 + 250,
    text,
  })),
  notes: [],
};
assert.equal(
  asText(toPassages(marked, "uni"), nameOf),
  "Nein, @@ Anna Berg ##.",
  "no underscores in the clipboard",
);
assert.equal(asText(toPassages(marked), nameOf), "Nein, Anna Berg.");

console.log("ok");
