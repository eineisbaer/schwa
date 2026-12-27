// Where on the upright strip a moment of the recording is, and back.

/** The part of the recording the strip shows, in seconds. */
export interface View {
  start: number;
  end: number;
}

/** As much of a passage as the strip needs. */
export interface Span {
  index: number;
  start: number;
  end: number;
  speaker: number | null;
}

/** Pixels within which the pointer goes to the start of a passage. */
const SNAP = 4;
/** The closest zoom, in seconds from top to bottom. */
export const MIN_SPAN = 10;

export const toY = (time: number, view: View, height: number): number =>
  ((time - view.start) / (view.end - view.start || 1)) * height;

export const toTime = (y: number, view: View, height: number): number =>
  view.start + (y / (height || 1)) * (view.end - view.start);

/** How many passages have started by `time`. */
const started = (passages: Span[], time: number): number => {
  let low = 0;
  let high = passages.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (passages[middle].start <= time) low = middle + 1;
    else high = middle;
  }
  return low;
};

/** The passage heard at `time`; `null` in a pause. */
export const passageAt = <P extends Span>(
  passages: P[],
  time: number,
): P | null => {
  const passage = passages[started(passages, time) - 1];
  return passage && time < passage.end ? passage : null;
};

/**
 * What the pointer at `y` means: where a click goes and the passage named for
 * it, which is always the one heard there.
 */
export const aimAt = <P extends Span>(
  passages: P[],
  view: View,
  height: number,
  y: number,
): { time: number; passage: P | null } => {
  const at = Math.min(Math.max(0, y), height);
  const time = toTime(at, view, height);
  const count = started(passages, time);
  const last = passages[count - 1];
  const next = passages[count];
  const under = last && time < last.end ? last : null;
  const near = (passage: P | undefined) =>
    passage && Math.abs(toY(passage.start, view, height) - at) <= SNAP
      ? { time: passage.start, passage }
      : null;
  return (
    near(under ?? undefined) ??
    near(next) ??
    (under ? null : near(last)) ?? { time, passage: under }
  );
};

/** The passage to go to with one step on (`by` 1) or back (-1). */
export const neighbour = <P extends Span>(
  passages: P[],
  time: number,
  by: 1 | -1,
): P | null =>
  // Just after a start, "back" means the passage before it.
  by > 0
    ? (passages[started(passages, time + 0.05)] ?? null)
    : (passages[started(passages, time - 1) - 1] ?? null);

/** A view of `span` seconds from `start`, kept inside the recording. */
const fit = (start: number, span: number, duration: number): View => {
  const length = Math.min(duration, Math.max(MIN_SPAN, span));
  const from = Math.min(Math.max(0, start), duration - length);
  return { start: from, end: from + length };
};

/** Makes the view `factor` times as long, with `anchor` staying in place. */
export const zoomAt = (
  view: View,
  anchor: number,
  factor: number,
  duration: number,
): View => {
  const span = view.end - view.start;
  const next = Math.min(duration, Math.max(MIN_SPAN, span * factor));
  return fit(anchor - ((anchor - view.start) / span) * next, next, duration);
};

export const pan = (view: View, by: number, duration: number): View =>
  fit(view.start + by, view.end - view.start, duration);

/**
 * The view after playback moved from `before` to `now`: it turns the page when
 * the line runs out of it, and goes to where a jump leads. Someone who scrolled
 * elsewhere is left there. Returns `view` itself if nothing changes.
 */
export const follow = (
  view: View,
  before: number,
  now: number,
  jumped: boolean,
  duration: number,
): View => {
  const span = view.end - view.start;
  const leaves = jumped
    ? now < view.start || now > view.end
    : before >= view.start && before <= view.end && now > view.end;
  return leaves && span < duration
    ? fit(now - span * 0.1, span, duration)
    : view;
};

const STEPS = [
  1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1200, 1800, 3600, 7200,
];

/** The round times to write beside the strip, at least `spacing` px apart. */
export const tickTimes = (
  view: View,
  height: number,
  spacing: number,
): number[] => {
  const span = view.end - view.start;
  if (span <= 0 || height <= 0) return [];
  const step =
    STEPS.find((seconds) => (seconds / span) * height >= spacing) ??
    Math.ceil((spacing / height) * span);
  const times: number[] = [];
  for (let t = Math.ceil(view.start / step) * step; t <= view.end; t += step) {
    times.push(t);
  }
  return times;
};

export interface Block {
  /** The first passage in it. */
  key: number;
  top: number;
  height: number;
  speaker: number | null;
}

/**
 * The blocks to draw. Passages lower than 2 px that follow each other closely
 * in one voice become one block.
 */
export const blocksIn = (
  passages: Span[],
  view: View,
  height: number,
): Block[] => {
  const blocks: Block[] = [];
  let open: Block | null = null;
  for (const { index, start, end, speaker } of passages) {
    if (end <= view.start || start >= view.end) continue;
    const top = Math.max(0, toY(start, view, height));
    const size = Math.min(height, toY(end, view, height)) - top;
    const tiny = size < 2;
    if (
      tiny &&
      open &&
      open.speaker === speaker &&
      top - (open.top + open.height) < 2
    ) {
      open.height = top + size - open.top;
      continue;
    }
    const block: Block = { key: index, top, height: size, speaker };
    blocks.push(block);
    open = tiny ? block : null;
  }
  return blocks;
};
