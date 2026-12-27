import { useState, type KeyboardEvent } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ModelInfo } from "@/bindings";
import { formatModelSize } from "@/lib/utils/format";
import { useModelStore } from "@/stores/modelStore";
import {
  BEST,
  estimate,
  knownKey,
  sortModels,
  type Estimate,
  type KnownKey,
} from "./models";

const ABOUT: Record<KnownKey, string> = {
  "cohere-transcribe-2.0-nano": "choose.about.nano",
  "cohere-transcribe-2.0": "choose.about.cohere",
  "parakeet-ultra": "choose.about.parakeet",
  "nemotron-3.5-asr-streaming-0.6b": "choose.about.nemotron",
};

interface ModelChoicesProps {
  /** `radio` in a form, `menuitemradio` in a menu. */
  role: "radio" | "menuitemradio";
  value: string | null;
  /** Length of what is to be written, if known. */
  lengthMs: number | null;
  onChoose: (id: string) => void;
}

/** The models to write with, each with what a person wants to know. */
export const ModelChoices = ({
  role,
  value,
  lengthMs,
  onChoose,
}: ModelChoicesProps) => {
  const { t, i18n } = useTranslation();
  const models = useModelStore((state) => state.models);
  const progress = useModelStore((state) => state.downloadProgress);
  const { main, more } = sortModels(models);
  const [showMore, setShowMore] = useState(() =>
    more.some((model) => model.id === value),
  );
  const shown = showMore ? [...main, ...more] : main;

  const time = (found: Estimate) => {
    if (found.unit === "moment") return t("choose.moment");
    if (found.unit === "seconds") {
      return t("choose.seconds", { count: found.seconds });
    }
    if (found.unit === "minutes") {
      return t("choose.minutes", { count: found.minutes });
    }
    return found.minutes === 0
      ? t("choose.fullHours", { hours: found.hours })
      : t("choose.hours", { hours: found.hours, minutes: found.minutes });
  };

  const about = (model: ModelInfo) => {
    const key = knownKey(model.id);
    if (key) return t(ABOUT[key]);
    const [first, ...others] = model.supported_languages;
    if (!first) return null;
    if (others.length > 0) {
      return t("choose.languages", { count: others.length + 1 });
    }
    const names = new Intl.DisplayNames(i18n.language, { type: "language" });
    return t("choose.onlyLanguage", { language: names.of(first) });
  };

  // As with radio buttons, the arrow keys move the choice along.
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (role !== "radio" || !step) return;
    const radios = [
      ...event.currentTarget.querySelectorAll<HTMLElement>("[role=radio]"),
    ];
    const at = radios.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    const next = (at + step + radios.length) % radios.length;
    radios[next].focus();
    onChoose(shown[next].id);
  };

  const tabStop = shown.some((model) => model.id === value)
    ? value
    : shown[0]?.id;

  return (
    <div
      role={role === "radio" ? "radiogroup" : "group"}
      aria-label={t("choose.model")}
      onKeyDown={move}
      className="flex flex-col gap-0.5"
    >
      {shown.map((model) => {
        const found = estimate(model.id, lengthMs);
        const loading = progress[model.id];
        const load = loading
          ? t("choose.loading", { percent: Math.round(loading.percentage) })
          : !model.is_downloaded &&
            t("choose.load", { size: formatModelSize(model.size_mb) });
        const checked = model.id === value;
        return (
          <button
            key={model.id}
            type="button"
            role={role}
            aria-checked={checked}
            tabIndex={
              role === "radio" ? (model.id === tabStop ? 0 : -1) : undefined
            }
            onClick={() => onChoose(model.id)}
            className="group grid w-full shrink-0 cursor-pointer grid-cols-[14px_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-control px-2.5 py-1.5 text-start text-[13px] leading-[18px] hover:bg-fill focus-visible:-outline-offset-2 aria-checked:bg-accent-wash"
          >
            <span
              aria-hidden
              className="size-3.5 rounded-full border border-edge bg-ground group-aria-checked:border-[4.5px] group-aria-checked:border-accent"
            />
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-x-1.5">
                <span className="font-semibold">{model.name}</span>
                {knownKey(model.id) === BEST && (
                  <span className="rounded-chip border border-accent px-1 text-[11px] leading-[14px] font-medium text-accent">
                    {t("choose.recommended")}
                  </span>
                )}
              </span>
              <span className="block text-quiet group-aria-checked:text-print">
                {about(model)}
              </span>
            </span>
            <span className="text-end whitespace-nowrap">
              {found && <span className="block">{time(found)}</span>}
              {load && (
                <span className="block text-quiet group-aria-checked:text-print">
                  {load}
                </span>
              )}
            </span>
          </button>
        );
      })}
      {more.length > 0 && (
        <button
          type="button"
          role={role === "menuitemradio" ? "menuitem" : undefined}
          aria-expanded={showMore}
          onClick={() => setShowMore(!showMore)}
          className="flex shrink-0 cursor-pointer items-center gap-2.5 rounded-control px-2.5 py-1.5 text-[13px] leading-[18px] text-quiet hover:bg-fill hover:text-print focus-visible:-outline-offset-2"
        >
          {showMore ? (
            <ChevronUp aria-hidden size={14} />
          ) : (
            <ChevronDown aria-hidden size={14} />
          )}
          {t(showMore ? "choose.less" : "choose.more")}
        </button>
      )}
    </div>
  );
};
