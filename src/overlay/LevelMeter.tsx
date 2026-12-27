import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef } from "react";
import { BARS, barHeight, follow } from "./level";

/** Share of the full bar that stays when nothing is said: a dot. */
const REST = 3 / 16;

const scale = (height: number) => `scaleY(${REST + height * (1 - REST)})`;

/**
 * Moves with the voice. It writes to the bars itself, so that no level renders
 * anything, and only when a bar changes, so that silence costs nothing.
 */
export const LevelMeter = ({ ready }: { ready: boolean }) => {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let levels: number[] = Array(BARS).fill(0);
    const shown: number[] = Array(BARS).fill(0);
    const listener = listen<number[]>("mic-level", ({ payload }) => {
      levels = follow(levels, payload);
      levels.forEach((level, i) => {
        const height = barHeight(level);
        const bar = root.current?.children[i] as HTMLElement | undefined;
        if (!bar || height === shown[i]) return;
        shown[i] = height;
        bar.style.transform = scale(height);
      });
    });
    return () => void listener.then((stop) => stop());
  }, []);

  return (
    <div
      ref={root}
      aria-hidden="true"
      className="flex h-4 items-center gap-[3px]"
    >
      {Array.from({ length: BARS }, (_, i) => (
        <i
          key={i}
          className={`h-4 w-[3px] rounded-[1px] motion-safe:transition-transform motion-safe:duration-75 ${
            ready ? "bg-print" : "bg-track"
          }`}
          style={{ transform: scale(0) }}
        />
      ))}
    </div>
  );
};
