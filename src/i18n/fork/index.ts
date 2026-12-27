import { rename } from "./rename";

type Tree = { [key: string]: unknown };

const files = import.meta.glob<{ default: Tree }>("./*.json", { eager: true });

// This fork's own texts live here, apart from Handy's 29 translation files, so
// updates from Handy merge cleanly. Other languages fall back to English.
// Files are named by language, with an optional topic: `de.json`,
// `rail.de.json`.
const forkTexts = (language: string): Tree =>
  Object.entries(files)
    .filter(([path]) => path.split(/[./]/).slice(-2)[0] === language)
    .reduce((texts, [, file]) => merge(texts, file.default), {} as Tree);

const merge = (base: Tree, extra: Tree): Tree => {
  const result = { ...base };
  for (const [key, value] of Object.entries(extra)) {
    const old = result[key];
    const bothTrees =
      old && value && typeof old === "object" && typeof value === "object";
    result[key] = bothTrees ? merge(old as Tree, value as Tree) : value;
  }
  return result;
};

/** Handy's texts for a language with this fork's name and additions. */
export const withForkTexts = (language: string, texts: Tree): Tree =>
  merge(rename(language, texts) as Tree, forkTexts(language));
