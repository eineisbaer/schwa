import {
  useCallback,
  useEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { FileAudio } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useFileReadsStore } from "@/components/settings/history/transcribeFiles";
import { BYTES_PER_MB, formatModelSize } from "@/lib/utils/format";
import { useLinkImportsStore } from "@/stores/linkImportsStore";
import { useTranscriptionJobsStore } from "@/stores/transcriptionJobsStore";
import { useTranscriptsStore } from "@/stores/transcriptsStore";
import { EntryRow } from "./EntryRow";
import { byDay, dayName } from "./format";
import { ImportRow } from "./ImportRow";
import { ITEM, META, ROW, RowIcon, TITLE } from "./rowParts";

/** How close to the end, in pixels, the next page is fetched. */
const NEAR_END = 400;

export const RailList = ({
  hidden,
  onOpen,
}: {
  hidden: boolean;
  onOpen: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const {
    entries,
    loading,
    hasMore,
    selectedId,
    unseen,
    failures,
    storage,
    select,
    loadMore,
  } = useTranscriptsStore();
  const imports = useLinkImportsStore((state) => state.imports);
  const reads = useFileReadsStore((state) => state.reads);
  const jobs = useTranscriptionJobsStore((state) => state.jobs);
  const scroller = useRef<HTMLDivElement>(null);
  const fetching = useRef(false);

  const fetchNearEnd = useCallback(async () => {
    const box = scroller.current;
    // Without a height it is hidden, and everything would look near.
    if (!box || !box.clientHeight || loading || fetching.current) return;
    if (box.scrollHeight - box.scrollTop - box.clientHeight > NEAR_END) return;
    fetching.current = true;
    await loadMore();
    fetching.current = false;
  }, [loading, loadMore]);

  // A page that does not fill the box never scrolls.
  useEffect(() => {
    void fetchNearEnd();
  }, [entries.length, hidden, fetchNearEnd]);

  const rows = () => [
    ...scroller.current!.querySelectorAll<HTMLButtonElement>("[data-row]"),
  ];
  const focusList = () => scroller.current!.focus({ preventScroll: true });

  const open = useCallback(
    (id: number, byPointer: boolean) => {
      // WebKit does not focus a clicked button. The list takes the keys then,
      // so that Space still plays.
      if (byPointer) focusList();
      select(id);
      onOpen();
    },
    [select, onOpen],
  );

  const discard = useCallback((id: number, byKey: boolean) => {
    const all = rows();
    const at = all.findIndex((row) => Number(row.dataset.row) === id);
    const near = all[at + 1] ?? all[at - 1];
    useTranscriptsStore.getState().discard(id);
    if (byKey && near) near.focus();
    else focusList();
  }, []);

  const handleKeys = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("input")) return;
    const row = target.closest<HTMLElement>("[data-row]");

    if ((event.metaKey || event.ctrlKey) && event.key === "z") {
      const { discarded, restore } = useTranscriptsStore.getState();
      const last = [...discarded.keys()].pop();
      // With nothing to bring back, it undoes in the text as everywhere else.
      if (event.shiftKey || last === undefined) return;
      event.preventDefault();
      restore(last);
      return;
    }

    const id = row
      ? Number(row.dataset.row)
      : target === event.currentTarget
        ? selectedId
        : null;
    if (id === null) return;
    if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      // A key held down must not empty the list.
      if (!event.repeat) discard(id, row !== null);
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const all = rows();
    const at = all.findIndex((other) => Number(other.dataset.row) === id);
    const next = all[at + step];
    next?.focus();
    next?.click();
  };

  const tabStop = entries.some((entry) => entry.id === selectedId)
    ? selectedId
    : entries[0]?.id;
  const today = t("list.today");
  const words = { today, yesterday: t("list.yesterday") };
  const days = byDay(entries, (timestamp) =>
    dayName(timestamp, i18n.language, words),
  );
  const arriving = imports.length + reads.length > 0;
  // What is still on its way belongs to today, also before today has entries.
  if (arriving && days[0]?.[0] !== today) days.unshift([today, []]);

  return (
    <div
      ref={scroller}
      tabIndex={-1}
      onKeyDown={handleKeys}
      onScroll={() => void fetchNearEnd()}
      className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3 outline-none ${hidden ? "hidden" : ""}`}
    >
      {days.length === 0 && !loading && (
        <p className="px-2.5 pt-3 text-[13px] leading-[18px] text-quiet">
          {t("list.empty")}
        </p>
      )}
      {days.map(([day, items]) => (
        <section key={day}>
          <h2 className="px-2.5 pt-3 pb-1 text-[12px] leading-4 font-semibold text-quiet">
            {day}
          </h2>
          <ul aria-label={day} className="flex flex-col gap-px">
            {day === today &&
              imports.map((item) => (
                <ImportRow key={`link-${item.id}`} item={item} />
              ))}
            {day === today &&
              reads.map((file) => (
                <li key={`file-${file.id}`} className={ITEM}>
                  <div className={ROW}>
                    <RowIcon icon={FileAudio} />
                    <span className="min-w-0 flex-1">
                      <span title={file.name} className={TITLE}>
                        <bdi>{file.name}</bdi>
                      </span>
                      <span className={META}>{t("list.readingFile")}</span>
                    </span>
                  </div>
                </li>
              ))}
            {items.map((entry) => (
              <EntryRow
                key={entry.id}
                entry={entry}
                job={jobs[entry.id]}
                failed={entry.id in failures}
                unseen={unseen.has(entry.id)}
                selected={entry.id === selectedId}
                tabStop={entry.id === tabStop}
                onOpen={open}
                onDiscard={discard}
              />
            ))}
          </ul>
        </section>
      ))}
      {storage !== null && storage > 0 && !hasMore && entries.length > 0 && (
        <p className="px-2.5 pt-4 text-[12px] leading-4 text-quiet">
          {t("list.storage", {
            size: formatModelSize(storage / BYTES_PER_MB),
          })}
        </p>
      )}
    </div>
  );
};
