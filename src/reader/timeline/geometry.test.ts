// Run with: bun src/reader/timeline/geometry.test.ts
import assert from "node:assert/strict";
import {
  aimAt,
  blocksIn,
  follow,
  neighbour,
  passageAt,
  pan,
  tickTimes,
  toTime,
  toY,
  zoomAt,
} from "./geometry";

const passage = (
  index: number,
  start: number,
  end: number,
  speaker: number | null = null,
) => ({ index, start, end, speaker });

// 100 s on 500 px: 5 px a second.
const all = { start: 0, end: 100 };
assert.equal(toY(20, all, 500), 100);
assert.equal(toTime(100, all, 500), 20);
assert.equal(toY(30, { start: 20, end: 40 }, 500), 250);

const talk = [passage(0, 4, 20), passage(1, 30, 30.6), passage(2, 31, 90)];
const aim = (y: number) => {
  const { time, passage } = aimAt(talk, all, 500, y);
  return [time, passage?.index ?? null];
};
assert.deepEqual(aim(50), [10, 0], "inside a passage");
assert.deepEqual(aim(23), [4, 0], "3 px below a start");
assert.deepEqual(aim(17), [4, 0], "3 px above a start");
assert.deepEqual(aim(10), [2, null], "before anything is said");
assert.deepEqual(aim(125), [25, null], "a pause belongs to nobody");
assert.deepEqual(aim(151), [30, 1], "a tiny block keeps what is on it");
assert.deepEqual(aim(154), [31, 2], "the nearer start beside a tiny block");
assert.deepEqual(aim(300), [60, 2]);
assert.deepEqual(aim(-20), [0, null], "outside the strip");
assert.deepEqual(aim(900), [100, null]);

// The tail of a long passage snaps to the next start.
const tight = [passage(0, 0, 50), passage(1, 50, 100)];
assert.equal(aimAt(tight, all, 500, 248).passage?.index, 1);
assert.equal(aimAt(tight, all, 500, 248).time, 50);
assert.equal(aimAt(tight, all, 500, 245).passage?.index, 0);

// Wherever a click goes, the named passage is the one heard there.
const dense = Array.from({ length: 1500 }, (_, i) =>
  passage(i, i * 7.2, i * 7.2 + 5),
);
for (const view of [
  { start: 0, end: 10800 },
  { start: 600, end: 660 },
]) {
  for (let y = 0; y <= 600; y += 0.5) {
    const { time, passage: named } = aimAt(dense, view, 600, y);
    assert.equal(passageAt(dense, time)?.index, named?.index, `at ${y}`);
  }
}
// Zoomed to a minute, every passage in it can be hit.
const reached = new Set<number>();
for (let y = 0; y <= 600; y += 1) {
  const found = aimAt(dense, { start: 600, end: 660 }, 600, y).passage;
  if (found) reached.add(found.index);
}
for (let i = 84; i <= 91; i += 1) assert.ok(reached.has(i), `passage ${i}`);

assert.equal(passageAt(talk, 4)?.index, 0);
assert.equal(passageAt(talk, 20), null);
assert.equal(passageAt(talk, 2), null);
assert.equal(passageAt([], 2), null);

assert.equal(neighbour(talk, 10, 1)?.index, 1);
assert.equal(neighbour(talk, 30, 1)?.index, 2);
assert.equal(neighbour(talk, 95, 1), null);
assert.equal(neighbour(talk, 30.5, -1)?.index, 0, "just after a start");
assert.equal(neighbour(talk, 50, -1)?.index, 2);
assert.equal(neighbour(talk, 3, -1), null);

// Zooming keeps what is under the pointer where it is.
const near = zoomAt(all, 40, 0.5, 100);
assert.deepEqual(near, { start: 20, end: 70 });
assert.equal(toY(40, near, 500), toY(40, all, 500));
assert.deepEqual(zoomAt(near, 40, 10, 100), all, "never beyond the whole");
const closest = zoomAt(all, 40, 0.0001, 100);
assert.equal(closest.end - closest.start, 10, "never closer than 10 s");
assert.deepEqual(zoomAt({ start: 0, end: 6 }, 3, 0.5, 6), { start: 0, end: 6 });

assert.deepEqual(pan(near, 10, 100), { start: 30, end: 80 });
assert.deepEqual(pan(near, 90, 100), { start: 50, end: 100 });
assert.deepEqual(pan(near, -90, 100), { start: 0, end: 50 });

const part = { start: 20, end: 40 };
assert.equal(follow(part, 30, 31, false, 100), part);
assert.deepEqual(follow(part, 39.9, 40.5, false, 100), {
  start: 38.5,
  end: 58.5,
});
assert.equal(follow(part, 70, 70.1, false, 100), part, "scrolled away from it");
assert.equal(follow(part, 30, 35, true, 100), part, "a jump within sight");
assert.deepEqual(follow(part, 30, 70, true, 100), { start: 68, end: 88 });
assert.equal(follow(all, 30, 70, true, 100), all);

assert.deepEqual(tickTimes(all, 500, 48), [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]); // prettier-ignore
assert.deepEqual(tickTimes({ start: 7, end: 27 }, 500, 48), [8, 10, 12, 14, 16, 18, 20, 22, 24, 26]); // prettier-ignore
const long = tickTimes({ start: 0, end: 10800 }, 600, 48);
assert.equal(long[1], 900);
assert.ok(long.every((t, i) => i === 0 || ((t - long[i - 1]) / 10800) * 600 >= 48)); // prettier-ignore
assert.deepEqual(tickTimes({ start: 0, end: 0 }, 500, 48), []);

// Blocks sit at their real place; tiny neighbours of one voice become one.
assert.deepEqual(blocksIn(talk, all, 500), [
  { key: 0, top: 20, height: 80, speaker: null },
  { key: 1, top: 150, height: 3, speaker: null },
  { key: 2, top: 155, height: 295, speaker: null },
]);
const whole = blocksIn(dense, { start: 0, end: 10800 }, 600);
assert.equal(whole.length, 1);
assert.ok(Math.abs(whole[0].height - 600) < 1);
const voices = [
  passage(0, 0, 0.1, 0),
  passage(1, 0.1, 0.2, 0),
  passage(2, 0.2, 0.3, 1),
];
assert.deepEqual(
  blocksIn(voices, all, 500).map((block) => block.speaker),
  [0, 1],
);
assert.deepEqual(
  blocksIn(talk, { start: 10, end: 30.2 }, 500).map((block) => block.key),
  [0, 1],
  "only what is in view",
);
assert.equal(blocksIn(talk, { start: 10, end: 30.2 }, 500)[0].top, 0);

console.log("timeline geometry: ok");
