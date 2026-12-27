import {
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { LocateFixed } from "lucide-react";
import { Button } from "@/ui/Button";
import { useLocked } from "../edit/lock";
import { PlainText } from "../edit/PlainText";
import { useReading } from "../reading";
import { useReviewStore } from "../review/reviewStore";
import { SpeakersButton } from "../speakers/SpeakersButton";
import { useViewStore } from "../viewStore";
import { editsIn, PassageBlock, type Editing } from "./PassageBlock";
import { useMarks } from "./useMarks";
import { useScrolling } from "./useScrolling";
import { useWordKeys, type WordKeys } from "./useWordKeys";
import "./text.css";

const FIRST_SCREEN = 40;

/** The text itself: read, heard along with, searched and corrected here. */
export const TextView = forwardRef<WordKeys>((_, ref) => {
  const { t } = useTranslation();
  const { entry, cues, names, passages, player } = useReading();
  const locked = useLocked(entry.id);
  const view = useViewStore((state) => state.view);
  const scrolling = useScrolling(passages);
  const [editing, setEditing] = useState<Editing | null>(null);
  // Hours of text take a moment: the first screenful shows at once, the rest
  // right after it has been painted.
  const [whole, setWhole] = useState(passages.length <= 2 * FIRST_SCREEN);
  const marks = useMarks(scrolling, editing, whole);
  const { scroller, away, handlers } = scrolling;

  useEffect(() => {
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => setWhole(true));
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, []);
  useEffect(() => setEditing(null), [view]);
  const close = useCallback(() => setEditing(null), []);

  /** What to mark once the field of a word has closed. */
  const afterWord = useRef({ same: 0, removed: 0 });
  const editOneWord = (cue: number) => {
    // An answer would change the words under the field.
    useReviewStore.getState().stop();
    const { words } = marks;
    const at = words.findIndex((word) => word.cue === cue);
    afterWord.current = {
      same: words[at].start,
      // Removed, the next word is marked, at the very end the one before.
      removed: (words[at + 1] ?? words[at - 1] ?? words[at]).start,
    };
    setEditing({ word: cue });
  };
  useWordKeys(
    ref,
    marks,
    scrolling,
    editing !== null,
    locked ? null : editOneWord,
  );
  const setMarked = useRef(marks.setMarked);
  setMarked.current = marks.setMarked;
  const closeWord = useCallback((removed: boolean) => {
    setMarked.current(afterWord.current[removed ? "removed" : "same"]);
    setEditing(null);
  }, []);
  const wasEditing = useRef(false);
  useEffect(() => {
    if (editing) wasEditing.current = true;
    else if (wasEditing.current && document.activeElement === document.body) {
      scroller.current?.focus({ preventScroll: true });
    }
  }, [editing, scroller]);

  /** The word of the last single click: a double click means that one. */
  const clicked = useRef<number | null>(null);
  /** The sentence the pointer was last on, by its first cue. */
  const pointed = useRef<number | null>(null);
  /** A click that only left the editor does nothing else. */
  const leaving = useRef(false);

  const edit = (first: number, cue: number | null) => {
    if (locked) return;
    if (player.playing) player.toggle();
    useReviewStore.getState().stop();
    marks.setMarked(null);
    setEditing({ first, cue });
  };

  const playFrom = (time: number) => {
    marks.holdStill();
    player.seek(time);
    if (!player.playing && !player.missing) player.toggle();
  };

  /** The sentence the pencil of a passage would open. */
  const aimedAt = (block: Element) => {
    const sentences = Array.from(block.querySelectorAll("[data-s]"));
    return (
      sentences.find(
        (s) => Number(s.getAttribute("data-s")) === pointed.current,
      ) ??
      block.querySelector(".tx-spoken")?.closest("[data-s]") ??
      sentences[0]
    );
  };
  const aim = (target: EventTarget, on: boolean) => {
    const pencil = (target as Element).closest("[data-pencil]");
    const block = pencil?.closest(".tx-passage");
    if (block) aimedAt(block)?.classList.toggle("tx-aim", on);
  };

  const handleClick = (event: MouseEvent) => {
    const target = event.target as Element;
    const word = target.closest("[data-c]");
    const cue = word ? Number(word.getAttribute("data-c")) : null;
    if (event.detail === 1) clicked.current = cue;
    const left = leaving.current;
    leaving.current = false;
    if (left || target.closest("[data-editor]")) return;
    const block = target.closest(".tx-passage");
    if (!block) return;
    const play = target.closest("[data-play]");
    if (play) {
      playFrom(Number(play.getAttribute("data-play")));
    } else if (target.closest("[data-pencil]")) {
      const sentence = aimedAt(block);
      sentence?.classList.remove("tx-aim");
      if (sentence) edit(Number(sentence.getAttribute("data-s")), null);
    } else if (
      cue !== null &&
      cues &&
      event.detail === 1 &&
      !event.shiftKey &&
      getSelection()?.isCollapsed !== false
    ) {
      const start = cues.items[cue].start_ms / 1000;
      marks.setMarked(start);
      playFrom(start);
    }
  };

  const handleDoubleClick = (event: MouseEvent) => {
    const target = event.target as Element;
    if (target.closest("[data-editor]") || !target.closest("[data-c]")) return;
    const cue =
      clicked.current ??
      Number(target.closest("[data-c]")!.getAttribute("data-c"));
    const sentence = marks.elementOf(cue)?.closest("[data-s]");
    if (!sentence) return;
    getSelection()?.removeAllRanges();
    edit(Number(sentence.getAttribute("data-s")), cue);
  };

  const handlePointerOver = (event: PointerEvent) => {
    const target = event.target as Element;
    const sentence = target.closest("[data-s]");
    if (sentence) pointed.current = Number(sentence.getAttribute("data-s"));
    const block = target.closest(".tx-passage");
    const blocks = scroller.current!.getElementsByClassName("tx-passage");
    const index = block ? Array.prototype.indexOf.call(blocks, block) : null;
    const { hovered, hover } = useViewStore.getState();
    if (hovered !== index) hover(index);
    aim(event.target, true);
  };

  // Not made anew for a change of the player, which is one per arrow key.
  const blocks = useMemo(
    () =>
      (whole ? passages : passages.slice(0, FIRST_SCREEN)).map((passage) => (
        <PassageBlock
          key={`${passage.start}-${passage.end}`}
          passage={passage}
          editing={editing && editsIn(editing, passage) ? editing : null}
          onClose={close}
          onWordClose={closeWord}
        />
      )),
    [passages, whole, editing, close, closeWord],
  );

  const reviewing = useReviewStore((state) => state.run !== null);
  const separate = view === "talk" && cues !== null && names.length === 0;

  return (
    <div className="relative h-full">
      <div
        ref={scroller}
        role="region"
        aria-label={t("text.label")}
        tabIndex={0}
        data-locked={locked || undefined}
        className="tx-scroll h-full overflow-y-auto overscroll-contain text-[17px] leading-7 select-text"
        {...handlers}
        onPointerDown={(event) => {
          leaving.current = editing !== null;
          handlers.onPointerDown(event);
        }}
      >
        <div
          className="tx-column"
          // Without names there are no turns, so it reads as paragraphs.
          data-view={separate ? "passages" : view}
          onClick={handleClick}
          onDoubleClick={handleDoubleClick}
          onPointerOver={handlePointerOver}
          onPointerOut={(event) => aim(event.target, false)}
          onPointerLeave={() => useViewStore.getState().hover(null)}
          onFocus={(event) => aim(event.target, true)}
          onBlur={(event) => aim(event.target, false)}
        >
          {separate && (
            <div className="tx-separate">
              <span>{t("text.notSeparated")}</span>
              <SpeakersButton />
            </div>
          )}
          {cues ? (
            blocks
          ) : (
            <div className="tx-plain">
              <PlainText />
            </div>
          )}
        </div>
        {cues && <div aria-hidden className="h-2/5" />}
      </div>
      {away && cues && !reviewing && (
        <Button
          icon={LocateFixed}
          onClick={marks.catchUp}
          className="absolute bottom-4 left-1/2 -translate-x-1/2 shadow-[0_6px_18px_rgb(0_0_0/0.22)] motion-safe:animate-fade"
        >
          {t("text.follow")}
        </Button>
      )}
    </div>
  );
});
TextView.displayName = "TextView";
