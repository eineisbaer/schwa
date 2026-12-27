import { useEffect, type MouseEvent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { relaunch } from "@tauri-apps/plugin-process";
import { Button } from "@/ui/Button";
import { MicrophoneDropdown } from "@/components/settings/MicrophoneSelector";
import {
  CapturedKeys,
  captureHintKey,
  Keycaps,
} from "@/components/shared/Keycaps";
import { useSettings } from "@/hooks/useSettings";
import type { OSType } from "@/lib/utils/keyboard";
import { useTryEngine } from "../useTryEngine";

// The cursor stays in the field, so the next take still lands there.
const keepFocus = (e: MouseEvent) => e.preventDefault();

interface TryItProps {
  os: OSType;
  /** The model is on disk. */
  ready: boolean;
  preview: boolean;
  /** A sentence has arrived in the field before. */
  dictated: boolean;
  /** Switch to the faster model; unset when there is none to switch to. */
  onFaster?: () => void;
}

/** A real dictation into a field with the real shortcut. */
export const TryIt = ({
  os,
  ready,
  preview,
  dictated,
  onFaster,
}: TryItProps) => {
  const { t, i18n } = useTranslation();
  const e = useTryEngine({ os });
  const { refreshAudioDevices } = useSettings();

  // The microphone list isn't loaded until the first start ends.
  const silent = e.result.kind === "silent";
  useEffect(() => {
    if (silent) refreshAudioDevices();
  }, [silent, refreshAudioDevices]);

  const { capturing, partial } = e.capture;
  const problem =
    e.result.kind === "nothingTyped" ||
    e.result.kind === "silent" ||
    e.result.kind === "noWords"
      ? e.result.kind
      : null;

  const status = () => {
    if (e.phase === "listening")
      return (
        <span className="flex items-center gap-2">
          <span aria-hidden className="size-2 rounded-full bg-alert" />
          {t("start.try.listening")}{" "}
          {e.take &&
            t(e.take === "tap" ? "start.try.tapAgain" : "start.try.letGo")}
        </span>
      );
    if (e.phase === "typing") return t("start.try.writing");
    if (problem)
      return <span className="text-error">{t(`start.try.${problem}`)}</span>;
    return dictated ? t("start.try.done") : "";
  };

  return (
    <>
      <p className="m-0 min-h-[50px] text-[15px] leading-[25px] text-pretty">
        {ready ? (
          <Trans
            i18nKey="start.try.how"
            components={{
              keys: (
                <Keycaps
                  binding={e.shortcut}
                  osType={os}
                  size="line"
                  pressed={e.keysDown}
                />
              ),
            }}
          />
        ) : (
          t("start.try.loading")
        )}
      </p>
      <textarea
        ref={e.field}
        className="mt-3 h-[104px] w-full shrink-0 resize-none rounded-card border border-line bg-ground p-3 text-[17px] leading-[26px] text-print select-text placeholder:text-quiet"
        placeholder={t("start.try.placeholder")}
        aria-label={t("start.try.field")}
        spellCheck={false}
      />
      <div role="status" className="min-h-[27px] pt-2">
        {status()}
      </div>
      {silent && (
        <div onMouseDown={keepFocus}>
          <MicrophoneDropdown
            placement="above"
            tone="neutral"
            onPicked={() => {
              e.dismiss();
              e.field.current?.focus({ preventScroll: true });
            }}
          />
        </div>
      )}
      {e.slowWait != null && onFaster && (
        <p className="m-0 flex flex-wrap items-center gap-2">
          {t("start.try.slow", {
            wait: new Intl.NumberFormat(i18n.language, {
              style: "unit",
              unit: "second",
              maximumFractionDigits: 0,
            }).format(e.slowWait),
          })}
          <Button onMouseDown={keepFocus} onClick={onFaster}>
            {t("start.try.faster")}
          </Button>
        </p>
      )}

      <div className="mt-auto flex min-h-8 flex-wrap items-center justify-between gap-2 pt-2">
        {capturing ? (
          <>
            <span className="text-quiet">{t(captureHintKey(partial))}</span>
            <CapturedKeys partial={partial} osType={os} size="line" />
            <Button look="quiet" onClick={e.capture.cancel}>
              {t("start.try.keysCancel")}
            </Button>
          </>
        ) : (
          <>
            <Button
              look="quiet"
              className="-ms-3"
              disabled={e.phase !== "idle"}
              onMouseDown={keepFocus}
              onClick={e.capture.start}
            >
              {t("start.try.keys")}
            </Button>
            {!dictated && (
              <Button
                look="quiet"
                className="-me-3"
                onMouseDown={keepFocus}
                onClick={() => {
                  if (!preview) relaunch();
                }}
              >
                {t("start.try.restart")}
              </Button>
            )}
          </>
        )}
      </div>
    </>
  );
};
