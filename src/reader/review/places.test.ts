// bun src/reader/review/places.test.ts
import assert from "node:assert/strict";
import type { Cues, Suggestion, SuggestionKind } from "@/bindings";
import { accept, openSteps, startAt, type Step } from "./places";

/** Words of 400 ms, 100 ms apart. */
const cues = (text: string, more: Partial<Cues> = {}): Cues => ({
  kind: "word",
  items: text.split(" ").map((word, i) => ({
    start_ms: i * 500,
    end_ms: i * 500 + 400,
    text: word,
  })),
  notes: [],
  ...more,
});

/** At the `word`th word. */
const at = (
  kind: SuggestionKind,
  word: number,
  text = "",
  words = 1,
): Suggestion => ({
  kind,
  start_ms: word * 500,
  end_ms: (word + words - 1) * 500 + 400,
  text,
});

const brief = (steps: Step[]) =>
  steps.map(({ kind, text, places }) => [
    kind,
    text,
    places.map(({ suggestion }) => suggestion.start_ms / 500),
  ]);

const text = (now: Cues) => now.items.map((cue) => cue.text).join(" ");

const WALK = "Nach Keiditz, sagte Maria. Keiditz' Kirche und Marias Haus.";
const found = [
  at("sound", 2, "laughter"),
  at("name", 1, "Keiditz"),
  at("name", 3, "Maria"),
  at("name", 4, "Keiditz"),
  at("name", 7, "Marias"),
];

// Names come first, each once, and everything else in the order of the sound.
assert.deepEqual(brief(openSteps(cues(WALK), found, [])), [
  ["name", "Keiditz", [1, 4]],
  ["name", "Maria", [3, 7]],
  ["sound", "laughter", [2]],
]);

// What was rejected stays away, also a little moved.
const moved = { ...at("name", 4, "Keiditz"), start_ms: 2050 };
assert.deepEqual(brief(openSteps(cues(WALK), found, [moved, found[0]])), [
  ["name", "Keiditz", [1]],
  ["name", "Maria", [3, 7]],
]);

// Words that are gone drop their suggestion; editing others shifts nothing.
assert.deepEqual(
  brief(openSteps(cues(WALK.replace("Maria.", "sie.")), found, [])),
  [
    ["name", "Keiditz", [1, 4]],
    ["name", "Marias", [7]],
    ["sound", "laughter", [2]],
  ],
);

// Accepting a name marks every place, punctuation and possessive outside.
{
  const now = cues("Nach Keiditz, in Keiditz's Haus.");
  const places = [at("name", 1, "Keiditz"), at("name", 3, "Keiditz")];
  const [step] = openSteps(now, places, []);
  const next = accept(now, step.places, "");
  assert.equal(text(next), "Nach @@ Keiditz ##, in @@ Keiditz ##'s Haus.");
  // What is marked is not suggested again.
  assert.deepEqual(openSteps(next, places, []), []);
  assert.equal(
    text(accept(now, step.places.slice(1), "")).slice(0, 14),
    "Nach Keiditz, ",
  );
}

// A name of two words is marked around both, and two names in one segment
// each at their own place.
{
  const now = cues("Herr Karl Lehmann kam.");
  const [step] = openSteps(now, [at("name", 1, "Karl Lehmann", 2)], []);
  assert.equal(
    text(accept(now, step.places, "")),
    "Herr @@ Karl Lehmann ## kam.",
  );

  const segment: Cues = {
    kind: "segment",
    items: [{ start_ms: 0, end_ms: 10_000, text: "Ana traf dort Ana." }],
    notes: [],
  };
  const late = {
    kind: "name" as const,
    start_ms: 7300,
    end_ms: 10_000,
    text: "Ana",
  };
  const [only] = openSteps(segment, [late], []);
  assert.equal(
    text(accept(segment, only.places, "")),
    "Ana traf dort @@ Ana ##.",
  );
}

// Punctuation behind a mark ends it all the same.
assert.deepEqual(
  brief(
    openSteps(
      cues("@@ Maria ##, und Keiditz."),
      [at("name", 4, "Keiditz")],
      [],
    ),
  ),
  [["name", "Keiditz", [4]]],
);

// A sound becomes a note behind the word before it, and is then done.
{
  const now = cues("eins zwei drei");
  const sound = { ...at("sound", 1, "laughter"), start_ms: 700, end_ms: 2200 };
  const [step] = openSteps(now, [sound], []);
  assert.deepEqual(step.places[0].cues, [1]);
  const next = accept(now, step.places, "lacht");
  assert.deepEqual(next.notes, [{ at_ms: 700, text: "lacht" }]);
  assert.deepEqual(openSteps(next, [sound], []), []);
}

// Well before the first word the note goes behind it, and is done all the same.
{
  const now = cues("eins zwei");
  now.items = now.items.map((cue) => ({
    ...cue,
    start_ms: cue.start_ms + 4000,
    end_ms: cue.end_ms + 4000,
  }));
  const bell = { ...at("sound", 0, "door_bell"), end_ms: 1500 };
  const [step] = openSteps(now, [bell], []);
  const next = accept(now, step.places, "lacht");
  assert.deepEqual(next.notes, [{ at_ms: 4001, text: "lacht" }]);
  assert.deepEqual(openSteps(next, [bell], []), []);
}

// Unintelligible: gone once words are written there, done once noted.
{
  const gap = {
    kind: "unclear" as const,
    start_ms: 500,
    end_ms: 1900,
    text: "",
  };
  const now = cues("eins zwei");
  now.items[1] = { start_ms: 2000, end_ms: 2400, text: "zwei" };
  const [step] = openSteps(now, [gap], []);
  assert.deepEqual(step.places[0].cues, [0]);
  const noted = accept(now, step.places, "unverständlich");
  assert.deepEqual(noted.notes, [{ at_ms: 500, text: "unverständlich" }]);
  assert.deepEqual(openSteps(noted, [gap], []), []);
  const written = {
    ...now,
    items: [
      now.items[0],
      { start_ms: 900, end_ms: 1400, text: "und" },
      now.items[1],
    ],
  };
  assert.deepEqual(openSteps(written, [gap], []), []);
}

// A drawn-out word gets its note right behind it.
{
  const now = cues("sehr schön, ja");
  const drawn = at("drawn", 1, "schön");
  const [step] = openSteps(now, [drawn], []);
  const next = accept(now, step.places, "gedehnt");
  assert.deepEqual(next.notes, [{ at_ms: 900, text: "gedehnt" }]);
  assert.deepEqual(openSteps(next, [drawn], []), []);
  assert.deepEqual(openSteps(cues("sehr gut, ja"), [drawn], []), []);
}

// Going on where one stopped, also if that place is done meanwhile.
{
  const steps = openSteps(cues(WALK), found, []);
  assert.equal(startAt(steps, null), 0);
  assert.equal(startAt(steps, at("name", 3, "Maria")), 1);
  assert.equal(startAt(steps, at("name", 2, "gone")), 1);
  assert.equal(startAt(steps, at("sound", 2, "laughter")), 2);
  assert.equal(startAt(steps, at("sound", 9, "cough")), 0);
}

console.log("places: ok");
