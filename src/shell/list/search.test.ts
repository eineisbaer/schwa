// Run with: bun src/shell/list/search.test.ts
import assert from "node:assert/strict";
import type { SearchHit } from "@/bindings";
import { createSearcher, type Answer } from "./search";

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const hit = (id: number) => ({ id }) as SearchHit;

const asked: string[] = [];
const shown: (Answer | null)[] = [];
const search = createSearcher(
  async (query) => {
    asked.push(query);
    // The first question takes longer than the second.
    await wait(query === "ba" ? 60 : 5);
    if (query === "xx") throw new Error("broken");
    return [hit(query.length)];
  },
  (answer) => shown.push(answer),
  10,
);

search("b");
assert.deepEqual(shown, [null], "one letter is not searched");

search("ba");
await wait(25);
search("bau");
await wait(80);
assert.deepEqual(asked, ["ba", "bau"]);
assert.deepEqual(
  shown,
  [null, { query: "bau", hits: [hit(3)] }],
  "the late answer to an older question is dropped",
);

asked.length = 0;
search("Bau");
search("Baum ");
await wait(40);
assert.deepEqual(asked, ["Baum"], "only asks once the typing rests");

shown.length = 0;
search("Baumr");
await wait(12);
search("");
await wait(40);
assert.deepEqual(shown, [null], "an emptied field stays empty");

shown.length = 0;
search("xx");
await wait(40);
assert.deepEqual(shown, [{ query: "xx", hits: null }]);
