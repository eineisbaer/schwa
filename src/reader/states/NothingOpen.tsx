import { useTranslation } from "react-i18next";
import { FileAudio } from "lucide-react";
import { Keycaps } from "@/components/shared/Keycaps";
import { useOsType } from "@/hooks/useOsType";
import { useSettings } from "@/hooks/useSettings";
import { useTranscriptsStore } from "@/stores/transcriptsStore";
import { Button } from "@/ui/Button";
import { askForFiles } from "@/components/settings/history/transcribeFiles";

/** What the window shows while there is no recording to read. */
export const NothingOpen = () => {
  const { t } = useTranslation();
  const { getSetting } = useSettings();
  const osType = useOsType();
  const loading = useTranscriptsStore((state) => state.loading);
  if (loading) return null;
  const shortcut = getSetting("bindings")?.transcribe?.current_binding;
  // Holding the key works in every mode but the one that only toggles.
  const held = getSetting("shortcut_activation") !== "toggle";

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex min-h-full max-w-140 flex-col justify-center gap-5 px-7 py-6 text-center">
        <h1 className="text-[21px] leading-7 font-semibold text-balance">
          {t("states.intro")}
        </h1>
        {/* A drop is taken anywhere in the window; this says so. */}
        <div className="flex flex-col items-center gap-3 rounded-panel border-2 border-dashed border-track px-6 py-10">
          <FileAudio
            aria-hidden
            size={36}
            strokeWidth={1.5}
            className="text-quiet"
          />
          <p className="text-[17px] leading-6 font-medium">
            {t("states.drop")}
          </p>
          <p className="text-[13px] text-quiet">{t("states.dropKinds")}</p>
          <Button look="main" onClick={() => void askForFiles()}>
            {t("states.choose")}
          </Button>
        </div>
        {shortcut && (
          <div className="flex flex-col items-center gap-2 text-[13px]">
            <p className="text-quiet">
              {t(held ? "states.dictateHeld" : "states.dictate")}
            </p>
            {/* Keys read from left to right in every language. */}
            <span dir="ltr">
              <Keycaps binding={shortcut} osType={osType} />
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
