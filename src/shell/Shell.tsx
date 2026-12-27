import { useCallback, useState } from "react";
import { AddBar } from "@/add/AddBar";
import { AddLayer } from "@/add/AddLayer";
import { Reader } from "@/reader/Reader";
import { SettingsPages, type SettingsPagesProps } from "./SettingsPages";
import { Sidebar } from "./Sidebar";
import type { Section } from "./sections";

type ShellProps = Pick<
  SettingsPagesProps,
  "onPreviewOnboarding" | "onRunOnboarding" | "onRunModelMigration"
> & { dir: "ltr" | "rtl" };

/**
 * The window: every recording on the left, the field for new ones on top, and
 * the open text below it. Settings open where the text was.
 */
export const Shell = ({ dir, ...debugActions }: ShellProps) => {
  const [section, setSection] = useState<Section>("transcripts");
  const showTranscripts = useCallback(() => setSection("transcripts"), []);
  const showModules = useCallback(() => setSection("modules"), []);

  return (
    <div
      dir={dir}
      className="grid h-screen cursor-default grid-cols-[clamp(228px,21vw,300px)_minmax(0,1fr)] overflow-hidden bg-ground text-print select-none"
    >
      <Sidebar section={section} onSectionChange={setSection} />
      {/* Stays mounted, so a recording keeps playing behind the settings. */}
      <main
        className={`min-h-0 min-w-0 flex-col ${section === "transcripts" ? "flex" : "hidden"}`}
      >
        <AddBar onStarted={showTranscripts} />
        <div className="min-h-0 flex-1">
          <Reader onOpenModules={showModules} />
        </div>
      </main>
      {section !== "transcripts" && (
        <main className="min-h-0 min-w-0">
          <SettingsPages
            section={section}
            onSectionChange={setSection}
            {...debugActions}
          />
        </main>
      )}
      <AddLayer onStarted={showTranscripts} />
    </div>
  );
};
