import { useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { commands, type ChineseScript } from "@/bindings";
import { useOsType } from "@/hooks/useOsType";
import { useSettings } from "@/hooks/useSettings";
import {
  isChinese,
  type ChineseScriptChoice,
} from "@/lib/utils/languageSuggestions";
import { formatModelSize } from "@/lib/utils/format";
import { useModelStore } from "@/stores/modelStore";
import { Button } from "@/ui/Button";
import { autoPick } from "./autoPick";
import { downloadPick } from "./downloadPick";
import { DownloadLine } from "./DownloadStatus";
import {
  STEP_ORDER,
  clearOnboardingProgress,
  normalizeStep,
  useOnboardingStore,
  type OnboardingStep,
} from "./onboardingStore";
import { Panel } from "./Panel";
import { Languages } from "./screens/Languages";
import { Permissions, PermissionsAction } from "./screens/Permissions";
import { TryIt } from "./screens/TryIt";
import { selectWhenDownloaded } from "./selectWhenDownloaded";
import { useOnboardingModels } from "./useOnboardingModels";
import { usePermissions } from "./usePermissions";

interface OnboardingFlowProps {
  /** Debug preview: inert (no prompts, downloads or setting writes). */
  preview?: boolean;
  /** The screen a preview opens on. */
  previewStep?: OnboardingStep;
  /** Called after the last screen, to show the window. */
  onComplete: () => void;
}

// The backend's chinese_script values for the script picked in step one.
const SCRIPT_SETTING: Record<ChineseScriptChoice, ChineseScript> = {
  "zh-Hans": "simplified",
  "zh-Hant": "traditional_tw",
  "zh-HK": "traditional_hk",
};

/** The three steps of the first start. A relaunch or quit resumes. */
export const OnboardingFlow = ({
  preview = false,
  previewStep,
  onComplete,
}: OnboardingFlowProps) => {
  const { t } = useTranslation();
  const store = useOnboardingStore();
  const { settings, updateSetting } = useSettings();
  const permissions = usePermissions(preview);
  const osType = useOsType();
  const models = useOnboardingModels(store.languages);
  const currentModel = useModelStore((s) => s.currentModel);
  const selectModel = useModelStore((s) => s.selectModel);

  // Once models load: start from an on-disk model if there is one, or resume a
  // download cut off by a quit or relaunch. Reads the store since reset() runs
  // first.
  useEffect(() => {
    if (preview || !models.offered.length) return;
    const { downloadId } = useOnboardingStore.getState();
    if (downloadId) {
      const model = models.offered.find((m) => m.id === downloadId);
      const info = model && models.infoFor(model);
      // Asks the store too: StrictMode runs this twice on one render's state.
      if (
        model &&
        info &&
        models.downloadState(model).state === "none" &&
        !useModelStore.getState().isModelDownloading(info.id)
      )
        models.startDownload(model);
      return;
    }
    const onDisk = models.offered.filter(
      (m) => models.infoFor(m)?.is_downloaded,
    );
    if (!onDisk.length) return;
    const selected = models.catalogFor(settings?.selected_model ?? "");
    const chosen =
      onDisk.find((m) => m.id === selected?.id) ??
      onDisk.find((m) => models.picks.some((p) => p.model.id === m.id)) ??
      onDisk[0];
    store.set({ downloadId: chosen.id });
    // Decided once the model list is in.
  }, [models.offered.length]);

  // Select the picked model as soon as it's on disk, so step three can use it.
  const downloaded = models.offered.find((m) => m.id === store.downloadId);
  const downloadedInfo = downloaded && models.infoFor(downloaded);
  useEffect(() => {
    if (preview || !downloadedInfo?.is_downloaded) return;
    if (currentModel !== downloadedInfo.id) selectModel(downloadedInfo.id);
  }, [
    preview,
    downloadedInfo?.id,
    downloadedInfo?.is_downloaded,
    currentModel,
    selectModel,
  ]);

  // Step three teaches hold and tap, which only hold_or_toggle supports;
  // settings migrated from push_to_talk may still be Toggle or PushToTalk.
  const activationSet = useRef(false);
  const activation = settings?.shortcut_activation;
  useEffect(() => {
    if (preview || !activation || activationSet.current) return;
    activationSet.current = true;
    if (activation !== "hold_or_toggle")
      updateSetting("shortcut_activation", "hold_or_toggle");
  }, [preview, activation]);

  // Before first paint so a preview never shows the saved step.
  useLayoutEffect(() => {
    store.reset(preview);
    if (preview && previewStep) store.set({ step: normalizeStep(previewStep) });
    return () => {
      if (preview) store.reset(false);
    };
    // Once per mount.
  }, []);

  const step = STEP_ORDER.includes(store.step) ? store.step : STEP_ORDER[0];

  /** The model for the picked languages, given the one picked so far. */
  const modelFor = (downloadId: string | null) =>
    autoPick(
      models.offered.find((m) => m.id === downloadId),
      models.picks,
      store.languages,
      models.offered.filter((m) => models.infoFor(m)?.is_downloaded),
    );
  const startModel = (id: string) => {
    const { downloadId } = useOnboardingStore.getState();
    if (!preview) downloadPick(models, id, downloadId);
    store.set({ downloadId: id });
  };

  // Past step one a model is on its way, also after a relaunch. Reads the store
  // since the on-disk effect above may have just picked one.
  const pastLanguages = step !== "welcome";
  useEffect(() => {
    if (preview || !pastLanguages) return;
    const { downloadId } = useOnboardingStore.getState();
    const model = modelFor(downloadId);
    if (model && model.id !== downloadId) startModel(model.id);
  }, [preview, pastLanguages, models.offered.length]);
  const download = preview
    ? ({ state: "ready" } as const)
    : models.downloadState(downloaded);

  if (!permissions.checked) return null;

  const index = STEP_ORDER.indexOf(step);
  const go = (to: OnboardingStep) => store.set({ step: to });
  const next = () => go(STEP_ORDER[index + 1]);
  const panel = {
    step: index + 1,
    count: STEP_ORDER.length,
    onBack: index > 0 ? () => go(STEP_ORDER[index - 1]) : undefined,
  };
  const downloadLine = (
    <DownloadLine
      download={download}
      onRetry={() => downloaded && startModel(downloaded.id)}
    />
  );

  const saveLanguages = () => {
    if (preview) return;
    const { languages, script } = useOnboardingStore.getState();
    // The model's own Language stays as is; effective_language uses these.
    updateSetting("spoken_languages", languages);
    if (languages.some(isChinese))
      updateSetting("chinese_script", SCRIPT_SETTING[script]);
  };

  const finish = async () => {
    // Saved only now: each login item change posts a macOS notification.
    if (!preview) {
      await updateSetting("autostart_enabled", store.atLogin);
      await commands.completeOnboarding();
      if (downloadedInfo)
        selectWhenDownloaded(useModelStore, downloadedInfo.id);
    }
    onComplete();
    // After the window replaces the flow, so step one doesn't flash.
    if (!preview) clearOnboardingProgress();
  };

  if (step === "welcome") {
    // Said before "Weiter" starts a download.
    const model = modelFor(store.downloadId);
    const info = model && models.infoFor(model);
    const size =
      info && model?.id !== store.downloadId && !info.is_downloaded
        ? formatModelSize(info.size_mb)
        : undefined;
    return (
      <Panel
        key={step}
        {...panel}
        title={t("start.languages.title")}
        sub={t("start.languages.sub")}
        status={
          size ? (
            <span>{t("start.download.later", { size })}</span>
          ) : (
            downloadLine
          )
        }
        actions={
          <Button
            autoFocus
            look="main"
            disabled={!store.languages.length}
            onClick={() => {
              saveLanguages();
              next();
            }}
          >
            {t("start.next")}
          </Button>
        }
      >
        <Languages
          languages={store.languages}
          script={store.script}
          onLanguages={(languages) => store.set({ languages })}
          onScript={(script) => store.set({ script })}
        />
      </Panel>
    );
  }

  if (step === "permissions") {
    return (
      <Panel
        key={step}
        {...panel}
        title={t(
          permissions.platform !== "macos"
            ? "start.permissions.titleOther"
            : permissions.byList
              ? "start.permissions.titleList"
              : "start.permissions.title",
        )}
        sub={t("start.permissions.sub")}
        status={downloadLine}
        actions={
          <PermissionsAction permissions={permissions} onContinue={next} />
        }
      >
        <Permissions permissions={permissions} />
      </Panel>
    );
  }

  const blocked = !preview && !permissions.allGranted;
  const faster = models.picks.find((p) => p.role === "faster")?.model;
  return (
    <Panel
      key={step}
      {...panel}
      title={t("start.try.title")}
      status={downloadLine}
      actions={
        <Button
          look={store.dictated || blocked ? "main" : "plain"}
          onClick={finish}
        >
          {t(store.dictated || blocked ? "start.finish" : "start.skip")}
        </Button>
      }
    >
      {blocked ? (
        <div className="flex-1">
          <p className="m-0 mb-3 text-[15px] leading-[25px] text-pretty">
            {t("start.try.blocked")}
          </p>
          <Button autoFocus onClick={() => go("permissions")}>
            {t("start.try.allowNow")}
          </Button>
        </div>
      ) : (
        <TryIt
          os={osType}
          preview={preview}
          ready={download.state === "ready"}
          dictated={store.dictated}
          onFaster={
            faster && faster.id !== downloaded?.id
              ? () => startModel(faster.id)
              : undefined
          }
        />
      )}
      <label className="mt-3 flex items-center gap-2 border-t border-line pt-3">
        <input
          type="checkbox"
          checked={store.atLogin}
          onChange={(e) => store.set({ atLogin: e.target.checked })}
        />
        {t("start.try.atLogin")}
      </label>
    </Panel>
  );
};
