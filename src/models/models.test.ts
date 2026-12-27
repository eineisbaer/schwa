import assert from "node:assert/strict";
import { estimate, modelKey, preselect, shortName, sortModels } from "./models";

const full = (name: string, quant = "Q8_0") =>
  `handy-computer/${name}-gguf/${name}-${quant}.gguf`;

assert.equal(
  modelKey(full("cohere-transcribe-2.0-nano")),
  "cohere-transcribe-2.0-nano",
);
assert.equal(modelKey("cohere-transcribe-2.0"), "cohere-transcribe-2.0");
assert.equal(
  modelKey(full("parakeet-ultra", "Q5_K_M")),
  "parakeet-ultra",
  "every quantisation is the same model",
);
assert.equal(
  modelKey(full("nemotron-3.5-asr-streaming-0.6b", "F16")),
  "nemotron-3.5-asr-streaming-0.6b",
);
assert.equal(modelKey("my-own.gguf"), "my-own");

const model = (id: string, is_downloaded = false, accuracy_score = 0.5) => ({
  id,
  name: id,
  is_downloaded,
  accuracy_score,
});
const all = [
  model("whisper-small"),
  model("parakeet-ultra", true),
  model("canary", false, 0.9),
  model(full("cohere-transcribe-2.0")),
  model("whisper-turbo", true),
  model("nemotron-3.5-asr-streaming-0.6b", true),
  model(full("cohere-transcribe-2.0-nano")),
  model("speaker-model", true),
  model("language-detector", true),
];
const sorted = sortModels(all);
assert.deepEqual(
  sorted.main.map((m) => modelKey(m.id)),
  [
    "cohere-transcribe-2.0-nano",
    "cohere-transcribe-2.0",
    "parakeet-ultra",
    "nemotron-3.5-asr-streaming-0.6b",
    "whisper-turbo",
  ],
  "recommended best first, then what is loaded; helpers are no choice",
);
assert.deepEqual(
  sorted.more.map((m) => m.id),
  ["canary", "whisper-small"],
  "the rest by accuracy",
);

assert.equal(
  preselect(all, "whisper-small", "parakeet-ultra"),
  "whisper-small",
);
assert.equal(
  preselect(all, "gone", "whisper-turbo"),
  "parakeet-ultra",
  "without a last answer: the best recommended one that is loaded",
);
assert.equal(
  preselect([model("a"), model("b", true)], null, "b"),
  "b",
  "else the model for dictation",
);
assert.equal(
  preselect([model("x"), model(full("cohere-transcribe-2.0-nano"))], null, ""),
  full("cohere-transcribe-2.0-nano"),
  "with nothing loaded: the recommended one",
);
assert.equal(preselect([], null, ""), null);

// Cohere 2 writes 20 minutes of sound per minute.
assert.deepEqual(estimate("cohere-transcribe-2.0", 40 * 60_000), {
  unit: "minutes",
  minutes: 2,
});
assert.deepEqual(estimate("cohere-transcribe-2.0", 6 * 60_000), {
  unit: "seconds",
  seconds: 20,
});
assert.deepEqual(estimate("cohere-transcribe-2.0-nano", 30_000), {
  unit: "moment",
});
assert.deepEqual(estimate("cohere-transcribe-2.0", 30 * 3_600_000), {
  unit: "hours",
  hours: 1,
  minutes: 30,
});
assert.equal(estimate("whisper-small", 60_000), null, "never measured");
assert.equal(estimate("cohere-transcribe-2.0", null), null);
const minutesFor = (key: string) => {
  const found = estimate(key, 10 * 3_600_000);
  assert(found && found.unit === "minutes");
  return found.minutes;
};
assert(
  minutesFor("cohere-transcribe-2.0-nano") <= minutesFor("parakeet-ultra"),
  "Nano is the fastest",
);

assert.equal(shortName(full("cohere-transcribe-2.0-nano"), []), "Cohere Nano");
assert.equal(
  shortName("whisper-small", [model("whisper-small")]),
  "whisper-small",
);
assert.equal(shortName(full("gone-model"), []), "gone-model");
assert.equal(shortName(null, []), null);

console.log("models: ok");
