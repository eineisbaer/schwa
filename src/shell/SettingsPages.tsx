import { useEffect, useRef, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { isComposingKeyEvent } from "@/lib/utils/keyboard";
import { Button } from "@/ui/Button";
import { Segmented } from "@/ui/Segmented";
import { SETTINGS_TABS, type Section, type SettingsTab } from "./sections";
import type { OnboardingStep } from "@/components/onboarding/onboardingStore";
import { DictationPage } from "./settings/DictationPage";
import { escapeDoes, isPlayerKey } from "./settings/keys";
import { ModelsPage } from "./settings/ModelsPage";
import { ModulesPage } from "./settings/ModulesPage";
import { PreferencesPage } from "./settings/PreferencesPage";

export interface SettingsPagesProps {
  section: SettingsTab;
  onSectionChange: (section: Section) => void;
  onPreviewOnboarding: (step: OnboardingStep) => void;
  onRunOnboarding: () => void;
  onRunModelMigration: () => void;
}

const TAB_NAMES = {
  dictation: "rail.dictation",
  models: "rail.models",
  modules: "rail.modules",
  settings: "settings.place.general",
} as const;

/** Whatever is open here closes on Escape before the settings do. */
const BUSY =
  "[role=dialog], [role=menu], [aria-expanded=true], [data-capturing]";

const textField = (target: EventTarget | null) =>
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLInputElement &&
    !["checkbox", "radio", "range"].includes(target.type))
    ? target
    : null;

/** The settings, where the text was: four tabs, and a way back. */
export const SettingsPages = ({
  section,
  onSectionChange,
  ...debugActions
}: SettingsPagesProps) => {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);

  // So that keys reach it at once, not the text behind it.
  useEffect(() => root.current?.focus({ preventScroll: true }), []);

  useEffect(() => {
    let busy = false;
    // Asked before anyone reacts: by then the menu may be gone.
    const look = () => {
      busy = !!document.querySelector(BUSY);
    };
    const leave = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || isComposingKeyEvent(event)) return;
      const does = escapeDoes({
        handled: event.defaultPrevented,
        busy,
        typed: textField(event.target)?.value ?? "",
      });
      if (does === "nothing") return;
      event.preventDefault();
      if (does === "leave-field") root.current?.focus({ preventScroll: true });
      else onSectionChange("transcripts");
    };
    window.addEventListener("keydown", look, true);
    window.addEventListener("keydown", leave);
    return () => {
      window.removeEventListener("keydown", look, true);
      window.removeEventListener("keydown", leave);
    };
  }, [onSectionChange]);

  const keepFromPlayer = (event: KeyboardEvent) => {
    const { key, metaKey: meta, ctrlKey: ctrl } = event;
    if (textField(event.target) || document.querySelector("[data-capturing]")) {
      return;
    }
    if (isPlayerKey({ key, meta, ctrl })) event.stopPropagation();
  };

  return (
    <div
      ref={root}
      tabIndex={-1}
      onKeyDown={keepFromPlayer}
      className="flex h-full flex-col text-[13px] leading-[18px] outline-none"
    >
      <h1 className="sr-only">{t("rail.settings")}</h1>
      <div className="shrink-0 border-b border-line">
        <div className="mx-auto flex max-w-[720px] flex-wrap items-center gap-2 px-6 py-3">
          <Segmented
            label={t("rail.settings")}
            value={section}
            options={SETTINGS_TABS.map((tab) => ({
              value: tab,
              label: t(TAB_NAMES[tab]),
            }))}
            onChange={onSectionChange}
          />
          <Button
            look="main"
            onClick={() => onSectionChange("transcripts")}
            className="ms-auto"
          >
            {t("settings.place.done")}
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1">
        {section === "dictation" ? (
          <DictationPage onMoreModels={() => onSectionChange("models")} />
        ) : section === "models" ? (
          <ModelsPage onChangeLanguages={() => onSectionChange("dictation")} />
        ) : section === "modules" ? (
          <ModulesPage />
        ) : (
          <PreferencesPage {...debugActions} />
        )}
      </div>
    </div>
  );
};
