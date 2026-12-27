import { useImperativeHandle, useRef, type Ref } from "react";
import { useReading } from "../reading";
import { useReviewStore } from "../review/reviewStore";
import { useViewStore } from "../viewStore";
import type { useMarks } from "./useMarks";
import { STEPPING, type useScrolling } from "./useScrolling";
import { firstWhere, wordAt, type SpokenWord } from "./words";

/** Seconds heard around a word, so that nothing of it is clipped. */
const AROUND = 0.05;

/** What the keys of the window can do with the words; `false` if not now. */
export interface WordKeys {
  /** The left (-1) or right (1) arrow; `held` while the key repeats. */
  step: (side: -1 | 1, held: boolean) => boolean;
  /** An arrow key was let go. */
  release: () => void;
  /** Enter, pressed on `target`. */
  enter: (target: EventTarget | null) => boolean;
  /** Space: plays on from the marked word. */
  play: () => boolean;
}

/** Moving through the text word by word with the keyboard. */
export const useWordKeys = (
  ref: Ref<WordKeys>,
  marks: ReturnType<typeof useMarks>,
  scrolling: ReturnType<typeof useScrolling>,
  editing: boolean,
  /** Turns the word of this cue into a field; `null` while nothing may be. */
  edit: ((cue: number) => void) | null,
) => {
  const { cues, player } = useReading();
  const view = useViewStore((state) => state.view);
  const { scroller, follow, reveal, top } = scrolling;
  /** The word moved to while a key is held, still to be played. */
  const unheard = useRef<SpokenWord | null>(null);

  const sound = ({ start, end }: SpokenWord) => {
    if (player.missing) player.seek(start);
    else player.playPart(Math.max(0, start - AROUND), end + AROUND);
  };

  const show = (word: SpokenWord, smooth: boolean) => {
    const element = marks.elementOf(word.cue);
    follow(true);
    if (element) reveal(element, STEPPING, smooth);
  };

  const still = () => {
    player.stopPart();
    if (player.runsOn()) player.toggle();
  };

  const available = () =>
    cues !== null &&
    marks.words.length > 0 &&
    !editing &&
    useReviewStore.getState().run === null;

  /** The word being heard, or -1 if nothing was played yet. */
  const heard = () =>
    player.runsOn() || player.time() > AROUND
      ? Math.max(0, wordAt(marks.words, player.time()))
      : -1;

  useImperativeHandle(ref, () => ({
    step: (side, held) => {
      if (!available()) return false;
      const { words } = marks;
      // Playing on, it stops at the word being said.
      let at = player.runsOn() ? -1 : marks.markedIndex();
      if (at >= 0) {
        const element = marks.elementOf(words[at].cue);
        const mirrored =
          element !== undefined &&
          getComputedStyle(element).direction === "rtl";
        const by = mirrored ? -side : side;
        at = Math.min(Math.max(0, at + by), words.length - 1);
      } else {
        at = heard();
        if (at < 0) {
          // Else the first word on screen.
          const first = top.current ?? 0;
          at = firstWhere(words.length, (i) => words[i].start >= first - 0.001);
          at = Math.min(at, words.length - 1);
        }
      }
      const word = words[at];
      marks.setMarked(word.start);
      if (held) {
        still();
        unheard.current = word;
      } else {
        unheard.current = null;
        sound(word);
      }
      show(word, !held);
      // Enter then means the word, not a button that was clicked before.
      const focus = document.activeElement;
      if (focus !== scroller.current) {
        scroller.current?.focus({ preventScroll: true });
      }
      return true;
    },

    release: () => {
      const word = unheard.current;
      unheard.current = null;
      if (word && marks.markedIndex() >= 0) sound(word);
    },

    enter: (target) => {
      if (!edit || !available() || view === "subtitles") return false;
      // A button or a link does its own thing.
      const inText =
        target === document.body ||
        (target instanceof Element &&
          scroller.current!.contains(target) &&
          !target.closest("button, a"));
      if (!inText) return false;
      let at = marks.markedIndex();
      if (at < 0) at = heard();
      if (at < 0) return false;
      const word = marks.words[at];
      still();
      marks.setMarked(word.start);
      show(word, false);
      edit(word.cue);
      return true;
    },

    play: () => {
      const at = marks.markedIndex();
      if (!available() || at < 0 || player.runsOn()) return false;
      player.seek(marks.words[at].start);
      if (!player.runsOn()) player.toggle();
      return true;
    },
  }));
};
