// Run with: bun src/components/onboarding/autoPick.test.ts
import assert from "node:assert/strict";
import { modelMatchesLanguage } from "@handy-computer/models";
import { CURATED_ASR } from "@/lib/models/catalog";
import { autoPick } from "./autoPick";

const english = CURATED_ASR.find(
  (m) => modelMatchesLanguage(m, "en") && !modelMatchesLanguage(m, "de"),
)!;
const [first, second, third] = CURATED_ASR.filter(
  (m) => modelMatchesLanguage(m, "en") && modelMatchesLanguage(m, "de"),
);
assert.ok(english && third, "the catalog has the models these cases need");

const picks = [
  { model: second, role: "faster" as const },
  { model: first, role: "pick" as const },
];
const both = ["de", "en"];

assert.equal(autoPick(undefined, picks, both), first, "the recommendation");
assert.equal(autoPick(third, picks, both), third, "a fitting model stays");
assert.equal(autoPick(english, picks, ["en"]), english);
assert.equal(
  autoPick(english, picks, both),
  first,
  "a model missing one language gives way",
);
assert.equal(
  autoPick(undefined, [picks[0]], both),
  second,
  "without a recommendation, the first pick",
);
assert.equal(autoPick(undefined, [], both), undefined);

assert.equal(
  autoPick(english, picks, both, [english, third]),
  third,
  "a fitting model on disk saves the download",
);
assert.equal(
  autoPick(undefined, picks, both, [third, second, first]),
  first,
  "the recommendation on disk goes first",
);
assert.equal(autoPick(undefined, picks, both, [third, second]), second);
assert.equal(autoPick(undefined, picks, both, [english]), first);

console.log("autoPick: ok");
