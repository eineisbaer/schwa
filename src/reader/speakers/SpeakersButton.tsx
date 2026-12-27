import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, LoaderCircle, Users } from "lucide-react";
import { commands } from "@/bindings";
import { SPEAKER_MODEL_ID, useHelperModel } from "@/hooks/useHelperModel";
import i18n from "@/i18n";
import { formatModelSize } from "@/lib/utils/format";
import { notify, useNoticeStore } from "@/stores/noticeStore";
import { useTranscriptsStore } from "@/stores/transcriptsStore";
import { Button } from "@/ui/Button";
import { Popover } from "@/ui/Popover";
import { saveOpenEdits } from "../edit/openEditors";
import { useReading } from "../reading";
import { SpeakerList } from "./SpeakerList";
import { voiceColor, voiceShares } from "./voices";

const checkModel = async () => (await commands.getSpeakerModel()).downloaded;
const fetchModel = () => commands.downloadSpeakerModel();

/** Also runs on after the recording it was asked for is no longer open. */
const separate = async (id: number) => {
  // Separating takes the words as they are stored when it starts.
  await saveOpenEdits(id);
  const error = await useTranscriptsStore.getState().separateSpeakers(id);
  if (error === null) return;
  const oneVoice = error === "one-speaker";
  notify({
    level: oneVoice ? "info" : "error",
    title: i18n.t(
      oneVoice
        ? "speakers.oneVoice"
        : error === "busy"
          ? "speakers.busy"
          : "speakers.failed",
    ),
    action: oneVoice
      ? undefined
      : {
          label: i18n.t("speakers.retry"),
          onClick: () => {
            useNoticeStore.getState().hide();
            void separate(id);
          },
        },
  });
};

/** One click separates; the first time, the model for it is offered. */
const SeparateButton = () => {
  const { t } = useTranslation();
  const { entry, job } = useReading();
  const separating = useTranscriptsStore((state) =>
    state.separating.has(entry.id),
  );
  const model = useHelperModel(SPEAKER_MODEL_ID, checkModel, fetchModel);
  const [size, setSize] = useState("");
  useEffect(() => {
    void commands
      .getSpeakerModel()
      .then(({ size_mb }) => setSize(formatModelSize(size_mb)));
  }, []);

  const loadAndSeparate = async () => {
    const { id } = entry;
    await model.download();
    // Cancelled or failed otherwise; the download says so itself.
    if (await checkModel()) await separate(id);
  };

  if (separating) {
    return (
      // It is busy, not unavailable: as readable as ever.
      <Button disabled role="status" className="disabled:opacity-100!">
        <LoaderCircle
          aria-hidden
          size={16}
          strokeWidth={1.75}
          className="motion-safe:animate-spin"
        />
        {t("speakers.separating")}
      </Button>
    );
  }
  if (model.downloaded !== false) {
    return (
      <Button icon={Users} disabled={!!job} onClick={() => separate(entry.id)}>
        {t("speakers.separate")}
      </Button>
    );
  }
  const loading = t("speakers.loading", { percent: model.percent });
  return (
    <Popover
      role="dialog"
      label={t("speakers.separate")}
      width={300}
      trigger={(props) => (
        <Button {...props} icon={Users} disabled={!!job}>
          {model.downloading ? loading : t("speakers.separate")}
        </Button>
      )}
    >
      {() => (
        <div className="p-1.5">
          <p>{t("speakers.needsModel", { size })}</p>
          {model.downloading ? (
            <div className="mt-2.5 flex items-center gap-2.5">
              <span
                role="progressbar"
                aria-label={loading}
                aria-valuenow={model.percent}
                className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-fill-strong"
              >
                <span
                  className="block h-full bg-accent"
                  style={{ width: `${model.percent}%` }}
                />
              </span>
              <span className="tabular-nums">{model.percent} %</span>
              <Button onClick={model.cancel}>{t("speakers.cancel")}</Button>
            </div>
          ) : (
            <Button look="main" className="mt-2.5" onClick={loadAndSeparate}>
              {t("speakers.load")}
            </Button>
          )}
        </div>
      )}
    </Popover>
  );
};

/** Tells the voices apart, and then shows them. */
export const SpeakersButton = () => {
  const { t } = useTranslation();
  const { cues, names, player, job } = useReading();
  // Without times nobody knows which words fall to which voice.
  if (!cues) return null;
  // Separating listens to the recording.
  if (names.length === 0) return player.missing ? null : <SeparateButton />;

  const shares = voiceShares(cues, names);
  return (
    <Popover
      role="dialog"
      label={t("speakers.list")}
      width={320}
      trigger={(props) => (
        <Button {...props} disabled={!!job}>
          <span aria-hidden className="flex gap-0.5">
            {shares.slice(0, 6).map(({ voice }) => (
              <span
                key={voice}
                className="size-2 rounded-full"
                style={{ background: voiceColor(voice) }}
              />
            ))}
          </span>
          {t("speakers.count", { count: shares.length })}
          <ChevronDown aria-hidden size={14} strokeWidth={2} />
        </Button>
      )}
    >
      {(close) => <SpeakerList close={close} />}
    </Popover>
  );
};
