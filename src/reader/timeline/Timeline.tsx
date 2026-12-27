import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { Minus, Plus } from "lucide-react";
import { formatDuration } from "@/shell/duration";
import { Button, IconButton } from "@/ui/Button";
import { useReading } from "../reading";
import type { Passage } from "../transcript";
import { useViewStore } from "../viewStore";
import { Card } from "./Card";
import {
  aimAt,
  blocksIn,
  follow,
  MIN_SPAN,
  neighbour,
  pan,
  passageAt,
  tickTimes,
  toTime,
  toY,
  zoomAt,
  type View,
} from "./geometry";

const TICK_SPACING = 48;

const voiceColor = (speaker: number | null) =>
  speaker === null
    ? "var(--color-voice-none)"
    : `var(--color-voice-${speaker % 6})`;

/** The whole recording from top to bottom, a block for each passage. */
export const Timeline = () => {
  const { t } = useTranslation();
  const { entry, passages, hits, player, labelOf } = useReading();
  const { duration, listen, time, seek } = player;
  const hovered = useViewStore((state) => state.hovered);
  const hover = useViewStore((state) => state.hover);
  const visible = useViewStore((state) => state.visible);
  const hit = useViewStore((state) => state.hit);

  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const before = useRef(time());
  const [height, setHeight] = useState(0);
  /** Where the pointer is, from the top of the strip. */
  const [pointer, setPointer] = useState<number | null>(null);
  const [heard, setHeard] = useState<number | null>(null);
  const [zoomed, setZoomed] = useState<(View & { id: number }) | null>(null);

  const id = entry.id;
  const part = zoomed?.id === id ? zoomed : null;
  const view = useMemo(
    () => part ?? { start: 0, end: duration },
    [part, duration],
  );
  const span = view.end - view.start;

  const changeView = useCallback(
    (change: (from: View) => View) =>
      setZoomed((old) => {
        const from = old?.id === id ? old : { start: 0, end: duration };
        const next = change(from);
        if (next === from) return old;
        return next.end - next.start < duration - 0.01 ? { ...next, id } : null;
      }),
    [id, duration],
  );

  useEffect(() => {
    const observer = new ResizeObserver(() =>
      setHeight(bar.current!.clientHeight),
    );
    observer.observe(bar.current!);
    return () => observer.disconnect();
  }, []);

  // Playback moves the line without rendering anything.
  useEffect(() => {
    let said = "";
    return listen((now, jumped) => {
      const was = before.current;
      before.current = now;
      line.current!.style.transform = `translateY(${toY(now, view, height) - 1}px)`;
      line.current!.hidden = now < view.start || now > view.end;
      const passage = passageAt(passages, now);
      setHeard(passage?.index ?? null);
      const speaker = passage?.speaker ?? null;
      const text = t(
        speaker === null ? "timeline.value" : "timeline.valueVoice",
        {
          time: formatDuration(now),
          total: formatDuration(duration),
          name: speaker === null ? "" : labelOf(speaker),
        },
      );
      if (text !== said) {
        said = text;
        bar.current!.setAttribute("aria-valuenow", String(Math.floor(now)));
        bar.current!.setAttribute("aria-valuetext", text);
      }
      if (dragging.current) return;
      const next = follow(view, was, now, jumped, duration);
      if (next !== view) changeView(() => next);
    });
  }, [listen, view, height, passages, duration, labelOf, t, changeView]);

  // Pinching and Cmd-scrolling zoom around the pointer, scrolling moves along.
  useEffect(() => {
    const element = root.current!;
    /** The scale of the pinch at its last step. */
    let pinch: number | null = null;
    const zoom = (clientY: number, factor: number) => {
      const box = bar.current!.getBoundingClientRect();
      changeView((from) =>
        zoomAt(
          from,
          toTime(
            Math.min(Math.max(0, clientY - box.top), box.height),
            from,
            box.height,
          ),
          factor,
          duration,
        ),
      );
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const by = Math.min(Math.max(-40, event.deltaY), 40);
        if (pinch === null) zoom(event.clientY, Math.exp(by * 0.01));
        return;
      }
      const share = event.deltaY / (bar.current!.clientHeight || 1);
      changeView((from) =>
        pan(from, share * (from.end - from.start), duration),
      );
    };
    // How WebKit reports a pinch on the trackpad.
    const onPinch = (event: Event) => {
      event.preventDefault();
      const { scale, clientY } = event as Event & {
        scale: number;
        clientY: number;
      };
      if (event.type === "gesturechange" && pinch !== null) {
        zoom(clientY, pinch / scale);
      }
      pinch = event.type === "gestureend" ? null : scale;
    };
    const pinches = ["gesturestart", "gesturechange", "gestureend"];
    element.addEventListener("wheel", onWheel, { passive: false });
    pinches.forEach((type) => element.addEventListener(type, onPinch));
    return () => {
      element.removeEventListener("wheel", onWheel);
      pinches.forEach((type) => element.removeEventListener(type, onPinch));
    };
  }, [changeView, duration]);

  const aim =
    pointer === null || height === 0
      ? null
      : aimAt(passages, view, height, pointer);
  const aimed = aim?.passage?.index ?? null;
  useEffect(() => {
    if (aimed === null) return;
    hover(aimed);
    return () => hover(null);
  }, [aimed, hover]);

  /** Follows the pointer and, while it is held down, plays from there. */
  const point = (event: PointerEvent) => {
    const y = event.clientY - bar.current!.getBoundingClientRect().top;
    setPointer(y);
    if (dragging.current) seek(aimAt(passages, view, height, y).time);
  };

  const release = (event: PointerEvent) => {
    dragging.current = false;
    const box = bar.current!.getBoundingClientRect();
    const inside =
      event.clientX >= box.left &&
      event.clientX <= box.right &&
      event.clientY >= box.top &&
      event.clientY <= box.bottom;
    if (!inside) setPointer(null);
  };

  /** Zooms by a button or a key: around the playback line if it is in sight. */
  const zoomBy = (factor: number) => {
    const now = time();
    const anchor =
      now >= view.start && now <= view.end ? now : view.start + span / 2;
    changeView((from) => zoomAt(from, anchor, factor, duration));
  };
  const showAll = () => {
    setZoomed(null);
    bar.current!.focus({ preventScroll: true });
  };

  const handleKeys = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const now = time();
    const keys: Record<string, () => void> = {
      // Left and right are left to the window: they move word by word.
      ArrowUp: () => seek(now - 5),
      ArrowDown: () => seek(now + 5),
      PageUp: () => seek(neighbour(passages, now, -1)?.start ?? 0),
      PageDown: () => seek(neighbour(passages, now, 1)?.start ?? now),
      Home: () => seek(0),
      End: () => seek(duration),
      "+": () => zoomBy(0.5),
      "=": () => zoomBy(0.5),
      "-": () => zoomBy(2),
      "0": showAll,
    };
    const run = keys[event.key];
    if (!run) return;
    event.preventDefault();
    // As with the arrows of the window: a stretch does not turn into playing on.
    if (!"+=-0".includes(event.key)) player.stopPart();
    run();
  };

  /** Moves the zoomed part to where the little overview is pressed. */
  const scrollTo = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.buttons) return;
    const box = event.currentTarget.getBoundingClientRect();
    const middle = ((event.clientY - box.top) / box.height) * duration;
    changeView((from) =>
      pan(from, middle - (from.start + from.end) / 2, duration),
    );
  };

  const blocks = useMemo(
    () => blocksIn(passages, view, height),
    [passages, view, height],
  );
  const ticks = useMemo(
    () => tickTimes(view, height, TICK_SPACING),
    [view, height],
  );
  const dots = useMemo(() => {
    // One dot for hits that would cover each other.
    const taken = new Set<number>();
    return hits.flatMap(({ at }) => {
      const y = Math.round(toY(at, view, height) / 3) * 3;
      if (at < view.start || at > view.end || taken.has(y)) return [];
      taken.add(y);
      return [y];
    });
  }, [hits, view, height]);

  /** Where something from `start` to `end` seconds lies, if in sight. */
  const place = (start: number, end: number) => {
    if (end <= view.start || start >= view.end) return null;
    const top = Math.max(0, toY(start, view, height));
    const bottom = Math.min(height, toY(end, view, height));
    return { top, height: Math.max(2, bottom - top - 1) };
  };
  const lit = (passage: Passage | undefined, extra: string) => {
    const at = passage && place(passage.start, passage.end);
    return (
      at && (
        <div
          className={`absolute rounded-[3px] ${extra}`}
          style={{
            ...at,
            backgroundColor: voiceColor(passage.speaker),
          }}
        />
      )
    );
  };
  const shown = visible && place(visible[0], visible[1]);
  const current = hits[hit];

  return (
    <div
      ref={root}
      className="relative flex w-24 shrink-0 flex-col items-center py-2 select-none"
    >
      <div className="flex h-8 shrink-0">
        {part && (
          <Button look="quiet" onClick={showAll}>
            {t("timeline.all")}
          </Button>
        )}
      </div>
      <div className="relative my-2 min-h-0 w-full flex-1">
        <div
          ref={bar}
          role="slider"
          tabIndex={0}
          aria-label={t("timeline.name")}
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          onKeyDown={handleKeys}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            dragging.current = true;
            point(event);
          }}
          onPointerMove={point}
          onPointerUp={release}
          onPointerCancel={release}
          onPointerLeave={() => {
            if (!dragging.current) setPointer(null);
          }}
          className="group absolute inset-0 cursor-pointer touch-none focus-visible:outline-none"
        >
          {shown && (
            <div
              className="absolute end-2 w-9 rounded-chip bg-fill-strong"
              style={shown}
            />
          )}
          {ticks.map((tick) => (
            <span
              key={tick}
              className="absolute end-[50px] text-[12px] leading-3 text-quiet tabular-nums"
              style={{ top: toY(tick, view, height) - 6 }}
            >
              {formatDuration(tick)}
            </span>
          ))}
          {/* The focus ring goes around the track, clear of the times. */}
          <div className="absolute inset-y-0 end-3.5 w-6 rounded-[3px] bg-fill group-focus-visible:outline-2 group-focus-visible:outline-offset-3 group-focus-visible:outline-accent">
            {blocks.map((block) => (
              <div
                key={block.key}
                className="absolute inset-x-0 rounded-[3px] opacity-55"
                style={{
                  top: block.top,
                  // A sliver of room between two blocks, unless they are tiny.
                  height:
                    block.height > 4
                      ? block.height - 1
                      : Math.max(2, block.height),
                  backgroundColor: voiceColor(block.speaker),
                }}
              />
            ))}
            {heard !== null && lit(passages[heard], "inset-x-0")}
            {hovered !== null && lit(passages[hovered], "-inset-x-[3px]")}
          </div>
          {dots.map((y) => (
            <span
              key={y}
              className="absolute end-[42px] size-[5px] rounded-full bg-warning"
              style={{ top: y - 2.5 }}
            />
          ))}
          {current && place(current.at, current.at + 0.1) && (
            <span
              className="absolute end-10 size-[9px] rounded-full bg-warning ring-2 ring-print"
              style={{ top: toY(current.at, view, height) - 4.5 }}
            />
          )}
          <div
            ref={line}
            className="pointer-events-none absolute end-2.5 top-0 h-0.5 w-8 rounded-full bg-print"
          />
        </div>
        {part && (
          <div
            title={t("timeline.shown", {
              from: formatDuration(part.start),
              to: formatDuration(part.end),
            })}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              scrollTo(event);
            }}
            onPointerMove={scrollTo}
            className="absolute inset-y-0 end-0 w-2 cursor-pointer touch-none"
          >
            <div className="absolute inset-y-0 end-0.5 w-1 rounded-full bg-fill-strong" />
            <div
              className="absolute end-0.5 min-h-1.5 w-1 rounded-full bg-quiet"
              style={{
                top: `${(part.start / duration) * 100}%`,
                height: `${(span / duration) * 100}%`,
              }}
            />
          </div>
        )}
        {aim && pointer !== null && (
          <Card y={pointer} time={aim.time} passage={aim.passage} />
        )}
      </div>
      <div className="flex shrink-0">
        <IconButton
          icon={Minus}
          label={t("timeline.wider")}
          disabled={!part}
          onClick={() => zoomBy(2)}
        />
        <IconButton
          icon={Plus}
          label={t("timeline.closer")}
          disabled={span <= MIN_SPAN + 0.01}
          onClick={() => zoomBy(0.5)}
        />
      </div>
    </div>
  );
};
