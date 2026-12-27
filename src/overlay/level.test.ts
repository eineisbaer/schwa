import assert from "node:assert/strict";
import { barHeight, follow } from "./level.ts";

// Silence and the noise of a quiet room leave every bar at rest.
for (const noise of [0, 0.08, 0.15, 0.2, 0.22]) {
  assert.equal(barHeight(noise), 0, `noise ${noise}`);
}

// Speech is plainly seen, shouting fills the bar and no more.
assert.ok(barHeight(0.65) >= 0.6);
assert.equal(barHeight(1), 1);
assert.equal(barHeight(3), 1);

// Heights come in whole steps, so a wavering level does not make a bar creep.
assert.equal(barHeight(0.6), barHeight(0.61));

// A voice is followed faster than it is let go.
const rising = follow([0, 0], [1, 1])[0];
const falling = 1 - follow([1, 1], [0, 0])[0];
assert.ok(rising > falling);
assert.ok(rising >= 0.6, "shows on the first sound");

// After a word the bars come to rest within half a second (15 pieces).
let levels = [1, 1];
for (let i = 0; i < 15; i++) levels = follow(levels, [0, 0]);
assert.equal(barHeight(levels[0]), 0);

// Fewer values than bars count as silence.
assert.deepEqual(follow([0, 0, 0], [1]).slice(1), [0, 0]);

console.log("level: ok");
