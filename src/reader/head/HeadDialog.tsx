import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import type { DocumentHead } from "@/bindings";
import { Button } from "@/ui/Button";
import { useReading } from "../reading";
import { useOpenNames } from "../review/OpenNames";
import { documentHead } from "./rules";

const ABOUT_SITTING = [
  "interviewer",
  "date",
  "place",
  "time",
  "duration",
] as const;
const ABOUT_PERSON = ["person", "age", "gender"] as const;

interface HeadDialogProps {
  onSave: (head: DocumentHead) => void;
  onClose: () => void;
}

/** Asks what the head of the "Uni" document says, before it is written. */
export const HeadDialog = ({ onSave, onClose }: HeadDialogProps) => {
  const { t, i18n } = useTranslation();
  const { entry } = useReading();
  const [head, setHead] = useState(() =>
    documentHead(entry, i18n.language, (minutes) =>
      t("head.minutes", { duration: minutes }),
    ),
  );
  const id = useId();
  const names = useOpenNames();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current!;
    const before = document.activeElement as HTMLElement | null;
    element.showModal();
    element.querySelector("input")!.focus();
    return () => {
      element.close();
      before?.focus();
    };
  }, []);

  const handleKeys = (event: KeyboardEvent) => {
    // The keys of the window below must not hear any of this.
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSave(head);
  };

  const field = (name: keyof DocumentHead) => (
    <div key={name} className="contents">
      <label htmlFor={`${id}-${name}`} className="leading-8">
        {t(`head.document.${name}`)}
      </label>
      <div className="min-w-0">
        <input
          id={`${id}-${name}`}
          value={head[name]}
          onChange={({ target }) =>
            setHead((old) => ({ ...old, [name]: target.value }))
          }
          aria-describedby={name === "person" ? `${id}-code` : undefined}
          dir="auto"
          autoComplete="off"
          className="h-8 w-full rounded-control border border-line bg-ground px-2 select-text"
        />
        {name === "person" && (
          <p id={`${id}-code`} className="mt-1 text-quiet">
            {t("head.document.personHint")}
          </p>
        )}
      </div>
    </div>
  );
  const grid = "grid grid-cols-[132px_1fr] items-start gap-x-3 gap-y-2";

  return (
    <dialog
      ref={dialog}
      role="dialog"
      aria-labelledby={`${id}-title`}
      onKeyDown={handleKeys}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="m-auto max-h-[calc(100vh-32px)] w-[min(460px,calc(100vw-32px))] flex-col overflow-hidden rounded-panel border border-line bg-ground p-0 text-start text-[13px] leading-[18px] text-print shadow-[0_18px_60px_rgb(0_0_0/0.3)] backdrop:bg-[rgb(0_0_0/0.32)] open:flex motion-safe:animate-fade dark:bg-side"
    >
      <form onSubmit={submit} className="flex min-h-0 flex-col">
        <header className="shrink-0 px-5 pt-4 pb-2">
          <h2
            id={`${id}-title`}
            className="text-[17px] leading-6 font-semibold"
          >
            {t("head.document.title")}
          </h2>
          <p className="mt-1 text-quiet">{t("head.document.help")}</p>
        </header>

        <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pt-1 pb-3">
          <div className={grid}>{ABOUT_SITTING.map(field)}</div>
          <fieldset className="mt-3">
            <legend className="mb-2 font-semibold">
              {t("head.document.asked")}
            </legend>
            <div className={grid}>{ABOUT_PERSON.map(field)}</div>
          </fieldset>
        </div>

        {names.count > 0 && (
          <p className="shrink-0 border-t border-line px-5 pt-3">
            {t("review.open", { count: names.count })}{" "}
            {names.start ? (
              <button
                type="button"
                tabIndex={0}
                onClick={() => {
                  onClose();
                  names.start?.();
                }}
                className="cursor-pointer rounded-chip text-accent underline underline-offset-2"
              >
                {t("review.openLink")}
              </button>
            ) : (
              <span className="text-quiet">{t("review.noAudio")}</span>
            )}
          </p>
        )}

        <footer
          className={`flex shrink-0 justify-end gap-2 px-5 py-3 ${names.count > 0 ? "" : "border-t border-line"}`}
        >
          {/* WebKit passes over buttons without a tab index. */}
          <Button tabIndex={0} onClick={onClose}>
            {t("head.cancel")}
          </Button>
          <Button tabIndex={0} type="submit" look="main">
            {t("head.export")}
            <span aria-hidden>↩</span>
          </Button>
        </footer>
      </form>
    </dialog>
  );
};
