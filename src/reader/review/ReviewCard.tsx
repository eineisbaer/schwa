import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type MouseEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Play, Turtle } from "lucide-react";
import { formatDuration } from "@/shell/duration";
import { Button } from "@/ui/Button";
import { useReading } from "../reading";
import { unmarked } from "../transcript";
import type { Place, Step } from "./places";
import { sameSuggestion, useReviewStore, type Run } from "./reviewStore";

/** Seconds heard before and after a place. */
const BEFORE = 1.5;
const AFTER = 1;
const SLOW = 0.6;
/** How long the summary stays. */
const SUMMARY_MS = 6000;

const PANEL =
  "mx-4 mb-3 max-w-[660px] shrink-0 rounded-panel border border-line bg-side p-4 text-[13px] leading-[18px] shadow-[0_6px_18px_rgb(0_0_0/0.12)] motion-safe:animate-fade";

/** As the keys are labelled on a Mac, in every language. */
const KEYS = { escape: "esc", enter: "↩", back: "⌫", right: "→" };

/** A key, shown on the button it does the same as. */
const Key = ({ children }: { children: string }) => (
  <kbd
    aria-hidden
    className="ms-0.5 rounded-chip border border-current px-1 font-sans text-[11px] leading-4 font-normal opacity-70"
  >
    {children}
  </kbd>
);

/** WebKit passes over buttons without a tab index. */
const tabbed: ButtonHTMLAttributes<HTMLButtonElement> = { tabIndex: 0 };

const pressable = (target: EventTarget | null) =>
  target instanceof Element && target.closest("button, a, [type=checkbox]");

// A click leaves the keys with the card: Enter stays "yes". Only who tabbed to
// a button presses it with them.
const keepFocus = (event: MouseEvent) => {
  if (pressable(event.target)) event.preventDefault();
};

/**
 * The keys of going through, ahead of those of the reader. `answer` returns
 * whether it took the key.
 */
const useCardKeys = (answer: (event: KeyboardEvent) => boolean) => {
  const latest = useRef(answer);
  latest.current = answer;
  useEffect(() => {
    const handleKeys = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (document.querySelector("[role=dialog], [role=menu]")) return;
      const reader = document.querySelector<HTMLElement>("[data-reader]");
      if (!reader?.offsetParent) return;
      const target = event.target as Element;
      // Somebody types elsewhere: the search, a title, a sentence.
      if (
        target.closest?.(
          "input:not([type=checkbox]), textarea, [contenteditable]",
        ) &&
        !target.closest("[data-review]")
      ) {
        return;
      }
      if (!latest.current(event)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("keydown", handleKeys, true);
    return () => document.removeEventListener("keydown", handleKeys, true);
  }, []);
};

/** A few words around a place, the name itself set apart. */
const Around = ({ place }: { place: Place }) => {
  const { cues } = useReading();
  const first = place.cues[0];
  const last = place.cues[place.cues.length - 1];
  const words = (from: number, to: number) =>
    unmarked(
      cues!.items
        .slice(Math.max(0, from), to)
        .map((cue) => cue.text)
        .join(" "),
    );
  return (
    <span dir="auto" className="min-w-0 truncate">
      {words(first - 3, first)}{" "}
      <strong className="font-semibold">{words(first, last + 1)}</strong>{" "}
      {words(last + 1, last + 4)}
    </span>
  );
};

const Question = ({ run, step }: { run: Run; step: Step }) => {
  const { t } = useTranslation();
  const { player } = useReading();
  const { accept, reject, later, back, stop, look } = useReviewStore.getState();
  const id = useId();
  const card = useRef<HTMLElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const { places } = step;
  const named = step.kind === "name";
  // What it is about: "laughter", "drawn", "unclear".
  const what = step.kind === "sound" ? step.text : step.kind;
  const [note, setNote] = useState(() =>
    named ? "" : t(`review.notes.${what}`),
  );
  /** The places of a name that are none, by their second. */
  const [left, setLeft] = useState<number[]>([]);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(0);
  const place = places[Math.min(shown, places.length - 1)];
  const { playPart, stopPart } = player;

  const play = (of: Place, rate?: number, onEnd?: () => void) => {
    const { start_ms, end_ms } = of.suggestion;
    playPart(start_ms / 1000 - BEFORE, end_ms / 1000 + AFTER, rate, onEnd);
  };
  const show = (index: number) => {
    setShown(index);
    play(places[index]);
  };
  /** One after the other, from `index` on. */
  const playOn = (index: number) => {
    setShown(index);
    const more = index + 1 < places.length;
    play(places[index], 1, more ? () => playOn(index + 1) : undefined);
  };

  // Each question is heard at once; going on stops the sound.
  useEffect(() => {
    card.current?.focus({ preventScroll: true });
    play(places[0]);
    return stopPart;
  }, []);

  const marked = place.cues.join();
  const written = named ? null : `(${note.trim()})`;
  useEffect(() => {
    look({ cues: marked.split(",").map(Number), note: written });
  }, [look, marked, written]);

  const chosen = places.filter(
    ({ suggestion }) => !left.includes(suggestion.start_ms),
  );
  const yes = () => {
    if (named) {
      const others = places.filter((one) => !chosen.includes(one));
      accept(chosen, others, "");
    } else if (note.trim()) {
      accept(places, [], note.trim());
    }
  };

  useCardKeys((event) => {
    const typing = event.target === field.current;
    if (event.metaKey || event.ctrlKey) {
      // In the note field it takes back the typing.
      const undo = event.key.toLowerCase() === "z" && !event.shiftKey;
      return !typing && undo && back();
    }
    if (event.altKey) return false;
    const answer = (action: () => void) => {
      // A key held down decides only once.
      if (!event.repeat) action();
      return true;
    };
    switch (event.key) {
      case "Escape":
        return answer(stop);
      case "Enter":
        // A button that has the focus does its own thing.
        return !pressable(event.target) && answer(yes);
      case "Backspace":
        return !typing && answer(() => reject(places));
      case "ArrowRight":
        return !typing && answer(() => later(places));
      case " ":
        if (typing || pressable(event.target)) return false;
        return answer(() => play(place, event.shiftKey ? SLOW : 1));
      default:
        // Typing anywhere writes the note: the key then lands in the field.
        if (!typing && event.key.length === 1) field.current?.select();
        return false;
    }
  });

  const at = run.queue.slice(0, run.index).flat().length + 1;
  const total = run.queue.flat().length;

  return (
    <section
      ref={card}
      data-review
      tabIndex={-1}
      onMouseDown={keepFocus}
      aria-label={t("review.label")}
      // It only holds the keys; a ring around it would look like a choice.
      className={`${PANEL} flex max-h-[75%] flex-col outline-none`}
    >
      <div className="flex shrink-0 items-start gap-3">
        <div className="min-w-0 flex-1" aria-live="polite">
          <p className="text-quiet tabular-nums">
            {t("review.progress", { at, total })}
          </p>
          <h2 id={id} className="text-[17px] leading-6 font-semibold">
            {t(`review.question.${what}`, {
              name: step.text,
              word: step.text,
            })}
          </h2>
        </div>
        <Button {...tabbed} look="quiet" onClick={stop}>
          {t("review.close")}
          <Key>{KEYS.escape}</Key>
        </Button>
      </div>

      {named ? (
        <div className="mt-1 flex flex-wrap items-center gap-x-3">
          <p className="text-quiet">{t("review.nameHelp")}</p>
          {places.length > 1 && (
            <Button
              {...tabbed}
              look="quiet"
              aria-expanded={open}
              onClick={() => {
                setOpen(!open);
                if (open) stopPart();
                else playOn(1);
              }}
              className="-mx-2 h-7 text-accent"
            >
              {t("review.more", { count: places.length - 1 })}
              <ChevronDown
                aria-hidden
                size={14}
                className={open ? "rotate-180" : ""}
              />
            </Button>
          )}
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
          <label htmlFor={`${id}-note`}>{t("review.noteLabel")}</label>
          <input
            ref={field}
            id={`${id}-note`}
            value={note}
            onChange={({ target }) => setNote(target.value)}
            aria-describedby={`${id}-help`}
            autoComplete="off"
            dir="auto"
            className="h-7 w-64 max-w-full rounded-control border border-line bg-ground px-2 select-text"
          />
          <span id={`${id}-help`} className="text-quiet">
            {t("review.noteHelp")}
          </span>
        </div>
      )}

      {named && open && places.length > 1 && (
        // The list gives way, so the answers below stay in sight.
        <div className="mt-1 flex min-h-0 flex-col">
          <p className="text-quiet">{t("review.placesHelp")}</p>
          <ul className="mt-1 max-h-32 min-h-0 overflow-y-auto overscroll-contain">
            {places.map((one, index) => {
              const second = one.suggestion.start_ms;
              const time = formatDuration(second / 1000);
              return (
                <li
                  key={second}
                  className={`flex items-center gap-2 rounded-chip px-1.5 ${index === shown ? "bg-fill-strong" : ""}`}
                >
                  <input
                    type="checkbox"
                    tabIndex={0}
                    checked={!left.includes(second)}
                    aria-label={t("review.mark", { time })}
                    onChange={() =>
                      setLeft((old) =>
                        old.includes(second)
                          ? old.filter((other) => other !== second)
                          : [...old, second],
                      )
                    }
                    className="size-4 shrink-0 accent-[var(--color-accent)]"
                  />
                  <button
                    type="button"
                    tabIndex={0}
                    onClick={() => show(index)}
                    aria-label={t("review.playPlace", { time })}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-chip py-1 text-start hover:bg-fill"
                  >
                    <Play aria-hidden size={12} className="shrink-0" />
                    <span className="w-12 shrink-0 text-quiet tabular-nums">
                      {time}
                    </span>
                    <Around place={one} />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="mt-3 flex shrink-0 flex-wrap items-center gap-2">
        <Button
          {...tabbed}
          icon={Play}
          aria-keyshortcuts="Space"
          onClick={() => play(place)}
        >
          {t("review.again")}
          <Key>{t("review.keys.space")}</Key>
        </Button>
        <Button
          {...tabbed}
          icon={Turtle}
          aria-keyshortcuts="Shift+Space"
          onClick={() => play(place, SLOW)}
        >
          {t("review.slow")}
          <Key>{t("review.keys.slow")}</Key>
        </Button>
        <span className="ms-auto flex flex-wrap justify-end gap-2">
          <Button
            {...tabbed}
            look="quiet"
            aria-keyshortcuts="ArrowRight"
            onClick={() => later(places)}
          >
            {t("review.later")}
            <Key>{KEYS.right}</Key>
          </Button>
          <Button
            {...tabbed}
            aria-keyshortcuts="Backspace"
            onClick={() => reject(places)}
          >
            {t("review.reject")}
            <Key>{KEYS.back}</Key>
          </Button>
          <Button
            {...tabbed}
            look="main"
            aria-keyshortcuts="Enter"
            disabled={!named && !note.trim()}
            onClick={yes}
          >
            {t("review.accept")}
            <Key>{KEYS.enter}</Key>
          </Button>
        </span>
      </div>
    </section>
  );
};

/** What came of it, and then the card goes. */
const Summary = ({ run }: { run: Run }) => {
  const { t } = useTranslation();
  const { back, stop } = useReviewStore.getState();
  const sum = (count: (answer: Run["answers"][number]) => number) =>
    run.answers.reduce((total, answer) => total + count(answer), 0);

  useEffect(() => {
    const timer = setTimeout(stop, SUMMARY_MS);
    return () => clearTimeout(timer);
  }, [stop]);

  useCardKeys((event) => {
    if (event.metaKey || event.ctrlKey) {
      return event.key.toLowerCase() === "z" && !event.shiftKey && back();
    }
    if (event.key !== "Escape" && event.key !== "Enter") return false;
    stop();
    return true;
  });

  return (
    <section
      data-review
      aria-label={t("review.label")}
      className={`${PANEL} flex items-center gap-3`}
    >
      <div role="status" className="min-w-0 flex-1">
        <p className="text-[17px] leading-6 font-semibold">
          {t("review.done")}
        </p>
        <p className="text-quiet tabular-nums">
          {t("review.summary", {
            accepted: sum((answer) => answer.accepted),
            rejected: sum((answer) => answer.rejected.length),
            later: sum((answer) => answer.later),
          })}
        </p>
      </div>
      <Button {...tabbed} onClick={stop}>
        {t("review.finish")}
        <Key>{KEYS.enter}</Key>
      </Button>
    </section>
  );
};

/** The card at the bottom of the text, while going through. */
export const ReviewCard = () => {
  const { steps } = useReading();
  const run = useReviewStore((state) => state.run);
  const wanted = run && !run.done ? run.queue[run.index] : undefined;
  // The question as the text stands now: without places edited away.
  const step = wanted
    ? steps
        .map((step) => ({
          ...step,
          places: step.places.filter(({ suggestion }) =>
            wanted.some((other) => sameSuggestion(suggestion, other)),
          ),
        }))
        .find(({ places }) => places.length > 0)
    : undefined;
  const gone = wanted !== undefined && !step;

  useEffect(() => {
    if (gone) useReviewStore.getState().later([]);
  }, [gone, run?.index]);

  if (!run) return null;
  if (run.done) return <Summary run={run} />;
  return step ? <Question key={run.index} run={run} step={step} /> : null;
};
