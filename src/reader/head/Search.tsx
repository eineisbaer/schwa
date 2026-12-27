import { useEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp, Search as Magnifier, X } from "lucide-react";
import { IconButton } from "@/ui/Button";
import { useReading } from "../reading";
import { useViewStore } from "../viewStore";
import { stepHit } from "./rules";

/** The field that marks hits while typing and goes from one to the next. */
export const SearchField = ({
  input,
  onClose,
}: {
  input: RefObject<HTMLInputElement>;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const { hits } = useReading();
  const query = useViewStore((state) => state.query);
  const hit = useViewStore((state) => state.hit);
  const search = useViewStore((state) => state.search);

  // Another view or writing style may have fewer hits.
  useEffect(() => {
    if (hits.length > 0 && hit >= hits.length) search(query, hits.length - 1);
  }, [hits.length, hit, query, search]);

  const go = (by: number) => search(query, stepHit(hit, hits.length, by));

  const handleKeys = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };

  return (
    <div
      role="search"
      onKeyDown={handleKeys}
      // A click beside the field, on an arrow say, leaves the typing where it is.
      onMouseDown={(event) => {
        if (event.target === input.current) return;
        event.preventDefault();
        input.current?.focus();
      }}
      className="ms-auto flex h-8 max-w-[340px] min-w-0 flex-1 items-center rounded-control bg-fill ps-2.5 focus-within:outline-2 focus-within:outline-accent"
    >
      <Magnifier aria-hidden size={15} className="shrink-0 text-quiet" />
      <input
        ref={input}
        dir="auto"
        value={query}
        aria-label={t("head.search")}
        placeholder={t("head.search")}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => search(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          go(event.shiftKey ? -1 : 1);
        }}
        className="h-full w-0 min-w-0 flex-1 bg-transparent px-2 text-[13px] outline-none select-text placeholder:text-quiet focus-visible:outline-none"
      />
      <span
        role="status"
        dir="auto"
        className="shrink-0 pe-1 text-[12px] whitespace-nowrap text-quiet tabular-nums"
      >
        {query.trim() &&
          (hits.length > 0
            ? t("head.count", {
                current: Math.min(hit, hits.length - 1) + 1,
                total: hits.length,
              })
            : t("head.none"))}
      </span>
      <IconButton
        icon={ChevronUp}
        label={t("head.previous")}
        disabled={hits.length === 0}
        onClick={() => go(-1)}
        className="w-7!"
      />
      <IconButton
        icon={ChevronDown}
        label={t("head.next")}
        disabled={hits.length === 0}
        onClick={() => go(1)}
        className="w-7!"
      />
      <IconButton
        icon={X}
        label={t("head.closeSearch")}
        onClick={onClose}
        className="w-7!"
      />
    </div>
  );
};
