import { forwardRef, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useTranscriptsStore } from "@/stores/transcriptsStore";
import { entryTitle } from "../entryInfo";
import { clockTime, dayName } from "./format";
import type { Answer } from "./search";

interface SearchResultsProps {
  answer: Answer;
  onOpen: () => void;
  /** Arrow up from the first result. */
  onLeave: () => void;
}

export const SearchResults = forwardRef<HTMLDivElement, SearchResultsProps>(
  ({ answer, onOpen, onLeave }, ref) => {
    const { t, i18n } = useTranslation();
    const entries = useTranscriptsStore((state) => state.entries);
    const selectedId = useTranscriptsStore((state) => state.selectedId);
    const openAt = useTranscriptsStore((state) => state.openAt);
    const words = { today: t("list.today"), yesterday: t("list.yesterday") };
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const found = (answer.hits ?? []).flatMap((hit) => {
      const entry = byId.get(hit.id);
      return entry ? [{ hit, entry }] : [];
    });

    const move = (event: KeyboardEvent<HTMLDivElement>) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const rows = [...event.currentTarget.querySelectorAll("button")];
      const at = rows.indexOf(event.target as HTMLButtonElement);
      if (at + step < 0) onLeave();
      else rows[at + step]?.focus();
    };

    return (
      <div
        ref={ref}
        onKeyDown={move}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-1 pb-3"
      >
        <p role="status" className="sr-only">
          {found.length > 0 && `${t("list.results")}: ${found.length}`}
        </p>
        {found.length === 0 ? (
          <p role="status" className="px-2 py-3 text-[13px] text-quiet">
            {t(answer.hits ? "list.nothingFound" : "list.searchFailed")}
          </p>
        ) : (
          <ul aria-label={t("list.results")}>
            {found.map(({ hit, entry }) => {
              const more = hit.count - 1;
              return (
                <li key={hit.id}>
                  <button
                    type="button"
                    aria-current={hit.id === selectedId || undefined}
                    onClick={(event) => {
                      // WebKit does not focus a clicked button by itself.
                      event.currentTarget.focus({ preventScroll: true });
                      openAt(hit.id, {
                        atMs: hit.at_ms,
                        query: answer.query,
                      });
                      onOpen();
                    }}
                    className="block w-full cursor-pointer rounded-control px-2.5 py-2 text-start text-[12px] leading-4 text-quiet hover:bg-fill focus-visible:-outline-offset-2 aria-[current]:bg-accent-wash"
                  >
                    <span className="line-clamp-2 text-[13px] leading-[17px] font-medium break-words text-print">
                      <bdi>{entryTitle(entry)}</bdi>
                    </span>
                    {hit.hit ? (
                      <span className="mt-0.5 line-clamp-3 break-words">
                        <bdi>
                          {hit.before && "… "}
                          {hit.before}
                          <mark className="rounded-[3px] bg-mark text-print">
                            {hit.hit}
                          </mark>
                          {hit.after}
                          {hit.after && " …"}
                        </bdi>
                      </span>
                    ) : (
                      <span className="mt-0.5 block">
                        {dayName(entry.timestamp, i18n.language, words)},{" "}
                        {clockTime(entry.timestamp, i18n.language)}
                      </span>
                    )}
                    {more > 0 && (
                      <span className="mt-0.5 block font-medium">
                        <bdi>
                          {t(more === 1 ? "list.moreOne" : "list.moreMany", {
                            count: more,
                          })}
                        </bdi>
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  },
);
SearchResults.displayName = "SearchResults";
