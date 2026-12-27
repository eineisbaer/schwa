/**
 * The models the app recommends. `speed` is minutes of sound per minute on this
 * Mac: measured for Cohere 2 and Parakeet, scaled from the catalog otherwise.
 */
const KNOWN = {
  "cohere-transcribe-2.0-nano": { short: "Cohere Nano", speed: 67 },
  "cohere-transcribe-2.0": { short: "Cohere 2", speed: 20 },
  "parakeet-ultra": { short: "Parakeet Ultra", speed: 64 },
  "nemotron-3.5-asr-streaming-0.6b": { short: "Nemotron", speed: 40 },
};
export type KnownKey = keyof typeof KNOWN;

/** Best first for writing down recordings. */
const RECOMMENDED = Object.keys(KNOWN) as KnownKey[];
export const BEST: KnownKey = RECOMMENDED[0];

/** Downloaded like models, but nothing to write with. */
const HELPERS = ["speaker-model", "language-detector"];

/**
 * The part an id like `org/repo-gguf/name-Q8_0.gguf` shares with the short
 * `name`: the only way models are recognised.
 */
export const modelKey = (id: string): string =>
  id
    .split("/")
    .pop()!
    .replace(/\.gguf$/i, "")
    .replace(/-(Q\d\w*|BF16|F16|F32)$/i, "");

export const knownKey = (id: string): KnownKey | null => {
  const key = modelKey(id);
  return key in KNOWN ? (key as KnownKey) : null;
};

interface Model {
  id: string;
  name: string;
  is_downloaded: boolean;
  accuracy_score: number;
}

/** What is offered at once, and what waits behind "more". */
export const sortModels = <M extends Model>(models: M[]) => {
  const rank = ({ id }: M) => {
    const key = knownKey(id);
    return key ? RECOMMENDED.indexOf(key) : RECOMMENDED.length;
  };
  const ordered = models
    .filter((model) => !HELPERS.includes(model.id))
    .sort((a, b) => rank(a) - rank(b) || b.accuracy_score - a.accuracy_score);
  const offered = (model: M) =>
    model.is_downloaded || knownKey(model.id) !== null;
  return {
    main: ordered.filter(offered),
    more: ordered.filter((model) => !offered(model)),
  };
};

/** Which model is selected when the question comes up. */
export const preselect = (
  models: Model[],
  last: string | null,
  dictation: string,
): string | null => {
  const { main, more } = sortModels(models);
  const all = [...main, ...more];
  const loaded = main.filter((model) => model.is_downloaded);
  const chosen =
    all.find((model) => model.id === last) ??
    loaded.find((model) => knownKey(model.id)) ??
    loaded.find((model) => model.id === dictation) ??
    all[0];
  return chosen?.id ?? null;
};

export type Estimate =
  | { unit: "moment" }
  | { unit: "seconds"; seconds: number }
  | { unit: "minutes"; minutes: number }
  | { unit: "hours"; hours: number; minutes: number };

/** About how long writing takes; `null` if nothing is known about it. */
export const estimate = (
  id: string,
  lengthMs: number | null,
): Estimate | null => {
  const key = knownKey(id);
  if (!key || lengthMs === null) return null;
  const seconds = lengthMs / 1000 / KNOWN[key].speed;
  if (seconds < 8) return { unit: "moment" };
  if (seconds < 55) {
    return { unit: "seconds", seconds: Math.round(seconds / 10) * 10 };
  }
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return { unit: "minutes", minutes };
  const rounded = Math.round(minutes / 5) * 5;
  return {
    unit: "hours",
    hours: Math.floor(rounded / 60),
    minutes: rounded % 60,
  };
};

/** A name short enough for the toolbar; `null` if the model is unknown. */
export const shortName = (
  id: string | null,
  models: { id: string; name: string }[],
): string | null => {
  if (!id) return null;
  const key = knownKey(id);
  if (key) return KNOWN[key].short;
  return models.find((model) => model.id === id)?.name ?? modelKey(id);
};
