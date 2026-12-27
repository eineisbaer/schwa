import { useCallback, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Search, Settings } from "lucide-react";
import NoticeChip from "@/components/footer/NoticeChip";
import { Button } from "@/ui/Button";
import { RailList } from "./list/RailList";
import { SearchResults } from "./list/SearchResults";
import { useSearch } from "./list/useSearch";
import type { Section } from "./sections";

export interface SidebarProps {
  section: Section;
  onSectionChange: (section: Section) => void;
}

/** Every recording, by day, with a search through all of them. */
export const Sidebar = ({ section, onSectionChange }: SidebarProps) => {
  const { t } = useTranslation();
  const showTranscripts = useCallback(
    () => onSectionChange("transcripts"),
    [onSectionChange],
  );
  const [text, setText] = useState("");
  const answer = useSearch(text);
  const field = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);

  const emptyField = () => {
    setText("");
    field.current?.focus();
  };

  const handleKeys = (event: KeyboardEvent) => {
    if (event.key !== "ArrowDown") return;
    const first = results.current?.querySelector("button");
    if (!first) return;
    event.preventDefault();
    first.focus();
  };

  return (
    <aside className="flex min-h-0 min-w-0 flex-col border-e border-line bg-side pt-3">
      <div
        role="search"
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !text) return;
          event.preventDefault();
          emptyField();
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <label className="mx-2 mb-1 flex h-8 shrink-0 items-center gap-1.5 rounded-control bg-fill-strong px-2 text-quiet focus-within:bg-ground focus-within:ring-2 focus-within:ring-accent focus-within:ring-inset">
          <Search aria-hidden size={14} strokeWidth={1.75} />
          <input
            ref={field}
            type="search"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={handleKeys}
            placeholder={t("list.search")}
            aria-label={t("list.search")}
            spellCheck={false}
            autoComplete="off"
            className="min-w-0 flex-1 appearance-none bg-transparent p-0 text-[13px] leading-4 text-print outline-none select-text placeholder:text-quiet [&:placeholder-shown::-webkit-search-cancel-button]:hidden"
          />
        </label>
        {answer && (
          <SearchResults
            ref={results}
            answer={answer}
            onOpen={showTranscripts}
            onLeave={() => field.current?.focus()}
          />
        )}
        {/* Stays mounted, so it keeps its place while someone searches. */}
        <RailList hidden={answer !== null} onOpen={showTranscripts} />
      </div>
      <div className="flex shrink-0 items-center gap-1 border-t border-line p-2">
        <Button
          look="quiet"
          icon={Settings}
          aria-pressed={section !== "transcripts"}
          onClick={() => onSectionChange("settings")}
          className="min-w-0 flex-1 justify-start!"
        >
          {t("rail.settings")}
        </Button>
        <NoticeChip />
      </div>
    </aside>
  );
};
