// Handy's texts name the app. "Handy Keys" and web addresses keep their name.
const NAME = /\bHandy\b(?!\s?Keys|\.computer)/g;

// "Schwa" takes no article and none of the endings the old name had.
const FIRST: Record<string, [RegExp, string][]> = {
  pt: [
    [/\bdo Handy\b/g, "de Schwa"],
    [/\bno Handy\b/g, "em Schwa"],
    [/\bao Handy\b/g, "a Schwa"],
    [/(?<!\p{L})[Oo] Handy\b/gu, "Schwa"],
  ],
  ca: [
    [/\bdel Handy\b/g, "de Schwa"],
    [/\bal Handy\b/g, "a Schwa"],
    [/\b[Ee]l Handy\b/g, "Schwa"],
  ],
  sv: [[/\bHandys\b/g, "Schwas"]],
  da: [[/\bHandys\b/g, "Schwas"]],
  hu: [
    [/\bHandy(?=[tn]\b)/g, "Schwá"],
    [/\bHandyvel\b/g, "Schwával"],
    [/\bHandyhez\b/g, "Schwához"],
  ],
};

// A variable only a system administrator could do anything with.
const VARIABLE = /\s*[(（]HANDY_DISABLE_UPDATER[)）]/g;

/** Handy's texts for a language, with this fork's name. */
export const rename = (language: string, value: unknown): unknown => {
  if (typeof value === "string") {
    return (FIRST[language] ?? [])
      .reduce((text, [from, to]) => text.replace(from, to), value)
      .replace(VARIABLE, "")
      .replace(NAME, "Schwa");
  }
  if (Array.isArray(value)) {
    return value.map((inner) => rename(language, inner));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [
        key,
        rename(language, inner),
      ]),
    );
  }
  return value;
};
