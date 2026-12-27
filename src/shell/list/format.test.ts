// Run with: bun src/shell/list/format.test.ts
import assert from "node:assert/strict";
import { byDay, dayName } from "./format";

const words = { today: "Heute", yesterday: "Gestern" };
const now = new Date(2026, 11, 25, 0, 30);
const at = (year: number, month: number, day: number, hour = 12) =>
  new Date(year, month - 1, day, hour).getTime() / 1000;
const name = (timestamp: number) => dayName(timestamp, "de", words, now);

assert.equal(name(at(2026, 12, 25, 0)), "Heute");
assert.equal(name(at(2026, 12, 24, 23)), "Gestern", "by date, not 24 hours");
assert.equal(name(at(2026, 12, 23)), "Mittwoch");
assert.equal(name(at(2026, 12, 19)), "Samstag");
assert.equal(name(at(2026, 12, 18)), "18. Dezember", "a week ago is a date");
assert.equal(name(at(2025, 12, 24)), "24. Dezember 2025");

assert.deepEqual(
  byDay(
    [
      { timestamp: at(2026, 12, 25, 0) },
      { timestamp: at(2026, 12, 24) },
      { timestamp: at(2026, 12, 25, 0) },
    ],
    name,
  ).map(([day, items]) => [day, items.length]),
  [
    ["Heute", 2],
    ["Gestern", 1],
  ],
  "one group per day",
);
