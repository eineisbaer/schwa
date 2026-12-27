/** What went wrong, as far as someone can do something about it. */
export type Failure =
  | "format"
  | "model"
  | "silent"
  | "empty"
  | "unreadable"
  | "unknown";

const KNOWN: [RegExp, Failure][] = [
  [/^ffmpeg-missing$/, "format"],
  [/^(model-missing$|Model not (downloaded|found))/, "model"],
  [/contains no speech/, "silent"],
  [/has no audio/, "empty"],
  [/^Failed to load audio/, "unreadable"],
];

export const failureOf = (error: string): Failure =>
  KNOWN.find(([pattern]) => pattern.test(error))?.[1] ?? "unknown";
