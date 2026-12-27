import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Button } from "@/components/ui/Button";
import { SettingContainer } from "@/components/ui/SettingContainer";
import { SettingsGroup } from "@/components/ui/SettingsGroup";
import { AppDataDirectory } from "@/components/settings/AppDataDirectory";
import { LogDirectory } from "@/components/settings/debug/LogDirectory";
import { HELP_URL } from "@/lib/constants/help";

export const AboutGroup = () => {
  const { t } = useTranslation();
  const [version, setVersion] = useState("");

  useEffect(() => {
    getVersion()
      .then(setVersion)
      .catch((error) => console.error("Failed to get app version:", error));
  }, []);

  return (
    <SettingsGroup title={t("settings.about.title")}>
      <SettingContainer
        title={t("settings.about.version.title")}
        description={version}
      >
        {null}
      </SettingContainer>
      <SettingContainer
        title={t("pages.about.licences")}
        description={t("pages.about.licencesNote")}
      >
        {null}
      </SettingContainer>
      <SettingContainer
        title={t("pages.about.handy")}
        description={t("pages.about.handyNote")}
      >
        <Button
          variant="secondary"
          onClick={() => openUrl("https://github.com/cjpais/Handy")}
        >
          {t("pages.about.handySource")}
        </Button>
      </SettingContainer>
      <SettingContainer
        title={t("pages.about.help")}
        description={t("pages.about.helpNote")}
      >
        <Button variant="secondary" onClick={() => openUrl(HELP_URL)}>
          {t("pages.about.helpOpen")}
        </Button>
      </SettingContainer>
      <AppDataDirectory />
      <LogDirectory grouped />
    </SettingsGroup>
  );
};
