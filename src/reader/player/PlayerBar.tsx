import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Pause, Play, TriangleAlert } from "lucide-react";
import { formatDuration } from "@/shell/duration";
import { hasText } from "@/stores/transcriptsStore";
import { Button } from "@/ui/Button";
import { MenuItem, Popover } from "@/ui/Popover";
import { useReading } from "../reading";
import { SPEEDS, type Playback } from "../usePlayback";

/** Where playback stands, and how long the recording is. */
const Clock = ({ player }: { player: Playback }) => {
  const { t } = useTranslation();
  const { duration, listen } = player;
  const now = useRef<HTMLSpanElement>(null);
  const total = formatDuration(duration);

  useEffect(
    () =>
      listen((time) => {
        const text = formatDuration(time);
        if (now.current!.textContent !== text) now.current!.textContent = text;
      }),
    [listen],
  );

  return (
    <div
      dir="ltr"
      role="group"
      aria-label={t("player.position")}
      className="flex shrink-0 gap-1 text-[13px] leading-4 tabular-nums"
    >
      {/* As wide as the longest it can get, so that nothing moves. */}
      <span className="grid justify-items-end font-semibold">
        <span ref={now} className="col-start-1 row-start-1" />
        <span aria-hidden className="invisible col-start-1 row-start-1">
          {total}
        </span>
      </span>
      <span className="text-quiet">/ {total}</span>
    </div>
  );
};

const Speed = ({ player }: { player: Playback }) => {
  const { t, i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language);
  return (
    <Popover
      label={t("player.speedName")}
      width={150}
      trigger={(props) => (
        <Button {...props} look="quiet">
          {/* Kept together where the app runs from right to left. */}
          <span dir="auto">
            {t("player.speed", { speed: format.format(player.speed) })}
          </span>
          <ChevronDown aria-hidden size={14} strokeWidth={1.75} />
        </Button>
      )}
    >
      {(close) =>
        SPEEDS.map((speed) => (
          <MenuItem
            key={speed}
            checked={speed === player.speed}
            onSelect={() => {
              player.setSpeed(speed);
              close();
            }}
          >
            <span dir="auto">
              {t(speed === 1 ? "player.normal" : "player.speedChoice", {
                speed: format.format(speed),
              })}
            </span>
          </MenuItem>
        ))
      }
    </Popover>
  );
};

/** Play, back, forward, where it stands, and how fast. */
export const PlayerBar = () => {
  const { t } = useTranslation();
  const { entry, player } = useReading();
  const Icon = player.playing ? Pause : Play;
  const playName = t(player.playing ? "player.pause" : "player.play");

  return (
    <div className="flex min-h-13 shrink-0 items-center gap-3 border-t border-line bg-side px-4">
      {player.missing ? (
        <p role="status" className="flex items-center gap-2 text-[13px]">
          <TriangleAlert
            aria-hidden
            size={16}
            strokeWidth={1.75}
            className="shrink-0 text-warning"
          />
          {t(hasText(entry) ? "player.goneWithText" : "player.gone")}
        </p>
      ) : (
        <>
          {/* Time runs from left to right in every language. */}
          <div dir="ltr" className="flex items-center gap-1">
            <Button
              look="quiet"
              aria-label={t("player.backName")}
              title={t("player.backName")}
              onClick={() => player.seek(player.time() - 5)}
            >
              {t("player.back")}
            </Button>
            <button
              type="button"
              aria-label={playName}
              title={playName}
              onClick={player.toggle}
              className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-print text-ground hover:opacity-85"
            >
              <Icon
                aria-hidden
                size={17}
                fill="currentColor"
                strokeWidth={0}
                // A triangle looks off centre in a circle.
                className={player.playing ? "" : "translate-x-px"}
              />
            </button>
            <Button
              look="quiet"
              aria-label={t("player.forwardName")}
              title={t("player.forwardName")}
              onClick={() => player.seek(player.time() + 5)}
            >
              {t("player.forward")}
            </Button>
          </div>
          <Clock player={player} />
          <Speed player={player} />
          {/* There from the start, so that screen readers hear it come. */}
          <p
            role="status"
            dir="auto"
            className="ms-auto min-w-0 text-end text-[13px] leading-4 text-quiet"
          >
            {player.basic && t("player.basic")}
          </p>
        </>
      )}
    </div>
  );
};
