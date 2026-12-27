import { useCallback, useEffect, useRef, useState } from "react";
import { Link2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { commands, type LinkItem } from "@/bindings";
import { askForFiles } from "@/components/settings/history/transcribeFiles";
import { useLinkImportsStore } from "@/stores/linkImportsStore";
import { Button } from "@/ui/Button";
import { useAddStore } from "./addStore";
import { looksLikeLink, splitLinks, type LinkProblem } from "./linkErrors";
import { LinkProblems } from "./LinkProblems";

const typesText = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest("input, textarea, [contenteditable]");

/** The wide field for a link, with the file picker at its end. */
export const LinkInput = ({
  hidden,
  onPasted,
}: {
  /** A recording takes its place; what it reads goes on. */
  hidden: boolean;
  /** A link was pasted somewhere in the window. */
  onPasted: () => void;
}) => {
  const { t } = useTranslation();
  const [value, setValue] = useState("");
  const [reading, setReading] = useState(false);
  const [problems, setProblems] = useState<LinkProblem[]>([]);
  const toolPercent = useLinkImportsStore((s) => s.toolPercent);
  // Cancelling moves this on, so a late answer is ignored.
  const run = useRef(0);
  const busy = useRef(false);
  /** The links being read, those pasted meanwhile at the end. */
  const asked = useRef<string[]>([]);
  const input = useRef<HTMLInputElement>(null);

  const read = useCallback(async (urls: string[]) => {
    if (urls.length === 0) return;
    if (busy.current) {
      const more = urls.filter(
        (url) => looksLikeLink(url) && !asked.current.includes(url),
      );
      // The loop below gets to them too.
      asked.current.push(...more);
      setValue(asked.current.join(" "));
      return;
    }
    setValue(urls.join(" "));
    if (!urls.every(looksLikeLink)) {
      setProblems([{ url: urls.join(" "), error: "not-link" }]);
      return;
    }
    const current = ++run.current;
    busy.current = true;
    setReading(true);
    setProblems([]);
    const failed: LinkProblem[] = [];
    const items: LinkItem[] = [];
    asked.current = [...urls];
    for (const url of asked.current) {
      try {
        const result = await commands.checkLink(url);
        if (current !== run.current) return;
        if (result.status !== "ok") {
          failed.push({ url, error: result.error });
        } else if (result.data.items.length === 0) {
          failed.push({ url, error: "empty" });
        } else {
          items.push(...result.data.items);
        }
      } catch (error) {
        if (current !== run.current) return;
        failed.push({ url, error: String(error) });
      }
    }
    failed.forEach(({ url, error }) =>
      console.error(`Failed to read ${url}:`, error),
    );
    busy.current = false;
    setReading(false);
    setProblems(failed);
    setValue(failed.map(({ url }) => url).join(" "));
    if (items.length > 0) useAddStore.getState().ask({ links: items });
  }, []);

  const cancel = () => {
    run.current++;
    busy.current = false;
    setReading(false);
    input.current?.focus();
  };

  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      if (event.defaultPrevented || typesText(event.target)) return;
      const links = splitLinks(event.clipboardData?.getData("text") ?? "");
      if (links.length === 0 || !links.every(looksLikeLink)) return;
      event.preventDefault();
      onPasted();
      void read(links);
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [onPasted, read]);

  // Trying again cannot turn something else into a link.
  const failed = problems.some(({ error }) => error !== "not-link");

  return (
    <div className={`min-w-0 flex-1 ${hidden ? "hidden" : ""}`}>
      <form
        className="flex h-9 items-center gap-2 rounded-control border border-line bg-fill ps-2.5 pe-1 focus-within:border-accent focus-within:bg-ground"
        onSubmit={(event) => {
          event.preventDefault();
          void read(splitLinks(value));
        }}
      >
        <Link2 aria-hidden size={16} className="shrink-0 text-quiet" />
        <input
          ref={input}
          type="text"
          value={value}
          readOnly={reading}
          aria-busy={reading}
          aria-label={t("add.field")}
          placeholder={t("add.field")}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          onChange={(event) => {
            setValue(event.target.value);
            setProblems([]);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            if (reading) cancel();
            else {
              setValue("");
              setProblems([]);
            }
          }}
          onPaste={(event) => {
            const text = event.clipboardData.getData("text").trim();
            const lines = text.split(/\s*[\r\n]+\s*/).filter(Boolean);
            // A single word of text is pasted as usual, to be edited.
            if (lines.length < 2 && !looksLikeLink(text)) return;
            event.preventDefault();
            void read(lines.flatMap(splitLinks));
          }}
          className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-ellipsis text-print outline-none select-text placeholder:text-quiet read-only:text-quiet"
        />
        {value.trim() && !reading ? (
          <Button look="main" type="submit" className="!h-7">
            {t(failed ? "add.retry" : "add.next")} <span aria-hidden>↩</span>
          </Button>
        ) : (
          <Button
            look="quiet"
            className="!h-7"
            onClick={() => void askForFiles()}
          >
            {t("add.chooseFile")}
          </Button>
        )}
      </form>

      <div aria-live="polite" className="max-h-40 overflow-y-auto text-[13px]">
        {reading && (
          <div className="mt-1.5 flex items-center gap-3">
            <p className="min-w-0 flex-1 text-quiet">
              {toolPercent === null
                ? t("add.reading")
                : t("add.readingHelper", { percent: toolPercent })}
            </p>
            <Button className="!h-7" onClick={cancel}>
              {t("add.cancel")}
            </Button>
          </div>
        )}
        {problems.length > 0 && <LinkProblems problems={problems} />}
      </div>
    </div>
  );
};
