import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ask } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Check, Copy, Download, Ellipsis, Trash2 } from "lucide-react";
import { copyToClipboard } from "@/components/settings/history/clipboard";
import { notify } from "@/stores/noticeStore";
import { hasText, useTranscriptsStore } from "@/stores/transcriptsStore";
import { Button, IconButton } from "@/ui/Button";
import { MenuItem, Popover } from "@/ui/Popover";
import { asText } from "../asText";
import { useDocumentStore } from "../documentStore";
import { useReading } from "../reading";
import { ExportMenu } from "./ExportMenu";

/** Copy, which says for a moment that it did. */
const CopyButton = () => {
  const { t } = useTranslation();
  const { entry, passages, labelOf } = useReading();
  const content = useDocumentStore((state) =>
    state.id === entry.id ? state.content : null,
  );
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    if (!content) return;
    const text = content.cues ? asText(passages, labelOf) : content.text;
    if (await copyToClipboard(text)) setCopied(true);
    else notify({ title: t("settings.history.copyError") });
  };

  return (
    <Button
      icon={copied ? Check : Copy}
      disabled={!content}
      onClick={() => void copy()}
    >
      {/* Both words take their room, so the button never changes width. */}
      <span className="grid">
        <span
          className={`col-start-1 row-start-1 ${copied ? "invisible" : ""}`}
        >
          {t("head.copy")}
        </span>
        <span
          className={`col-start-1 row-start-1 ${copied ? "" : "invisible"}`}
        >
          {t("head.copied")}
        </span>
      </span>
      <span role="status" className="sr-only">
        {copied ? t("head.copied") : ""}
      </span>
    </Button>
  );
};

/** What is rarely wanted. */
const MoreMenu = () => {
  const { t } = useTranslation();
  const { entry, job, player } = useReading();
  const toggleSaved = useTranscriptsStore((state) => state.toggleSaved);
  const removeAudio = useTranscriptsStore((state) => state.removeAudio);

  const deleteAudio = async () => {
    const sure = await ask(t("head.confirmDeleteAudio"), {
      kind: "warning",
      okLabel: t("head.confirmOk"),
      cancelLabel: t("head.cancel"),
    });
    if (!sure) return;
    try {
      await removeAudio(entry.id);
      player.eject();
    } catch (error) {
      console.error("Failed to delete a recording:", error);
      notify({ title: t("head.deleteFailed") });
    }
  };

  return (
    <Popover
      label={t("head.more")}
      align="end"
      trigger={(props) => (
        <IconButton {...props} icon={Ellipsis} label={t("head.more")} />
      )}
    >
      {(close) => (
        <>
          <MenuItem
            detail={t(entry.saved ? "head.unkeepDetail" : "head.keepDetail")}
            onSelect={() => {
              close();
              void toggleSaved(entry.id);
            }}
          >
            {t(entry.saved ? "head.unkeep" : "head.keep")}
          </MenuItem>
          {entry.source_url && (
            <MenuItem
              onSelect={() => {
                close();
                void openUrl(entry.source_url!);
              }}
            >
              {t("head.openSource")}
            </MenuItem>
          )}
          <MenuItem
            danger
            disabled={player.missing || job !== undefined}
            detail={t(
              player.missing
                ? "head.noAudio"
                : job
                  ? "head.audioInUse"
                  : "head.deleteAudioDetail",
            )}
            onSelect={() => {
              close();
              void deleteAudio();
            }}
          >
            {t("head.deleteAudio")}
          </MenuItem>
        </>
      )}
    </Popover>
  );
};

/** What can be done with the whole recording. */
export const Actions = () => {
  const { t } = useTranslation();
  const { entry } = useReading();
  const discard = useTranscriptsStore((state) => state.discard);
  const written = hasText(entry);
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {written && (
        <>
          <CopyButton />
          <ExportMenu />
        </>
      )}
      <IconButton
        icon={Trash2}
        label={t("head.delete")}
        onClick={() => discard(entry.id)}
      />
      <MoreMenu />
    </div>
  );
};
