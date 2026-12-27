import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { commands } from "@/bindings";
import { useSettings } from "@/hooks/useSettings";
import { formatModelSize } from "@/lib/utils/format";
import { ModelChoices } from "@/models/ModelChoices";
import { preselect } from "@/models/models";
import { formatDuration } from "@/shell/duration";
import { useModelStore } from "@/stores/modelStore";
import { useNoticeStore } from "@/stores/noticeStore";
import { Button } from "@/ui/Button";
import { useAddStore, type Asked } from "./addStore";
import { contents } from "./contents";
import { lastAnswer, rememberAnswer } from "./lastAnswer";
import { useOrders } from "./ordersStore";
import { discardRecording } from "./recording";

interface StartPanelProps {
  /** Something is being transcribed, so the list should be on screen. */
  onStarted: () => void;
}

/** The size of the model that tells voices apart, if it is still to load. */
const useSpeakerModelSize = () => {
  const [size, setSize] = useState<number | null>(null);
  useEffect(() => {
    void commands
      .getSpeakerModel()
      .then(({ downloaded, size_mb }) => setSize(downloaded ? null : size_mb));
  }, []);
  return size;
};

const Question = ({ asked, onStarted }: StartPanelProps & { asked: Asked }) => {
  const { t } = useTranslation();
  const [last] = useState(lastAnswer);
  const micLost = useNoticeStore((state) =>
    state.notices.some(({ code }) => code === "MicrophoneLost"),
  );
  const models = useModelStore((state) => state.models);
  const dictation = useModelStore((state) => state.currentModel);
  const separates = useSettings().getSetting("separate_speakers") ?? false;
  const [picked, setPicked] = useState<string | null>(null);
  const [wanted, setWanted] = useState<boolean | null>(null);
  const model = picked ?? preselect(models, last?.model ?? null, dictation);
  const speakers = wanted ?? last?.speakers ?? separates;
  const speakerSize = useSpeakerModelSize();
  const dialog = useRef<HTMLDialogElement>(null);
  const startKey = useRef<HTMLButtonElement>(null);
  const { names, more, lengthMs } = contents(asked, t("add.newRecording"));

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    // From the chosen model, the arrows change it and Enter starts.
    const chosen = element.querySelector<HTMLElement>(
      "[role=radio][aria-checked=true]",
    );
    (chosen ?? startKey.current)?.focus();
    return () => element.close();
  }, []);

  const start = () => {
    if (!model) return;
    const choice = { model, speakers };
    rememberAnswer(choice);
    useAddStore.getState().dismiss();
    useOrders.getState().start({ asked }, choice);
    onStarted();
  };

  const cancel = async () => {
    if (asked.recording !== null && !(await discardRecording())) return;
    useAddStore.getState().dismiss();
  };

  const handleKeys = (event: KeyboardEvent) => {
    // The keys of the window below must not hear any of this.
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      void cancel();
      return;
    }
    // On a choice or the switch, Enter starts; on a button it presses that.
    const role = (event.target as Element).getAttribute("role");
    if (
      event.key === "Enter" &&
      (role === "radio" || role === "switch" || role === "dialog")
    ) {
      event.preventDefault();
      start();
    }
  };

  return (
    <dialog
      ref={dialog}
      role="dialog"
      aria-labelledby="start-title"
      tabIndex={-1}
      onKeyDown={handleKeys}
      onCancel={(event) => {
        event.preventDefault();
        void cancel();
      }}
      className="m-auto max-h-[min(660px,calc(100vh-32px))] w-[min(480px,calc(100vw-32px))] flex-col overflow-hidden rounded-panel border border-line bg-ground p-0 text-[13px] leading-[18px] text-print shadow-[0_18px_60px_rgb(0_0_0/0.3)] outline-none backdrop:bg-[rgb(0_0_0/0.32)] open:flex motion-safe:animate-fade dark:bg-side"
    >
      <header className="shrink-0 px-5 pt-4 pb-3">
        <h2 id="start-title" className="text-[17px] leading-6 font-semibold">
          {t("add.title")}
        </h2>
        <ul className="mt-1.5">
          {names.map((name, index) => (
            <li key={index} className="flex gap-2 text-quiet">
              <span className="truncate" dir="auto" title={name}>
                {name}
              </span>
              {names.length === 1 && more === 0 && lengthMs !== null && (
                <span className="shrink-0" dir="ltr">
                  {formatDuration(lengthMs / 1000)}
                </span>
              )}
            </li>
          ))}
          {more > 0 && (
            <li className="text-quiet">{t("add.more", { count: more })}</li>
          )}
        </ul>
        {/* Said here too: the notice's pop-up lies under this dialog. */}
        {micLost && asked.recording !== null && (
          <p role="alert" className="mt-1.5 text-error">
            {t("add.micLost")}
          </p>
        )}
      </header>

      <div className="min-h-0 overflow-y-auto overscroll-contain px-2.5 py-0.5">
        <ModelChoices
          role="radio"
          value={model}
          lengthMs={lengthMs}
          onChoose={setPicked}
        />
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={speakers}
        onClick={() => setWanted(!speakers)}
        className="group mx-2.5 mt-1.5 flex shrink-0 cursor-pointer items-center gap-3 rounded-control px-2.5 py-2 text-start hover:bg-fill focus-visible:-outline-offset-2"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{t("add.speakers")}</span>
          <span className="block text-quiet">
            {speakerSize === null
              ? t("add.speakersAbout")
              : t("add.speakersLoad", {
                  size: formatModelSize(speakerSize),
                })}
          </span>
        </span>
        <span
          aria-hidden
          className="flex h-[22px] w-[38px] shrink-0 rounded-full bg-edge p-0.5 group-aria-checked:justify-end group-aria-checked:bg-accent"
        >
          <span className="size-[18px] rounded-full bg-white shadow-[0_1px_2px_rgb(0_0_0/0.3)]" />
        </span>
      </button>

      <footer className="mt-2 flex shrink-0 justify-end gap-2 border-t border-line px-5 py-3">
        <Button onClick={() => void cancel()}>
          {t("add.cancel")}
          <kbd aria-hidden className="font-sans text-[11px] text-quiet">
            {t("add.escape")}
          </kbd>
        </Button>
        <Button ref={startKey} look="main" disabled={!model} onClick={start}>
          {t("add.start")}
          <span aria-hidden>↩</span>
        </Button>
      </footer>
    </dialog>
  );
};

/** Asks for the model and the speakers before anything is transcribed. */
export const StartPanel = ({ onStarted }: StartPanelProps) => {
  const asked = useAddStore((state) => state.asked);
  return asked && <Question asked={asked} onStarted={onStarted} />;
};
