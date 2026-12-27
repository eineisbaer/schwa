// Run with: bun src/reader/edit/marks.test.ts
import assert from "node:assert/strict";
import { markName, stress, type Change } from "./marks";

/** `[` and `]` around the selection, or `|` for the cursor. */
const done = (
  does: (text: string, from: number, to: number) => Change | null,
  selected: string,
): string | null => {
  const from = selected.search(/[[|]/);
  const to = selected.includes("|") ? from : selected.indexOf("]") - 1;
  const text = selected.replace(/[[\]|]/g, "");
  const change = does(text, from, to);
  return (
    change && text.slice(0, change.from) + change.text + text.slice(change.to)
  );
};

assert.equal(done(stress, "Er war [wirk]lich da."), "Er war _wirk_lich da.");
assert.equal(done(stress, "Er war _wi|rk_lich da."), "Er war wirklich da.");
assert.equal(done(stress, "Er war _[wirk]_lich da."), "Er war wirklich da.");
assert.equal(done(stress, "Er war wirk|lich da."), "Er war _wirklich_ da.");
assert.equal(done(stress, "[Er war] da."), "_Er_ _war_ da.");
assert.equal(done(stress, "[da (lacht) so]"), "_da_ (lacht) _so_");
assert.equal(done(stress, "da [...] so"), null, "nothing to stress");

assert.equal(done(markName, "Frag [Anna Berg]."), "Frag @@ Anna Berg ##.");
assert.equal(
  done(markName, "Frag An[na Be]rg, ja."),
  "Frag @@ Anna Berg ##, ja.",
);
assert.equal(done(markName, "Frag [Anna ]Berg."), "Frag @@ Anna ## Berg.");
assert.equal(done(markName, "Frag An|na."), "Frag @@ Anna ##.");
assert.equal(done(markName, "Ist _An_na| da?"), "Ist @@ _An_na ## da?");
assert.equal(done(markName, "Frag @@ An|na Berg ##."), "Frag Anna Berg.");
assert.equal(done(markName, "Frag [@@ Anna Berg ##]."), "Frag Anna Berg.");
assert.equal(done(markName, "Ja [...] nein"), null, "no name in dots");

console.log("marks: ok");
