import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import type { HistoryEntry } from "@/bindings";
import { formatDuration } from "@/shell/duration";
import { entryKind, fileNameOf } from "@/shell/entryInfo";
import { clockTime, dayName } from "@/shell/list/format";
import { useReading } from "../reading";
import { Actions } from "./Actions";
import { reveal } from "./reveal";
import { Title } from "./Title";

const KINDS = {
  file: "list.kindFile",
  link: "list.kindLink",
  dictation: "list.kindDictation",
};

/** Where the recording comes from, when it was made and how long it is. */
const About = ({ entry }: { entry: HistoryEntry }) => {
  const { t, i18n } = useTranslation();
  const seconds = entry.duration_ms === null ? null : entry.duration_ms / 1000;
  const day = dayName(entry.timestamp, i18n.language, {
    today: t("list.today"),
    yesterday: t("list.yesterday"),
  });
  const facts = [
    t(KINDS[entryKind(entry)]),
    t("head.when", { day, time: clockTime(entry.timestamp, i18n.language) }),
    seconds !== null &&
      t(seconds < 3600 ? "head.minutes" : "head.hours", {
        duration: formatDuration(seconds),
      }),
  ].filter((fact) => fact !== false);
  return (
    <p className="mt-0.5 flex min-w-0 gap-1.5 text-[13px] leading-[18px] whitespace-nowrap text-quiet">
      {facts.map((fact, index) => (
        <Fragment key={index}>
          {index > 0 && <span aria-hidden>·</span>}
          {/* Kept apart, so right to left does not shuffle them together. */}
          <bdi>{fact}</bdi>
        </Fragment>
      ))}
      {entry.saved_path && (
        <>
          <span aria-hidden>·</span>
          <button
            type="button"
            title={t("head.showFile")}
            onClick={() => void reveal(entry.id)}
            className="min-w-0 cursor-pointer truncate rounded-chip underline decoration-line underline-offset-3 hover:text-print hover:decoration-current"
          >
            {t("head.savedAs", { name: fileNameOf(entry.saved_path) })}
          </button>
        </>
      )}
    </p>
  );
};

/** The title, what is known about the recording, and copy, export, delete. */
export const Head = () => {
  const { entry } = useReading();
  return (
    // Keyed, so nothing half done carries over to another recording.
    <header key={entry.id} className="@container px-7 pt-4">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <Title entry={entry} />
        </div>
        <Actions />
      </div>
      <About entry={entry} />
    </header>
  );
};
