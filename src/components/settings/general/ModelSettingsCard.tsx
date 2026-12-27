import React from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../ui/Button";
import { Dropdown } from "../../ui/Dropdown";
import { SettingContainer } from "../../ui/SettingContainer";
import { SettingsGroup } from "../../ui/SettingsGroup";
import { LanguageSelector } from "../LanguageSelector";
import { TranslateToEnglish } from "../TranslateToEnglish";
import { pickModel, useSwitching } from "../models/modelEntries";
import { getTranslatedModelName } from "../../../lib/utils/modelTranslation";
import { useModelStore } from "../../../stores/modelStore";
import { useModelsLocked } from "../../../stores/transcriptionJobsStore";
import type { ModelInfo } from "@/bindings";

/** The model dictation uses, and what that model can be told. */
export const ModelSettingsCard: React.FC<{ onMoreModels: () => void }> = ({
  onMoreModels,
}) => {
  const { t } = useTranslation();
  const { currentModel, models } = useModelStore();
  const switching = useSwitching();
  const locked = useModelsLocked();

  const current = models.find((m: ModelInfo) => m.id === currentModel);
  const onDisk = models.filter((m) => m.is_downloaded);

  return (
    <SettingsGroup title={t("settings.place.model")}>
      <SettingContainer
        title={t("settings.place.dictationModel")}
        description={
          switching
            ? t("settings.models.loading")
            : locked
              ? t("modelSelector.lockedWhileTranscribing")
              : t("settings.place.ownModel")
        }
      >
        {onDisk.length ? (
          <Dropdown
            options={onDisk.map((m) => ({
              value: m.id,
              label: getTranslatedModelName(m, t),
            }))}
            selectedValue={switching ?? currentModel}
            onSelect={pickModel}
            disabled={locked || !!switching}
          />
        ) : (
          <Button variant="secondary" onClick={onMoreModels}>
            {t("settings.place.getModel")}
          </Button>
        )}
      </SettingContainer>
      {current?.supports_language_selection && (
        <LanguageSelector
          descriptionMode="tooltip"
          grouped={true}
          modelId={current.id}
          supportedLanguages={current.supported_languages}
        />
      )}
      {current?.supports_translation && (
        <TranslateToEnglish descriptionMode="tooltip" grouped={true} />
      )}
    </SettingsGroup>
  );
};
