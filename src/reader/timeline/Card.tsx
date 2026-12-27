import { useTranslation } from "react-i18next";
import { formatDuration } from "@/shell/duration";
import { useReading } from "../reading";
import { passageText, unstressed, type Passage } from "../transcript";

/** Room the card takes, so that it stays inside the strip. */
const HEIGHT = 96;

interface CardProps {
  /** Where the pointer is, from the top of the strip. */
  y: number;
  time: number;
  /** `null` in a pause. */
  passage: Passage | null;
}

/** Says what a click at the pointer leads to. */
export const Card = ({ y, time, passage }: CardProps) => {
  const { t } = useTranslation();
  const { labelOf } = useReading();
  const speaker = passage?.speaker ?? null;
  return (
    <div
      aria-hidden
      style={{ top: `clamp(0px, ${y - 28}px, calc(100% - ${HEIGHT}px))` }}
      className="pointer-events-none absolute end-full z-30 me-1 w-[272px] rounded-card border border-line bg-ground px-3 py-2 text-[13px] leading-[18px] text-print shadow-[0_8px_28px_rgb(0_0_0/0.18)] dark:bg-side"
    >
      <p className="flex items-baseline gap-3 text-[12px]">
        {speaker !== null && (
          <span
            className="truncate font-semibold"
            style={{ color: `var(--color-voice-text-${speaker % 6})` }}
          >
            {labelOf(speaker)}
          </span>
        )}
        {!passage && <span className="text-quiet">{t("timeline.pause")}</span>}
        <span dir="auto" className="ms-auto shrink-0 text-quiet tabular-nums">
          {passage
            ? t("timeline.range", {
                from: formatDuration(passage.start),
                to: formatDuration(passage.end),
              })
            : formatDuration(time)}
        </span>
      </p>
      {passage && (
        <p dir="auto" className="mt-0.5 line-clamp-3">
          {unstressed(passageText(passage))}
        </p>
      )}
    </div>
  );
};
