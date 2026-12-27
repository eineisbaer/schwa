export const BARS = 7;

/** Below this a level is room noise. Speech sits around 0.65. */
const NOISE = 0.2;
const FULL = 0.85;
const STEPS = 8;

/** Follows a rising voice at once and lets it fall more gently. */
export const follow = (previous: number[], incoming: number[]) =>
  previous.map((old, i) => {
    const now = incoming[i] ?? 0;
    return old + (now - old) * (now > old ? 0.7 : 0.35);
  });

/** How far a bar stands out, 0 to 1, in whole steps. */
export const barHeight = (level: number) => {
  const share = Math.min(1, Math.max(0, (level - NOISE) / (FULL - NOISE)));
  return Math.round(share * STEPS) / STEPS;
};
