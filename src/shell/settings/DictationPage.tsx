import { useTranslation } from "react-i18next";
import { type } from "@tauri-apps/plugin-os";
import { SettingsGroup } from "@/components/ui/SettingsGroup";
import SecureInputWarning from "@/components/SecureInputWarning";
import { AppendTrailingSpace } from "@/components/settings/AppendTrailingSpace";
import { AudioFeedback } from "@/components/settings/AudioFeedback";
import { AutoSubmit } from "@/components/settings/AutoSubmit";
import { ChannelSelector } from "@/components/settings/ChannelSelector";
import { ChineseScriptSetting } from "@/components/settings/ChineseScript";
import { ClipboardHandlingSetting } from "@/components/settings/ClipboardHandling";
import { ModelSettingsCard } from "@/components/settings/general/ModelSettingsCard";
import { MicrophoneSelector } from "@/components/settings/MicrophoneSelector";
import { MuteWhileRecording } from "@/components/settings/MuteWhileRecording";
import { OutputDeviceSelector } from "@/components/settings/OutputDeviceSelector";
import { PasteMethodSetting } from "@/components/settings/PasteMethod";
import { PreferredLanguages } from "@/components/settings/PreferredLanguages";
import { ShortcutActivationSetting } from "@/components/settings/ShortcutActivation";
import { ShortcutInput } from "@/components/settings/ShortcutInput";
import { ShowOverlay } from "@/components/settings/ShowOverlay";
import { TypingToolSetting } from "@/components/settings/TypingTool";
import { VolumeSlider } from "@/components/settings/VolumeSlider";
import { useSettings } from "@/hooks/useSettings";
import { isChinese } from "@/lib/utils/languageSuggestions";
import { Page } from "./Page";

export const DictationPage = ({
  onMoreModels,
}: {
  onMoreModels: () => void;
}) => {
  const { t } = useTranslation();
  const { audioFeedbackEnabled, getSetting } = useSettings();
  // Only for Chinese speakers, or anyone who already picked a script.
  const speaksChinese =
    (getSetting("spoken_languages") ?? []).some(isChinese) ||
    (getSetting("chinese_script") ?? "as_transcribed") !== "as_transcribed";

  return (
    <Page>
      <SecureInputWarning />
      <SettingsGroup>
        <ShortcutInput shortcutId="transcribe" />
        <ShortcutActivationSetting />
        {/* Cancel shortcut remains hidden on Linux because of dynamic shortcut instability. */}
        {type() !== "linux" && <ShortcutInput shortcutId="cancel" />}
      </SettingsGroup>
      <ModelSettingsCard onMoreModels={onMoreModels} />
      <SettingsGroup title={t("settings.languages.title")}>
        <PreferredLanguages />
        {speaksChinese && <ChineseScriptSetting />}
      </SettingsGroup>
      <SettingsGroup title={t("pages.groups.microphone")}>
        <MicrophoneSelector />
        <ChannelSelector />
        <MuteWhileRecording />
      </SettingsGroup>
      <SettingsGroup title={t("settings.sound.title")}>
        <AudioFeedback />
        <OutputDeviceSelector disabled={!audioFeedbackEnabled} />
        <VolumeSlider disabled={!audioFeedbackEnabled} />
      </SettingsGroup>
      <SettingsGroup title={t("settings.advanced.groups.output")}>
        <PasteMethodSetting />
        <TypingToolSetting />
        <ClipboardHandlingSetting />
        <AutoSubmit />
        <AppendTrailingSpace />
        <ShowOverlay />
      </SettingsGroup>
    </Page>
  );
};
