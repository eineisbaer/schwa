// Run with: bun src/components/onboarding/languageChoices.test.ts
import assert from "node:assert/strict";
import { languageChoices } from "./languageChoices";

const common = ["en", "fr", "de", "es"];

assert.deepEqual(
  languageChoices(["de"], common, 3),
  ["de", "en", "fr"],
  "the Mac's languages lead, common ones fill up",
);
assert.deepEqual(
  languageChoices(["de", "en", "fr", "es"], common, 3),
  ["de", "en", "fr", "es"],
  "none of the Mac's languages is cut off",
);
assert.deepEqual(languageChoices([], common, 2), ["en", "fr"]);
assert.deepEqual(languageChoices(["sv"], common, 2), ["sv", "en"]);

console.log("languageChoices: ok");
