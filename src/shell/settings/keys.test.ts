import assert from "node:assert/strict";
import { escapeDoes, isPlayerKey } from "./keys";

const escape = { handled: false, busy: false, typed: "" };

// Esc goes back to the text.
assert.equal(escapeDoes(escape), "close");

// Unless something in the settings used it, or is open and waits for it.
assert.equal(escapeDoes({ ...escape, handled: true }), "nothing");
assert.equal(escapeDoes({ ...escape, busy: true }), "nothing");

// In a field with something in it, it first only leaves the field.
assert.equal(escapeDoes({ ...escape, typed: "Albers" }), "leave-field");

// Keys the player behind the settings must not hear.
const key = { key: "", meta: false, ctrl: false };
for (const name of [" ", "ArrowLeft", "ArrowRight"]) {
  assert.equal(isPlayerKey({ ...key, key: name }), true);
}
assert.equal(isPlayerKey({ ...key, key: "z", meta: true }), true);
assert.equal(isPlayerKey({ ...key, key: "Z", ctrl: true }), true);

// Everything else passes, the Debug shortcut among it.
assert.equal(isPlayerKey({ ...key, key: "z" }), false);
assert.equal(isPlayerKey({ ...key, key: "Escape" }), false);
assert.equal(isPlayerKey({ ...key, key: "d", meta: true }), false);

console.log("ok");
