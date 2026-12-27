import { useState } from "react";
import { useTranslation } from "react-i18next";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { Download } from "lucide-react";
import { commands, type DocumentHead, type ExportFormat } from "@/bindings";
import { fileNameOf } from "@/shell/entryInfo";
import { notify, useNoticeStore } from "@/stores/noticeStore";
import { Button } from "@/ui/Button";
import { MenuItem, Popover } from "@/ui/Popover";
import { useReading } from "../reading";
import { useOpenNames } from "../review/OpenNames";
import { HeadDialog } from "./HeadDialog";
import { reveal } from "./reveal";
import { needsTimes } from "./rules";

const FORMATS: ExportFormat[] = ["rtf", "txt", "srt", "vtt", "json"];
const SAVED = "exported";

const Named = ({ name, type }: { name: string; type: string }) => (
  <span className="flex justify-between gap-3">
    {name}
    <span dir="ltr" className="font-normal text-quiet">
      .{type}
    </span>
  </span>
);

export const ExportMenu = () => {
  const { t } = useTranslation();
  const { entry, style, player } = useReading();
  const [asking, setAsking] = useState(false);
  const names = useOpenNames();

  const failed = (error: string) =>
    notify({
      title: t("head.exportFailed"),
      detail:
        error === "no-timestamps"
          ? t("head.needsTimes")
          : error === "no-audio"
            ? t("head.noAudio")
            : error,
    });

  const saved = (path: string, show: () => Promise<unknown>) =>
    notify({
      key: SAVED,
      level: "info",
      title: t("head.savedAs", { name: fileNameOf(path) }),
      action: {
        label: t("head.showFile"),
        onClick: () => {
          useNoticeStore.getState().clearLocal(SAVED);
          void show();
        },
      },
    });

  const exportAs = async (format: ExportFormat) => {
    const result = await commands.exportHistoryEntry(entry.id, [format]);
    if (result.status !== "ok") failed(result.error);
    else saved(result.data[0], () => reveal(entry.id));
  };

  const exportAudio = async () => {
    const result = await commands.exportHistoryAudio(entry.id);
    if (result.status !== "ok") {
      failed(result.error);
      return;
    }
    const path = result.data;
    saved(path, () =>
      revealItemInDir(path).catch(() =>
        notify({ title: t("head.revealFailed") }),
      ),
    );
  };

  const audioType = (entry.original_name ?? entry.file_name).split(".").pop();

  /** The head is kept first, since the export reads it from there. */
  const exportWithHead = async (head: DocumentHead) => {
    setAsking(false);
    const result = await commands.saveDocumentHead(entry.id, head);
    if (result.status !== "ok") {
      notify({ title: t("head.exportFailed"), detail: result.error });
      return;
    }
    await exportAs("rtf");
  };

  const choose = (format: ExportFormat) => {
    if (format === "rtf" && style === "uni") setAsking(true);
    else void exportAs(format);
  };

  return (
    <>
      <Popover
        label={t("head.export")}
        align="end"
        width={290}
        trigger={(props) => (
          <Button
            {...props}
            icon={Download}
            title={t("head.export")}
            className="@max-[700px]:w-8 @max-[700px]:px-0"
          >
            <span className="@max-[700px]:sr-only">{t("head.export")}</span>
          </Button>
        )}
      >
        {(close) => (
          <>
            {FORMATS.map((format) => {
              const off = needsTimes(format) && !entry.has_cues;
              return (
                <MenuItem
                  key={format}
                  disabled={off}
                  detail={t(off ? "head.needsTimes" : `head.uses.${format}`)}
                  onSelect={() => {
                    close();
                    choose(format);
                  }}
                >
                  <Named name={t(`head.formats.${format}`)} type={format} />
                </MenuItem>
              );
            })}
            <MenuItem
              disabled={player.missing}
              detail={t(player.missing ? "head.noAudio" : "head.uses.audio")}
              onSelect={() => {
                close();
                void exportAudio();
              }}
            >
              <Named name={t("head.formats.audio")} type={audioType ?? ""} />
            </MenuItem>
            {names.count > 0 && (
              <div className="mt-1.5 border-t border-line pt-1.5">
                <MenuItem
                  disabled={!names.start}
                  detail={
                    names.start ? (
                      <span className="text-accent underline underline-offset-2">
                        {t("review.openLink")}
                      </span>
                    ) : (
                      t("review.noAudio")
                    )
                  }
                  onSelect={() => {
                    close();
                    names.start?.();
                  }}
                >
                  {t("review.open", { count: names.count })}
                </MenuItem>
              </div>
            )}
          </>
        )}
      </Popover>
      {asking && (
        <HeadDialog
          onSave={(head) => void exportWithHead(head)}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
};
