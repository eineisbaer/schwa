import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type WheelEvent,
} from "react";
import { prefersReducedMotion } from "@/lib/utils/motion";
import type { Passage } from "../transcript";
import { useViewStore } from "../viewStore";
import { firstWhere } from "./words";

const SCROLL_KEYS = [
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
];
const GLIDE = 180;

/** Where in the height of the column something should be. */
interface Place {
  /** Left alone while it stands between the top and here. */
  within: number;
  /** Where it goes otherwise. */
  to: number;
}

export const FOLLOWING: Place = { within: 0.33, to: 0.2 };
export const FOUND: Place = { within: 0.7, to: 0.3 };
export const STEPPING: Place = { within: 0.85, to: 0.4 };

/**
 * The scrolling of the text: it follows the voice until the person scrolls
 * themselves, and reports which seconds are on screen.
 */
export const useScrolling = (passages: Passage[]) => {
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [away, setAway] = useState(false);
  /** The pointer is down, perhaps selecting text. */
  const pressed = useRef(false);
  const glide = useRef(0);
  const report = useRef(0);
  /** The first second on screen, to stay there when the view changes. */
  const top = useRef<number | null>(null);
  const shown = useRef(passages);
  shown.current = passages;

  const follow = useCallback((on: boolean) => {
    following.current = on;
    setAway(!on);
  }, []);

  const reveal = useCallback(
    (element: Element, { within, to }: Place, smooth = false) => {
      const box = scroller.current;
      if (!box) return;
      const offset =
        element.getBoundingClientRect().top - box.getBoundingClientRect().top;
      cancelAnimationFrame(glide.current);
      // A notice may stick to the top and cover what stands there.
      const cover =
        box.querySelector<HTMLElement>(".tx-separate")?.offsetHeight;
      if (offset >= 8 + (cover ?? 0) && offset <= box.clientHeight * within) {
        return;
      }
      const from = box.scrollTop;
      const distance = offset - box.clientHeight * to;
      if (!smooth || prefersReducedMotion()) {
        box.scrollTop = from + distance;
        return;
      }
      let start: number | null = null;
      const step = (now: number) => {
        start ??= now;
        const part = Math.min(1, (now - start) / GLIDE);
        box.scrollTop = from + distance * (1 - (1 - part) ** 3);
        if (part < 1) glide.current = requestAnimationFrame(step);
      };
      glide.current = requestAnimationFrame(step);
    },
    [],
  );

  const measure = useCallback(() => {
    report.current = 0;
    const box = scroller.current;
    if (!box) return;
    const all = shown.current;
    const blocks = box.getElementsByClassName("tx-passage");
    const { top: start, bottom: end } = box.getBoundingClientRect();
    const count = Math.min(all.length, blocks.length);
    const first = firstWhere(
      count,
      (i) => blocks[i].getBoundingClientRect().bottom > start,
    );
    const last =
      firstWhere(count, (i) => blocks[i].getBoundingClientRect().top >= end) -
      1;
    const store = useViewStore.getState();
    if (first > last) {
      store.setVisible(null);
      return;
    }
    const wordOnScreen = (passage: number, fromEnd: boolean) => {
      const spans = blocks[passage].querySelectorAll("[data-c]");
      const words = all[passage].sentences.flatMap(({ words }) => words);
      const i = firstWhere(spans.length, (at) => {
        const rect = spans[at].getBoundingClientRect();
        return fromEnd ? rect.top >= end : rect.bottom > start;
      });
      const span = spans[fromEnd ? i - 1 : i];
      return words.find(
        (word) => word.cue === Number(span?.getAttribute("data-c")),
      );
    };
    const from = wordOnScreen(first, false)?.start ?? all[first].start;
    const until = wordOnScreen(last, true)?.end ?? all[last].end;
    top.current = from;
    if (store.visible?.[0] === from && store.visible[1] === until) return;
    store.setVisible([from, until]);
  }, []);

  /** Once per frame at most. */
  const measureSoon = useCallback(() => {
    report.current ||= requestAnimationFrame(measure);
  }, [measure]);

  useEffect(() => {
    measureSoon();
  }, [passages, measureSoon]);

  useEffect(() => {
    const observer = new ResizeObserver(measureSoon);
    if (scroller.current) observer.observe(scroller.current);
    const release = () => {
      pressed.current = false;
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      observer.disconnect();
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      cancelAnimationFrame(glide.current);
      cancelAnimationFrame(report.current);
      report.current = 0;
      useViewStore.getState().setVisible(null);
    };
  }, [measureSoon]);

  const scrolled = () => {
    cancelAnimationFrame(glide.current);
    const box = scroller.current;
    if (box && box.scrollHeight > box.clientHeight) follow(false);
  };

  const handlers = {
    onScroll: measureSoon,
    onWheel: (event: WheelEvent) => {
      if (event.deltaY !== 0) scrolled();
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (
        event.target === scroller.current &&
        SCROLL_KEYS.includes(event.key)
      ) {
        scrolled();
      }
    },
    onPointerDown: (event: PointerEvent) => {
      pressed.current = true;
      // On the scroll bar, which lies outside of the content.
      const box = scroller.current!;
      const x =
        event.clientX - box.getBoundingClientRect().left - box.clientLeft;
      if (event.target === box && (x < 0 || x > box.clientWidth)) scrolled();
    },
  };

  return { scroller, following, pressed, away, follow, reveal, top, handlers };
};
