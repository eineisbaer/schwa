// Run with: bun src/reader/head/rules.test.ts
import assert from "node:assert/strict";
import type { HistoryEntry } from "@/bindings";
import { documentHead, nameToStore, needsTimes, stepHit } from "./rules";

assert.equal(nameToStore("  Neuer Name ", "Alt"), "Neuer Name");
assert.equal(nameToStore("Alt", "Alt"), null, "unchanged: nothing is stored");
assert.equal(nameToStore(" Alt ", "Alt"), null);
assert.equal(nameToStore("   ", "Alt"), "", "empty: the own title again");

assert.equal(stepHit(0, 12, 1), 1);
assert.equal(stepHit(11, 12, 1), 0, "round to the first");
assert.equal(stepHit(0, 12, -1), 11, "round to the last");
assert.equal(stepHit(0, 0, 1), 0, "without hits");

assert.deepEqual(
  (["rtf", "txt", "srt", "vtt", "json"] as const).filter(needsTimes),
  ["rtf", "srt", "vtt"],
);

const minutes = (n: number) => `${n} Min.`;
const recorded = {
  timestamp: new Date(2026, 11, 26, 14, 50).getTime() / 1000,
  duration_ms: 45 * 60_000,
  source_name: null,
  document_head: null,
} as HistoryEntry;
const empty = {
  interviewer: "",
  date: "",
  place: "",
  time: "",
  duration: "",
  person: "",
  age: "",
  gender: "",
};

assert.deepEqual(
  documentHead(recorded, "de", minutes),
  { ...empty, date: "26.12.2026", time: "14:05", duration: "45 Min." },
  "a recording made here began its length before it was saved",
);
assert.deepEqual(
  documentHead({ ...recorded, source_name: "talk.mp3" }, "de", minutes),
  { ...empty, duration: "45 Min." },
  "nobody knows when an imported file was made",
);
assert.deepEqual(
  documentHead({ ...recorded, duration_ms: null }, "de", minutes).duration,
  "",
);
const stored = { ...empty, place: "Köln" };
assert.equal(
  documentHead({ ...recorded, document_head: stored }, "de", minutes),
  stored,
  "what was typed before stays, empty fields too",
);

console.log("ok");
