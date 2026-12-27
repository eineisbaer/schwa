// Run with: bun src/reader/edit/paragraphs.test.ts
import assert from "node:assert/strict";
import { paragraphsOf, rewrite } from "./paragraphs";

const texts = (text: string) => paragraphsOf(text).map(({ text }) => text);

assert.deepEqual(texts("Eins.\n\nZwei.\nDrei."), ["Eins.", "Zwei.", "Drei."]);
assert.deepEqual(texts(""), []);

const sentence = "Ein Satz mit genau ein paar Worten darin. ";
const long = sentence.repeat(30).trim();
const parts = texts(long);
assert.ok(parts.length > 2, "a long block is divided");
assert.ok(parts.every((part) => part.endsWith(".")));
assert.ok(parts.every((part) => part.length < 500));
assert.equal(parts.join(" "), long, "and nothing is lost");

const text = "Eins.\n\nZwei.\nDrei.";
assert.equal(rewrite(text, 1, "Zwo."), "Eins.\n\nZwo.\nDrei.");
assert.equal(
  rewrite(text, 1, "  Zwo \n und mehr. "),
  "Eins.\n\nZwo und mehr.\nDrei.",
);
assert.equal(rewrite(text, 1, ""), "Eins.\n\nDrei.");
assert.equal(rewrite(text, 2, ""), "Eins.\n\nZwei.");
assert.equal(rewrite("Allein.", 0, ""), "");
assert.equal(rewrite(long, 0, parts[0]), long, "unchanged stays unchanged");

console.log("paragraphs: ok");
