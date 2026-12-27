import { useTranslation } from "react-i18next";
import { commands } from "@/bindings";
import { Button } from "@/components/ui/Button";
import { SettingContainer } from "@/components/ui/SettingContainer";
import { SettingsGroup } from "@/components/ui/SettingsGroup";
import { AccelerationSelector } from "@/components/settings/AccelerationSelector";
import { AirPodsMode } from "@/components/settings/AirPodsMode";
import { AppLanguageSelector } from "@/components/settings/AppLanguageSelector";
import { ThemeSelector } from "@/components/settings/ThemeSelector";
import { AutostartToggle } from "@/components/settings/AutostartToggle";
import { CustomWords } from "@/components/settings/CustomWords";
import { DebugSettings } from "@/components/settings/debug/DebugSettings";
import { KeyboardImplementationSelector } from "@/components/settings/debug/KeyboardImplementationSelector";
import { ExperimentalToggle } from "@/components/settings/ExperimentalToggle";
import { FillerWordRemoval } from "@/components/settings/FillerWordRemoval";
import { HistoryLimit } from "@/components/settings/HistoryLimit";
import { LanguageDetection } from "@/components/settings/LanguageDetection";
import { LazyStreamClose } from "@/components/settings/LazyStreamClose";
import { LongFormChunking } from "@/components/settings/LongFormChunking";
import { ModelUnloadTimeoutSetting } from "@/components/settings/ModelUnloadTimeout";
import { RecordingRetentionPeriodSelector } from "@/components/settings/RecordingRetentionPeriod";
import { ShowTrayIcon } from "@/components/settings/ShowTrayIcon";
import { StartHidden } from "@/components/settings/StartHidden";
import { VadBackendSelector } from "@/components/settings/VadBackendSelector";
import { VoiceActivityDetection } from "@/components/settings/VoiceActivityDetection";
import { useSettings } from "@/hooks/useSettings";
import type { SettingsPagesProps } from "../SettingsPages";
import { AboutGroup } from "./AboutGroup";
import { AutoSaveSettings } from "./AutoSaveSettings";
import { Page } from "./Page";

type Props = Pick<
  SettingsPagesProps,
  "onPreviewOnboarding" | "onRunOnboarding" | "onRunModelMigration"
>;

export const PreferencesPage = (debugActions: Props) => {
  const { t } = useTranslation();
  const { getSetting } = useSettings();

  return (
    <Page>
      <SettingsGroup>
        <ThemeSelector />
        <AppLanguageSelector />
      </SettingsGroup>
      <AutoSaveSettings />
      <SettingsGroup title={t("settings.advanced.groups.app")}>
        <StartHidden />
        <AutostartToggle />
        <ShowTrayIcon />
        <ModelUnloadTimeoutSetting />
      </SettingsGroup>
      <SettingsGroup title={t("settings.advanced.groups.transcription")}>
        <VoiceActivityDetection />
        <LongFormChunking />
        <FillerWordRemoval />
        <CustomWords />
      </SettingsGroup>
      <SettingsGroup title={t("pages.groups.recordings")}>
        <HistoryLimit />
        <RecordingRetentionPeriodSelector />
        <SettingContainer
          title={t("pages.recordings.folder")}
          description={t("pages.recordings.folderNote")}
        >
          <Button
            variant="secondary"
            onClick={() => commands.openRecordingsFolder()}
          >
            {t("pages.recordings.open")}
          </Button>
        </SettingContainer>
      </SettingsGroup>
      <SettingsGroup title={t("settings.advanced.groups.experimental")}>
        <ExperimentalToggle />
        {getSetting("experimental_enabled") && (
          <>
            <KeyboardImplementationSelector />
            <AccelerationSelector />
            <LazyStreamClose />
            <AirPodsMode />
            <VadBackendSelector />
            <LanguageDetection />
          </>
        )}
      </SettingsGroup>
      <AboutGroup />
      {getSetting("debug_mode") && <DebugSettings {...debugActions} />}
    </Page>
  );
};
