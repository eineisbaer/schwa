// Run with: bun src/reader/states/failure.test.ts
import assert from "node:assert/strict";
import { failureOf } from "./failure";

// The messages as transcription_jobs.rs, ffmpeg.rs and transcription.rs
// word them.
const expected: [string, ReturnType<typeof failureOf>][] = [
  ["ffmpeg-missing", "format"],
  ["model-missing", "model"],
  ["Model not downloaded", "model"],
  ["Model not found: parakeet", "model"],
  ["Recording contains no speech", "silent"],
  ["Recording has no audio samples", "empty"],
  ["The file has no audio", "empty"],
  ["Failed to load audio: No such file or directory", "unreadable"],
  ["Model is not loaded for transcription.", "unknown"],
  ["Transcription crashed: index out of bounds", "unknown"],
];

for (const [error, failure] of expected) {
  assert.equal(failureOf(error), failure, error);
}

console.log("failure: ok");
