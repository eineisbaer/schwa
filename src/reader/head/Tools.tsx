import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  AlignLeft,
  Captions,
  MessagesSquare,
  Search,
  type LucideIcon,
} from "lucide-react";
import type { TranscriptStyle } from "@/bindings";
import { useSettings } from "@/hooks/useSettings";
import { IconButton } from "@/ui/Button";
import { Segmented } from "@/ui/Segmented";
import { ModelMenu } from "../model/ModelMenu";
import { useReading } from "../reading";
import { ReviewButton } from "../review/ReviewButton";
import { SpeakersButton } from "../speakers/SpeakersButton";
import { useViewStore, type View } from "../viewStore";
import { SearchField } from "./Search";

const VIEWS: [View, LucideIcon][] = [
  ["passages", AlignLeft],
  ["talk", MessagesSquare],
  ["subtitles", Captions],
];
const STYLES: TranscriptStyle[] = ["verbatim", "smooth", "uni"];

/** A word, or only its icon where the row is narrow. */
const viewLabel = (name: string, Icon: LucideIcon) =>
  // `Segmented` says it takes text, but shows whatever it is given.
  (
    <span title={name} className="flex h-7 items-center">
      <Icon
        aria-hidden
        size={16}
        strokeWidth={1.75}
        className="hidden @max-[800px]:block"
      />
      <span className="@max-[800px]:sr-only">{name}</span>
    </span>
  ) as unknown as string;

const Row = () => {
  const { t } = useTranslation();
  const { entry, style } = useReading();
  const updateSetting = useSettings().updateSetting;
  const view = useViewStore((state) => state.view);
  const setView = useViewStore((state) => state.setView);
  const query = useViewStore((state) => state.query);
  const search = useViewStore((state) => state.search);
  const [asked, setAsked] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const magnifier = useRef<HTMLButtonElement>(null);
  const timed = entry.has_cues;
  // A search from the list of recordings shows here too.
  const searching = timed && (asked || query !== "");
  const subtitles = timed && view === "subtitles";

  const open = () => {
    flushSync(() => setAsked(true));
    input.current?.focus();
    input.current?.select();
  };

  const close = () => {
    flushSync(() => {
      setAsked(false);
      search("");
    });
    magnifier.current?.focus();
  };

  useEffect(() => {
    const handleKeys = (event: KeyboardEvent) => {
      const find =
        event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "f";
      // Esc also closes the search from the text, unless someone types there.
      const leave =
        event.key === "Escape" &&
        searching &&
        !event.defaultPrevented &&
        !(event.target as Element).closest?.("input, textarea");
      if (!find && !leave) return;
      // Not behind the settings, and not behind a question.
      if (!timed || !root.current?.offsetParent) return;
      if (document.querySelector("[role=dialog], [role=menu]")) return;
      event.preventDefault();
      if (find) open();
      else close();
    };
    document.addEventListener("keydown", handleKeys);
    return () => document.removeEventListener("keydown", handleKeys);
  });

  // The buttons of others make room for the field.
  const aside = searching ? "contents @max-[1150px]:hidden" : "contents";

  return (
    <div ref={root} className="@container px-7 py-3">
      <div className="flex min-w-0 items-center gap-2 @max-[700px]:gap-1.5">
        <div className="contents @max-[800px]:[&_[role=radio]]:px-2.5 @max-[700px]:[&_[role=radio]]:px-2">
          <Segmented
            label={t("head.view")}
            // Without times there are no subtitles to show.
            value={!timed && view === "subtitles" ? "passages" : view}
            options={VIEWS.map(([value, icon]) => ({
              value,
              label: viewLabel(t(`head.views.${value}`), icon),
              disabled: value === "subtitles" && !timed,
            }))}
            onChange={setView}
          />
          <span
            title={t(
              !timed
                ? "head.noTimes"
                : subtitles
                  ? "head.styleSubtitles"
                  : "head.styleHelp",
            )}
          >
            <Segmented
              label={t("head.style")}
              value={subtitles ? "smooth" : style}
              options={STYLES.map((value) => ({
                value,
                label: t(`head.styles.${value}`),
                title:
                  value === "uni" && timed && !subtitles
                    ? t("head.uniHelp")
                    : undefined,
                disabled: !timed || subtitles,
              }))}
              onChange={(next) => void updateSetting("transcript_style", next)}
            />
          </span>
        </div>
        <div className={aside}>
          <SpeakersButton />
          <ModelMenu />
        </div>
        <ReviewButton />
        {searching ? (
          <SearchField input={input} onClose={close} />
        ) : (
          <span
            className="ms-auto flex shrink-0"
            title={timed ? undefined : t("head.noTimes")}
          >
            <IconButton
              ref={magnifier}
              icon={Search}
              label={t("head.searchShortcut")}
              disabled={!timed}
              onClick={open}
            />
          </span>
        )}
      </div>
    </div>
  );
};

/** How the text is shown, who speaks, which model wrote it, and search. */
export const Tools = () => {
  const { entry } = useReading();
  // Keyed, so an open search does not follow to another recording.
  return <Row key={entry.id} />;
};
