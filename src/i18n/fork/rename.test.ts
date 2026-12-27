// Run with: bun src/i18n/fork/rename.test.ts
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { rename } from "./rename";

const en = (text: string) => rename("en", text);

assert.equal(en("Handy couldn't load it."), "Schwa couldn't load it.");
assert.equal(en("Handy's in your menu bar."), "Schwa's in your menu bar.");
assert.equal(en("Handy Keys"), "Handy Keys");
assert.equal(en("https://handy.computer"), "https://handy.computer");
assert.equal(
  en("Disabled by system configuration (HANDY_DISABLE_UPDATER)"),
  "Disabled by system configuration",
);
assert.deepEqual(rename("en", { a: ["Handy", { b: "Handy" }], n: 1 }), {
  a: ["Schwa", { b: "Schwa" }],
  n: 1,
});

// No article before the name, and no leftovers of the old one's endings.
assert.equal(
  rename("pt", "O Handy abre. Não, o Handy do Handy, no Handy e ao Handy."),
  "Schwa abre. Não, Schwa de Schwa, em Schwa e a Schwa.",
);
assert.equal(
  rename("ca", "El Handy obre el Handy del Handy i parla al Handy."),
  "Schwa obre Schwa de Schwa i parla a Schwa.",
);
assert.equal(rename("sv", "Handys modeller"), "Schwas modeller");
assert.equal(rename("da", "Handys modeller"), "Schwas modeller");
assert.equal(
  rename("hu", "a Handyt, a Handyn, a Handyvel, a Handyhez"),
  "a Schwát, a Schwán, a Schwával, a Schwához",
);

const strings = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : Object.values(value as Record<string, unknown>).flatMap(strings);

const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));

for (const language of readdirSync("src/i18n/locales")) {
  const texts = json(`src/i18n/locales/${language}/translation.json`);
  for (const text of strings(rename(language, texts))) {
    const left = text.replace(/Handy(?=\s?Keys|\.computer)/g, "");
    assert.doesNotMatch(left, /handy/i, `${language}: ${text}`);
  }
}

// This fork's own texts are not renamed. They name Handy only as its ground.
const CREDIT = /^pages\.about\.(handy|licencesNote)/;
const walk = (value: unknown, key: string, file: string) => {
  if (typeof value === "string") {
    assert.doesNotMatch(value, /transcriber/i, `${file} ${key}`);
    if (!CREDIT.test(key))
      assert.doesNotMatch(value, /handy/i, `${file} ${key}`);
    return;
  }
  for (const [name, inner] of Object.entries(value as object))
    walk(inner, key ? `${key}.${name}` : name, file);
};
for (const file of readdirSync("src/i18n/fork"))
  if (file.endsWith(".json")) walk(json(`src/i18n/fork/${file}`), "", file);

console.log("rename: all assertions passed");
