import React from "react";
import { useTranslation } from "react-i18next";
import type { Theme } from "@/bindings";
import { useSettings } from "@/hooks/useSettings";
import { applyTheme, THEME_OPTIONS } from "@/lib/utils/theme";
import { Segmented } from "@/ui/Segmented";
import { SettingContainer } from "../ui/SettingContainer";

export const ThemeSelector: React.FC = () => {
  const { t } = useTranslation();
  const { getSetting, updateSetting } = useSettings();

  const choose = (theme: Theme) => {
    applyTheme(theme);
    void updateSetting("theme", theme);
  };

  return (
    <SettingContainer title={t("settings.place.theme")} description="">
      <Segmented
        label={t("settings.place.theme")}
        value={getSetting("theme") ?? "system"}
        options={THEME_OPTIONS.map((value) => ({
          value,
          label: t(`settings.place.themes.${value}`),
        }))}
        onChange={choose}
      />
    </SettingContainer>
  );
};
