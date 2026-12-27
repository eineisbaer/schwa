import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ask } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { commands, type ToolStatus } from "@/bindings";
import { Button } from "@/components/ui/Button";
import { SettingsGroup } from "@/components/ui/SettingsGroup";
import { Switch } from "@/components/ui/Switch";
import { TextLink } from "@/components/ui/TextLink";
import { PostProcessingSettings } from "@/components/settings/post-processing/PostProcessingSettings";
import {
  LANGUAGE_DETECTOR_SIZE,
  useLanguageDetector,
} from "@/hooks/useLanguageDetector";
import {
  SPEAKER_MODEL_ID,
  useHelperModel,
  type HelperModel,
} from "@/hooks/useHelperModel";
import { useSettings } from "@/hooks/useSettings";
import { formatModelSize } from "@/lib/utils/format";
import { notify } from "@/stores/noticeStore";
import { Page } from "./Page";

const FFMPEG_PAGE = "https://ffmpeg.org/download.html";

/** Asks again on focus: the tools get installed in another window. */
const useToolStatus = () => {
  const [status, setStatus] = useState<ToolStatus | "failed" | null>(null);
  const check = useCallback(async () => {
    try {
      const result = await commands.getToolStatus();
      setStatus(result.status === "ok" ? result.data : "failed");
    } catch (error) {
      console.error("Failed to check the helper programs:", error);
      setStatus("failed");
    }
  }, []);
  useEffect(() => {
    void check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [check]);
  return { status, check };
};

const Module = ({
  name,
  about,
  state,
  action,
  children,
}: {
  name: string;
  about: string;
  state: React.ReactNode;
  action?: React.ReactNode;
  children?: React.ReactNode;
}) => (
  <div className="py-2.5">
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0 flex-1">
        <h2 className="font-medium">{name}</h2>
        <p className="text-[12px] leading-4 text-quiet">{about}</p>
        <p role="status" className="mt-1 text-[12px] leading-4 font-medium">
          {state}
        </p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
    {children}
  </div>
);

const ToolModule = ({
  id,
  tools,
  action,
  children,
}: {
  id: "links" | "formats";
  tools: ReturnType<typeof useToolStatus>;
  action?: (status: ToolStatus) => React.ReactNode;
  /** What to say once the question is answered. */
  children: (status: ToolStatus) => React.ReactNode;
}) => {
  const { t } = useTranslation();
  const { status, check } = tools;
  return (
    <Module
      name={t(`pages.modules.${id}.name`)}
      about={t(`pages.modules.${id}.about`)}
      state={
        status === null ? (
          <span className="text-quiet">{t("pages.modules.checking")}</span>
        ) : status === "failed" ? (
          <span className="text-error">{t("pages.modules.checkFailed")}</span>
        ) : (
          children(status)
        )
      }
      action={
        status === "failed" ? (
          <Button variant="secondary" onClick={() => void check()}>
            {t("pages.modules.checkAgain")}
          </Button>
        ) : (
          status && action?.(status)
        )
      }
    />
  );
};

const AiModule = () => {
  const { t } = useTranslation();
  const { getSetting, updateSetting, isUpdating } = useSettings();
  const enabled = getSetting("post_process_enabled") ?? false;
  const name = t("pages.modules.ai.name");

  return (
    <>
      <SettingsGroup>
        <Module
          name={name}
          about={t("pages.modules.ai.about")}
          state={t(enabled ? "pages.modules.on" : "pages.modules.off")}
          action={
            <Switch
              ariaLabel={name}
              checked={enabled}
              onChange={(on) => updateSetting("post_process_enabled", on)}
              disabled={isUpdating("post_process_enabled")}
            />
          }
        />
      </SettingsGroup>
      {enabled && <PostProcessingSettings />}
    </>
  );
};

/** The download key and state of a module that is a model. */
const useDownloadKey = (
  { downloaded, downloading, percent, download, cancel }: HelperModel,
  size: string,
) => {
  const { t } = useTranslation();
  const state = downloading ? (
    t("pages.modules.downloading", { percent })
  ) : downloaded === null ? (
    <span className="text-quiet">{t("pages.modules.checking")}</span>
  ) : downloaded ? null : (
    t("pages.modules.notDownloaded", { size })
  );
  const key = downloading ? (
    <Button variant="secondary" onClick={cancel}>
      {t("pages.modules.cancel")}
    </Button>
  ) : (
    downloaded === false && (
      <Button variant="secondary" onClick={download}>
        {t("pages.modules.download")}
      </Button>
    )
  );
  return { state, key };
};

const checkSpeakerModel = async () =>
  (await commands.getSpeakerModel()).downloaded;
const fetchSpeakerModel = () => commands.downloadSpeakerModel();

const SpeakersModule = () => {
  const { t } = useTranslation();
  const { getSetting, updateSetting, isUpdating } = useSettings();
  const model = useHelperModel(
    SPEAKER_MODEL_ID,
    checkSpeakerModel,
    fetchSpeakerModel,
  );
  const [size, setSize] = useState("");
  useEffect(() => {
    void commands
      .getSpeakerModel()
      .then(({ size_mb }) => setSize(formatModelSize(size_mb)));
  }, []);
  const { state, key } = useDownloadKey(model, size);
  const enabled = getSetting("separate_speakers") ?? false;
  const name = t("pages.modules.speakers.name");
  const ready = state === null;

  const remove = async () => {
    const sure = await ask(t("pages.modules.speakers.confirmDelete"), {
      kind: "warning",
      okLabel: t("pages.modules.speakers.delete"),
      cancelLabel: t("pages.modules.cancel"),
    });
    if (!sure) return;
    const result = await commands.deleteSpeakerModel();
    if (result.status !== "ok") {
      notify({
        title: t("pages.modules.speakers.deleteFailed"),
        detail: result.error,
      });
    }
    await model.refresh();
  };

  return (
    <Module
      name={name}
      about={t("pages.modules.speakers.about")}
      state={
        state ??
        t(
          enabled
            ? "pages.modules.speakers.auto"
            : "pages.modules.speakers.off",
        )
      }
      action={
        ready ? (
          <Switch
            ariaLabel={t("pages.modules.speakers.autoLabel")}
            checked={enabled}
            onChange={(on) => updateSetting("separate_speakers", on)}
            disabled={isUpdating("separate_speakers")}
          />
        ) : (
          key
        )
      }
    >
      {ready && (
        <TextLink onClick={() => void remove()}>
          {t("pages.modules.speakers.deleteModel", { size })}
        </TextLink>
      )}
    </Module>
  );
};

const DetectorModule = () => {
  const { t } = useTranslation();
  const { state, key } = useDownloadKey(
    useLanguageDetector(),
    LANGUAGE_DETECTOR_SIZE,
  );

  return (
    <Module
      name={t("pages.modules.detector.name")}
      about={t("pages.modules.detector.about")}
      state={state ?? t("pages.modules.detector.ready")}
      action={key}
    />
  );
};

export const ModulesPage = () => {
  const { t } = useTranslation();
  const tools = useToolStatus();

  return (
    <Page>
      <SettingsGroup>
        <ToolModule id="links" tools={tools}>
          {({ yt_dlp: version }) =>
            version
              ? t("pages.modules.links.ready", { version })
              : t("pages.modules.links.later")
          }
        </ToolModule>
        <ToolModule
          id="formats"
          tools={tools}
          action={({ ffmpeg }) =>
            !ffmpeg && (
              <Button variant="secondary" onClick={() => openUrl(FFMPEG_PAGE)}>
                {t("pages.modules.formats.get")}
              </Button>
            )
          }
        >
          {({ ffmpeg }) =>
            ffmpeg ? (
              t("pages.modules.formats.ready")
            ) : (
              <span className="text-warning">
                {t("pages.modules.formats.missing")}
              </span>
            )
          }
        </ToolModule>
        <SpeakersModule />
        <DetectorModule />
      </SettingsGroup>
      <AiModule />
    </Page>
  );
};
