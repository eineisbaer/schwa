import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { desktopDir, join } from "@tauri-apps/api/path";
import { open } from "@tauri-apps/plugin-dialog";
import type { ExportFormat } from "@/bindings";
import { Button } from "@/components/ui/Button";
import { PathDisplay } from "@/components/ui/PathDisplay";
import { SettingContainer } from "@/components/ui/SettingContainer";
import { SettingsGroup } from "@/components/ui/SettingsGroup";
import { ToggleSwitch } from "@/components/ui/ToggleSwitch";
import { useSettings } from "@/hooks/useSettings";

const FORMATS: ExportFormat[] = ["txt", "rtf", "srt", "vtt", "json"];

/** Where the app saves when no folder was picked. */
const useDefaultFolder = () => {
  const [path, setPath] = useState<string | null>(null);
  useEffect(() => {
    desktopDir()
      .then((desktop) => join(desktop, "Transcripts"))
      .then(setPath)
      .catch((error) => console.error("Failed to find the desktop:", error));
  }, []);
  return path;
};

export const AutoSaveSettings = () => {
  const { t } = useTranslation();
  const { getSetting, updateSetting, isUpdating } = useSettings();
  const defaultFolder = useDefaultFolder();
  const enabled = getSetting("auto_save_enabled") ?? false;
  const dir = getSetting("auto_save_dir") ?? null;
  const formats = getSetting("auto_save_formats") ?? ["txt"];

  const choose = async () => {
    const picked = await open({
      directory: true,
      defaultPath: dir ?? defaultFolder ?? undefined,
    });
    if (typeof picked === "string")
      await updateSetting("auto_save_dir", picked);
  };

  return (
    <SettingsGroup
      title={t("pages.autoSave.title")}
      description={t("pages.autoSave.note")}
    >
      <ToggleSwitch
        label={t("pages.autoSave.enabled")}
        description={t("pages.autoSave.enabledNote")}
        checked={enabled}
        onChange={(on) => updateSetting("auto_save_enabled", on)}
        disabled={isUpdating("auto_save_enabled")}
      />
      <SettingContainer
        title={t("pages.autoSave.folder")}
        description=""
        layout="stacked"
      >
        <PathDisplay
          path={dir ?? defaultFolder ?? t("pages.autoSave.defaultFolder")}
        />
        <div className="mt-2 flex gap-2">
          <Button variant="secondary" onClick={choose}>
            {t("pages.autoSave.choose")}
          </Button>
          <Button
            variant="secondary"
            onClick={() => updateSetting("auto_save_dir", null)}
            disabled={dir === null}
          >
            {t("pages.autoSave.reset")}
          </Button>
        </div>
      </SettingContainer>
      <SettingContainer title={t("pages.autoSave.formats")} description="">
        <div className="flex flex-wrap justify-end gap-x-4 gap-y-2">
          {FORMATS.map((format) => (
            <label
              key={format}
              className="flex cursor-pointer items-center gap-1.5"
            >
              <input
                type="checkbox"
                className="size-4 accent-accent"
                checked={formats.includes(format)}
                // Saving needs at least one format.
                disabled={formats.length === 1 && formats[0] === format}
                onChange={(e) =>
                  updateSetting(
                    "auto_save_formats",
                    FORMATS.filter((f) =>
                      f === format ? e.target.checked : formats.includes(f),
                    ),
                  )
                }
              />
              {format}
            </label>
          ))}
        </div>
      </SettingContainer>
    </SettingsGroup>
  );
};
