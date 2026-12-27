import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranscriptsStore } from "@/stores/transcriptsStore";
import { useReading } from "../reading";
import { useReviewStore } from "../review/reviewStore";
import { findHits } from "../search";
import { useViewStore } from "../viewStore";
import type { Editing } from "./PassageBlock";
import { FOLLOWING, FOUND, type useScrolling } from "./useScrolling";
import { indexAt, nearest, spokenWords, wordAt } from "./words";

/** How far off its word the position may be and still be at it. */
const AT_WORD = 0.1;

/** Sets a class on the words of these cues, and returns how to take it off. */
const mark = (
  byCue: Map<number, Element>,
  cues: Iterable<number>,
  name: string,
) => {
  const marked: Element[] = [];
  for (const cue of cues) {
    const element = byCue.get(cue);
    element?.classList.add(name);
    if (element) marked.push(element);
  }
  return () => marked.forEach((element) => element.classList.remove(name));
};

/**
 * Everything that is marked in the text and changes often: the spoken word,
 * the word the keys are at, the hovered passage, search hits and changed
 * words. It is set on the elements themselves, so that hours of text are not
 * rendered again for it.
 */
export const useMarks = (
  scrolling: ReturnType<typeof useScrolling>,
  editing: Editing | null,
  /** Whether all of the text is on the page yet. */
  whole: boolean,
) => {
  const { scroller, following, pressed, follow, reveal, top } = scrolling;
  const { passages, player, hits } = useReading();
  const { runsOn } = player;
  const view = useViewStore((state) => state.view);
  const query = useViewStore((state) => state.query);
  const hit = useViewStore((state) => state.hit);
  const changed = useViewStore((state) => state.changed);
  const target = useTranscriptsStore((state) => state.target);

  const words = useMemo(() => spokenWords(passages), [passages]);
  const byCue = useRef(new Map<number, Element>());
  /** Until then a click in the text moves nothing under the pointer. */
  const hold = useRef(0);
  const editingNow = useRef(editing);
  editingNow.current = editing;

  useLayoutEffect(() => {
    const spans = scroller.current?.querySelectorAll("[data-c]") ?? [];
    byCue.current = new Map(
      Array.from(spans, (span) => [Number(span.getAttribute("data-c")), span]),
    );
  }, [scroller, passages, editing, whole]);

  /**
   * The word the keys are at or that was clicked, by its start. It holds while
   * it plays on, and until the position is found somewhere else.
   */
  const marked = useRef<number | null>(null);
  const markedElement = useRef<Element>();
  /** Whether it played on since the last look, to notice where it stopped. */
  const ran = useRef(false);
  /** Shows the mark as it now stands. */
  const repaint = useRef<() => void>(() => {});

  const markedIndex = () =>
    marked.current === null || words.length === 0
      ? -1
      : indexAt(words, marked.current);

  const paint = () => {
    const word = words[markedIndex()];
    const element = word && byCue.current.get(word.cue);
    if (element !== markedElement.current) {
      markedElement.current?.classList.remove("tx-marked", "tx-kept");
      markedElement.current = element;
      // The mark is then the focus that is seen.
      scroller.current?.toggleAttribute("data-marked", element !== undefined);
    }
    const running = runsOn();
    element?.classList.toggle("tx-marked", !running);
    element?.classList.toggle("tx-kept", running);
  };

  /** The element of the word being said, or of the first one. */
  const spokenElement = () => {
    const word = words[Math.max(0, wordAt(words, player.time()))];
    return word && byCue.current.get(word.cue);
  };

  const mounted = useRef(false);
  const { listen } = player;
  useLayoutEffect(() => {
    let current: number | null = null;
    let word: Element | undefined;
    let passage: Element | null = null;
    let first = true;
    let at = -1;
    const show = () => {
      // Stopped at the marked word, that one counts as the one being said.
      const stepping = marked.current !== null && !runsOn();
      const next = stepping ? markedIndex() : at;
      const moved = next !== current;
      if (moved) {
        current = next;
        word?.classList.remove("tx-spoken");
        word = byCue.current.get(words[next]?.cue);
        word?.classList.add("tx-spoken");
        const block = word?.closest(".tx-passage") ?? null;
        if (block !== passage) {
          passage?.classList.remove("tx-heard");
          block?.classList.add("tx-heard");
          passage = block;
        }
      }
      paint();
      return { moved, stepping };
    };
    repaint.current = show;
    const stop = listen((time, jumped) => {
      // While going through, the place asked about stays in sight.
      const held = useReviewStore.getState().run !== null;
      const running = runsOn();
      const spot = words[markedIndex()];
      const left =
        spot !== undefined &&
        (time < spot.start - AT_WORD || time > spot.end + AT_WORD) &&
        (jumped || (ran.current && !running));
      if (held || left) marked.current = null;
      ran.current = running;
      at = wordAt(words, time);
      const { moved, stepping } = show();
      if (held) return;
      if (first) {
        first = false;
        // Where the recording was left; not again after an edit.
        if (!mounted.current && word && time > 0.5) reveal(word, FOLLOWING);
        // Not yet if that word is still to come onto the page.
        mounted.current ||= whole || word !== undefined;
      } else if (stepping) {
        // The keys bring their word into sight themselves.
      } else if (jumped) {
        follow(true);
        if (performance.now() < hold.current) return;
        if (word) reveal(word, FOLLOWING);
        else if (scroller.current) scroller.current.scrollTop = 0;
      } else if (
        moved &&
        word &&
        following.current &&
        !pressed.current &&
        !editingNow.current &&
        performance.now() >= hold.current
      ) {
        reveal(word, FOLLOWING, true);
      }
    });
    return () => {
      stop();
      repaint.current = () => {};
      word?.classList.remove("tx-spoken");
      passage?.classList.remove("tx-heard");
      markedElement.current?.classList.remove("tx-marked", "tx-kept");
      markedElement.current = undefined;
    };
  }, [
    listen,
    runsOn,
    words,
    editing,
    whole,
    reveal,
    follow,
    following,
    pressed,
    scroller,
  ]);

  // Another view shows the same place.
  const viewBefore = useRef(view);
  useLayoutEffect(() => {
    if (viewBefore.current === view) return;
    viewBefore.current = view;
    if (following.current && player.time() > 0.5) {
      const element = spokenElement();
      if (element) reveal(element, FOLLOWING);
    } else if (top.current !== null) {
      const word = words[Math.max(0, wordAt(words, top.current))];
      const element = word && byCue.current.get(word.cue);
      if (element) reveal(element, { within: 0, to: 0.02 });
    }
  }, [view, words]);

  useEffect(() => {
    let block: Element | undefined;
    const show = (hovered: number | null) => {
      block?.classList.remove("tx-hovered");
      block =
        hovered === null
          ? undefined
          : scroller.current?.getElementsByClassName("tx-passage")[hovered];
      block?.classList.add("tx-hovered");
    };
    show(useViewStore.getState().hovered);
    const stop = useViewStore.subscribe((state, before) => {
      if (state.hovered !== before.hovered) show(state.hovered);
    });
    return () => {
      stop();
      block?.classList.remove("tx-hovered");
    };
  }, [scroller, passages, whole]);

  useLayoutEffect(() => {
    const others = mark(
      byCue.current,
      hits.flatMap(({ cues }, i) => (i === hit ? [] : cues)),
      "tx-hit",
    );
    const now = mark(byCue.current, hits[hit]?.cues ?? [], "tx-hit-now");
    return () => {
      others();
      now();
    };
  }, [hits, hit, passages, editing, whole]);

  useLayoutEffect(
    () => mark(byCue.current, changed ?? [], "tx-changed"),
    [changed, passages, editing, whole],
  );

  // The place asked about while going through: its words, and the note that
  // accepting would write, behind the last of them.
  const looked = useReviewStore((state) => state.looked);
  useLayoutEffect(() => {
    if (!looked) return;
    // A word the style leaves out stands for the one before it.
    const shown = looked.cues.map((cue) => {
      let at = cue;
      while (at > 0 && !byCue.current.has(at)) at -= 1;
      return at;
    });
    const off = mark(byCue.current, shown, "tx-review");
    const last = byCue.current.get(shown[shown.length - 1]);
    if (looked.note) last?.setAttribute("data-note", looked.note);
    const element = byCue.current.get(shown[0]);
    if (element) reveal(element, FOUND);
    return () => {
      off();
      last?.removeAttribute("data-note");
    };
  }, [looked, passages, editing, whole, reveal]);

  /** Counts results opened from the list, also the same one again. */
  const [opened, setOpened] = useState(0);
  const found = useRef("");
  useEffect(() => {
    const cue = hits[hit]?.cues[0];
    const key = cue === undefined ? "" : `${opened} ${hit} ${query}`;
    if (key === found.current) return;
    const element = cue === undefined ? undefined : byCue.current.get(cue);
    // Kept open for a hit that is still to come onto the page.
    if (!element && !whole) return;
    found.current = key;
    if (!element) return;
    follow(false);
    reveal(element, FOUND);
  }, [hits, hit, query, opened, whole, follow, reveal]);

  useEffect(() => {
    if (!target) return;
    const at = nearest(findHits(passages, target.query), target.atMs);
    useViewStore.getState().search(target.query, at);
    useTranscriptsStore.getState().targetReached();
    setOpened((count) => count + 1);
  }, [target, passages]);

  /** Takes up following again. */
  const catchUp = () => {
    follow(true);
    const element = spokenElement();
    if (element) reveal(element, FOLLOWING, true);
  };

  return {
    /** The words shown, in order. */
    words,
    /** Which of them is marked, or -1. */
    markedIndex,
    /** Marks the word that starts at `start`, or none. */
    setMarked: (start: number | null) => {
      marked.current = start;
      repaint.current();
    },
    /** The word element of a cue. */
    elementOf: (cue: number) => byCue.current.get(cue),
    holdStill: () => {
      hold.current = performance.now() + 700;
    },
    catchUp,
  };
};
