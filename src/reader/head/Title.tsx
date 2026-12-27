import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Pencil } from "lucide-react";
import type { HistoryEntry } from "@/bindings";
import { entryTitle } from "@/shell/entryInfo";
import { useTranscriptsStore } from "@/stores/transcriptsStore";
import { IconButton } from "@/ui/Button";
import { nameToStore } from "./rules";

const TYPE = "text-[21px] leading-7 font-semibold";

/** The title, which turns into a field on a double click or by its pencil. */
export const Title = ({ entry }: { entry: HistoryEntry }) => {
  const { t } = useTranslation();
  const rename = useTranscriptsStore((state) => state.rename);
  const [draft, setDraft] = useState<string | null>(null);
  const pencil = useRef<HTMLButtonElement>(null);
  // Enter and Esc take the field away, which may also blur it.
  const open = useRef(false);
  const refocus = useRef(false);
  const title = entryTitle(entry);

  useEffect(() => {
    if (draft !== null || !refocus.current) return;
    refocus.current = false;
    pencil.current?.focus();
  }, [draft]);

  const edit = () => {
    open.current = true;
    setDraft(title);
  };

  const leave = (keep: boolean) => {
    if (!open.current) return;
    open.current = false;
    const name = keep && draft !== null ? nameToStore(draft, title) : null;
    setDraft(null);
    if (name !== null) void rename(entry.id, name);
  };

  const handleKeys = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key !== "Enter" && event.key !== "Escape") return;
    event.preventDefault();
    refocus.current = true;
    leave(event.key === "Enter");
  };

  if (draft !== null) {
    return (
      <input
        autoFocus
        dir="auto"
        value={draft}
        aria-label={t("head.name")}
        spellCheck={false}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={handleKeys}
        onBlur={() => leave(true)}
        className={`${TYPE} -mx-1.5 h-8 w-full min-w-0 rounded-control bg-fill px-1.5 select-text`}
      />
    );
  }
  return (
    <div className="group flex h-8 min-w-0 items-center gap-1">
      <h1
        onDoubleClick={edit}
        title={title}
        className={`${TYPE} min-w-0 truncate`}
      >
        <bdi>{title}</bdi>
      </h1>
      <IconButton
        ref={pencil}
        icon={Pencil}
        label={t("head.rename")}
        onClick={edit}
        className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
      />
    </div>
  );
};
