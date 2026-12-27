import React, { useRef } from "react";
import { useTranslation } from "react-i18next";
import { CapturedKeys, Keycaps } from "../shared/Keycaps";
import { formatKeyCombination } from "../../lib/utils/keyboard";
import { ResetButton } from "../ui/ResetButton";
import { SettingContainer } from "../ui/SettingContainer";
import { useSettings } from "../../hooks/useSettings";
import { useOsType } from "../../hooks/useOsType";
import { useShortcutCapture } from "../../hooks/useShortcutCapture";
import { usePressAway } from "../../hooks/usePressAway";

interface ShortcutInputProps {
  descriptionMode?: "inline" | "tooltip";
  grouped?: boolean;
  shortcutId: string;
  disabled?: boolean;
}

/**
 * A binding's shortcut; click to record a new one. Clicking elsewhere cancels;
 * Escape is recorded like any key (Cancel's default is Escape).
 */
export const ShortcutInput: React.FC<ShortcutInputProps> = ({
  descriptionMode = "tooltip",
  grouped = false,
  shortcutId,
  disabled = false,
}) => {
  const { t } = useTranslation();
  const { getSetting, resetBinding, isUpdating, isLoading } = useSettings();
  const osType = useOsType();
  const { capturing, partial, start, cancel } = useShortcutCapture(
    shortcutId,
    osType,
  );
  const shortcutRef = useRef<HTMLDivElement | null>(null);

  const bindings = getSetting("bindings") || {};

  usePressAway(capturing, shortcutRef, cancel);

  // If still loading, show loading state
  if (isLoading) {
    return (
      <SettingContainer
        title={t("settings.general.shortcut.title")}
        description={t("settings.general.shortcut.description")}
        descriptionMode={descriptionMode}
        grouped={grouped}
      >
        <div className="text-quiet">
          {t("settings.general.shortcut.loading")}
        </div>
      </SettingContainer>
    );
  }

  // If no bindings are loaded, show empty state
  if (Object.keys(bindings).length === 0) {
    return (
      <SettingContainer
        title={t("settings.general.shortcut.title")}
        description={t("settings.general.shortcut.description")}
        descriptionMode={descriptionMode}
        grouped={grouped}
      >
        <div className="text-quiet">{t("settings.general.shortcut.none")}</div>
      </SettingContainer>
    );
  }

  const binding = bindings[shortcutId];
  if (!binding) {
    return (
      <SettingContainer
        title={t("settings.general.shortcut.title")}
        description={t("settings.general.shortcut.notFound")}
        descriptionMode={descriptionMode}
        grouped={grouped}
      >
        <div className="text-quiet">{t("settings.general.shortcut.none")}</div>
      </SettingContainer>
    );
  }

  // Get translated name and description for the binding
  const translatedName = t(
    `settings.general.shortcut.bindings.${shortcutId}.name`,
    binding.name,
  );
  const translatedDescription = t(
    `settings.general.shortcut.bindings.${shortcutId}.description`,
    binding.description,
  );

  const keys = (
    <div
      className="flex items-center gap-2"
      ref={shortcutRef}
      // Keys belong to the capture now, Escape included.
      data-capturing={capturing || undefined}
    >
      {capturing ? (
        <CapturedKeys
          partial={partial ?? ""}
          osType={osType}
          slotLabel={t("settings.general.shortcut.pressKeys")}
        />
      ) : (
        <button
          type="button"
          onClick={start}
          disabled={disabled}
          aria-label={t("pages.changeShortcut", {
            name: translatedName,
            keys: formatKeyCombination(binding.current_binding, osType),
          })}
          className="group/keycaps cursor-pointer rounded-control disabled:cursor-default"
        >
          <Keycaps
            binding={binding.current_binding}
            osType={osType}
            size="sm"
            lift
          />
        </button>
      )}
      <ResetButton
        ariaLabel={t("common.resetSetting", { setting: translatedName })}
        onClick={() => resetBinding(shortcutId)}
        disabled={isUpdating(`binding_${shortcutId}`)}
      />
    </div>
  );

  return (
    <SettingContainer
      title={translatedName}
      description={translatedDescription}
      descriptionMode={descriptionMode}
      grouped={grouped}
      disabled={disabled}
      layout="horizontal"
    >
      {keys}
    </SettingContainer>
  );
};
