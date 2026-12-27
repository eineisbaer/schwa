import { useEffect, type RefObject } from "react";
import { useDocumentStore } from "./documentStore";
import type { WordKeys } from "./text/useWordKeys";
import type { Passage } from "./transcript";
import type { Playback } from "./usePlayback";

const typesText = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest(
    "input:not([type=range]), textarea, select, [contenteditable]",
  );

/** Goes to the sentence before or after the one being heard. */
const stepSentence = (player: Playback, passages: Passage[], by: number) => {
  const starts = passages.flatMap(({ sentences }) =>
    sentences.map(({ start }) => start),
  );
  // Just after a start, "back" means the sentence before it.
  const now = player.time() + (by < 0 ? -1 : 0.05);
  const next =
    by > 0
      ? starts.find((start) => start > now)
      : [...starts].reverse().find((start) => start < now);
  player.seek(next ?? (by > 0 ? player.time() : 0));
};

/** Keys that work anywhere in the window, as in any player. */
export const useReaderKeys = (
  player: Playback,
  passages: Passage[],
  words: RefObject<WordKeys>,
) => {
  useEffect(() => {
    const handleKeys = (event: KeyboardEvent) => {
      if (event.defaultPrevented || typesText(event.target)) return;
      if (document.querySelector("[role=dialog], [role=menu]")) return;
      // Behind the settings the reader is still there, but hidden.
      const reader = document.querySelector<HTMLElement>("[data-reader]");
      if (!reader?.offsetParent) return;
      if (event.metaKey || event.ctrlKey) {
        if (event.key.toLowerCase() !== "z") return;
        event.preventDefault();
        const { undo, redo } = useDocumentStore.getState();
        void (event.shiftKey ? redo() : undo());
        return;
      }
      const onControl =
        event.target instanceof Element && event.target.closest("button, a");
      if (event.key === " " && !onControl) {
        event.preventDefault();
        if (!words.current?.play()) player.toggle();
      } else if (event.key === "Enter") {
        if (!event.repeat && words.current?.enter(event.target)) {
          event.preventDefault();
        }
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        const by = event.key === "ArrowLeft" ? -1 : 1;
        event.preventDefault();
        // Without words, a plain arrow jumps as Alt does.
        if (!event.shiftKey && !event.altKey) {
          if (words.current?.step(by, event.repeat)) return;
        }
        // A word or a suggestion that is playing does not turn into playing on.
        player.stopPart();
        if (event.shiftKey) stepSentence(player, passages, by);
        else player.seek(player.time() + by * 5);
      }
    };
    const handleRelease = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        words.current?.release();
      }
    };
    document.addEventListener("keydown", handleKeys);
    document.addEventListener("keyup", handleRelease);
    return () => {
      document.removeEventListener("keydown", handleKeys);
      document.removeEventListener("keyup", handleRelease);
    };
  }, [player, passages, words]);
};
