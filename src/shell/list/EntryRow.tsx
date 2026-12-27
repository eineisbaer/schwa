import { memo, useEffect, useRef, useState, type MouseEvent } from "react";
import { FileAudio, Link2, Mic, Trash2, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { commands, type HistoryEntry } from "@/bindings";
import type { ActiveJobStatus } from "@/stores/transcriptionJobsStore";
import { hasText, useTranscriptsStore } from "@/stores/transcriptsStore";
import { formatDuration } from "../duration";
import { entryKind, entryTitle } from "../entryInfo";
import { clockTime, remainingText } from "./format";
import { useRemainingStore } from "./remaining";
import { ITEM, META, Progress, ROW, RowIcon, TITLE } from "./rowParts";

const KINDS = {
  file: { icon: FileAudio, label: "list.kindFile" },
  link: { icon: Link2, label: "list.kindLink" },
  dictation: { icon: Mic, label: "list.kindDictation" },
} as const;

interface EntryRowProps {
  entry: HistoryEntry;
  job?: ActiveJobStatus;
  failed: boolean;
  unseen: boolean;
  selected: boolean;
  /** The one row that Tab reaches; arrows move on from there. */
  tabStop: boolean;
  onOpen: (id: number, byPointer: boolean) => void;
  onDiscard: (id: number, byKey: boolean) => void;
}

export const EntryRow = memo(function EntryRow({
  entry,
  job,
  failed,
  unseen,
  selected,
  tabStop,
  onOpen,
  onDiscard,
}: EntryRowProps) {
  const { t, i18n } = useTranslation();
  const remaining = useRemainingStore((state) => state[entry.id]);
  const [editing, setEditing] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const title = entryTitle(entry);
  const kind = KINDS[entryKind(entry)];
  const needsYou = failed && !job;
  const tabIndex = tabStop ? 0 : -1;

  useEffect(() => {
    if (editing || !refocus.current) return;
    refocus.current = false;
    button.current?.focus();
  }, [editing]);

  const status = (): string => {
    if (job?.state === "queued") return t("list.waiting");
    if (job?.state === "running") {
      const written = t("list.writing", { percent: job.percent });
      return remaining === undefined
        ? written
        : `${written}, ${remainingText(remaining, t)}`;
    }
    if (needsYou) return t("list.needsYou");
    if (!hasText(entry)) return t("list.noText");
    return entry.duration_ms == null
      ? ""
      : formatDuration(entry.duration_ms / 1000);
  };

  const finish = (save: boolean, name: string, byKey: boolean) => {
    refocus.current = byKey;
    setEditing(false);
    // Unchanged, the title stays the entry's own and is not made its name.
    if (save && name !== title) {
      void useTranscriptsStore.getState().rename(entry.id, name);
    }
  };

  const icon = (
    <RowIcon
      icon={needsYou ? TriangleAlert : kind.icon}
      label={t(kind.label)}
      className={needsYou ? "text-error" : undefined}
    />
  );

  return (
    <li
      className={`${ITEM} ${selected ? "bg-accent-wash" : "hover:bg-fill"} ${job ? "pb-0.5" : ""}`}
    >
      {editing ? (
        <div className={ROW}>
          {icon}
          <TitleField title={title} label={t("list.rename")} onDone={finish} />
        </div>
      ) : (
        <button
          ref={button}
          type="button"
          data-row={entry.id}
          tabIndex={tabIndex}
          aria-current={selected || undefined}
          onClick={(event: MouseEvent) => onOpen(entry.id, event.detail > 0)}
          onKeyDown={(event) => {
            // As in the Finder: Return on the open one renames it.
            if (event.key !== "Enter" || !selected) return;
            event.preventDefault();
            if (!event.repeat) setEditing(true);
          }}
          className={`${ROW} peer cursor-pointer rounded-control focus-visible:-outline-offset-2`}
        >
          {icon}
          <span className="min-w-0 flex-1">
            <span
              title={title}
              onDoubleClick={() => setEditing(true)}
              className={`${TITLE} ${job ? "pe-6" : ""}`}
            >
              <bdi>{title}</bdi>
            </span>
            <span className={META}>
              {clockTime(entry.timestamp, i18n.language)}
              {status() && ", "}
              <span className={needsYou ? "text-error" : ""}>{status()}</span>
            </span>
          </span>
          {unseen && !job && (
            <span
              title={t("list.unseen")}
              className="mt-1 size-2 shrink-0 rounded-full bg-accent"
            >
              <span className="sr-only">{t("list.unseen")}</span>
            </span>
          )}
        </button>
      )}
      {job && (
        <Progress
          percent={job.state === "running" ? job.percent : 0}
          label={title}
          cancelLabel={t("list.cancel", { title })}
          tabIndex={tabIndex}
          onCancel={() =>
            void commands.cancelHistoryEntryTranscription(entry.id)
          }
        />
      )}
      {!editing && (
        <button
          type="button"
          tabIndex={tabIndex}
          aria-label={t("list.delete", { title })}
          title={t("list.delete", { title })}
          onClick={(event) => onDiscard(entry.id, event.detail === 0)}
          className={`absolute end-1.5 flex size-6 cursor-pointer items-center justify-center rounded-chip border border-line bg-ground text-quiet opacity-0 peer-focus:opacity-100 group-hover:opacity-100 hover:text-error focus-visible:opacity-100 ${job ? "top-1.5" : "bottom-1.5"}`}
        >
          <Trash2 aria-hidden size={14} strokeWidth={1.75} />
        </button>
      )}
    </li>
  );
});

/** Return and leaving keep the name, Escape drops it. */
const TitleField = ({
  title,
  label,
  onDone,
}: {
  title: string;
  label: string;
  onDone: (save: boolean, name: string, byKey: boolean) => void;
}) => {
  // Taking the field away may blur it a second time.
  const done = useRef(false);
  const finish = (save: boolean, name: string, byKey: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(save, name, byKey);
  };
  return (
    <input
      autoFocus
      defaultValue={title}
      aria-label={label}
      spellCheck={false}
      // Backward, so that a long name shows its beginning.
      onFocus={({ currentTarget: field }) =>
        field.setSelectionRange(0, field.value.length, "backward")
      }
      onBlur={(event) => finish(true, event.currentTarget.value, false)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== "Escape") return;
        if (event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        finish(event.key === "Enter", event.currentTarget.value, true);
      }}
      className="-my-1 min-w-0 flex-1 rounded-chip bg-ground px-1.5 py-1 text-[13px] leading-[17px] font-medium text-print outline-2 outline-accent select-text"
    />
  );
};
