import { Link2, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { commands, type LinkImport } from "@/bindings";
import { useLinkImportsStore } from "@/stores/linkImportsStore";
import { Button } from "@/ui/Button";
import { ITEM, META, Progress, ROW, RowIcon, TITLE } from "./rowParts";

/** What the backend names; anything else is the downloader's own words. */
const ERRORS: Record<string, string> = {
  "yt-dlp-missing": "list.errorDownloader",
  "ffmpeg-missing": "list.errorFormat",
  "link-refused": "list.errorRefused",
};

export const ImportRow = ({ item }: { item: LinkImport }) => {
  const { t } = useTranslation();
  const { status } = item;
  const toolPercent = useLinkImportsStore((s) => s.toolPercent);
  const failed = status.state === "failed";
  const title = item.title || item.url;
  const remove = () => void commands.cancelLinkImport(item.id);

  const text = (): string => {
    switch (status.state) {
      case "waiting":
        return t("list.waiting");
      case "downloading":
        return toolPercent !== null
          ? t("list.preparing", { percent: toolPercent })
          : t("list.loading", { percent: Math.round(status.percent) });
      case "reading":
        return t("list.readingLink");
      case "failed":
        return t("list.needsYou");
    }
  };

  return (
    <li className={`${ITEM} hover:bg-fill ${failed ? "" : "pb-0.5"}`}>
      <div className={ROW}>
        <RowIcon
          icon={failed ? TriangleAlert : Link2}
          label={t("list.kindLink")}
          className={failed ? "text-error" : undefined}
        />
        <span className="min-w-0 flex-1">
          <span title={title} className={TITLE}>
            <bdi>{title}</bdi>
          </span>
          <span className={META}>
            <span className={failed ? "text-error" : ""}>{text()}</span>
          </span>
          {status.state === "failed" && (
            <span className={`${META} select-text`}>
              {t(ERRORS[status.error] ?? "list.errorLink")}
            </span>
          )}
        </span>
      </div>
      {failed ? (
        <div className="flex flex-wrap gap-1.5 pe-1.5 pb-2 ps-[32px]">
          <Button onClick={() => void commands.retryLinkImport(item.id)}>
            {t("list.retry")}
          </Button>
          <Button look="quiet" onClick={remove}>
            {t("list.remove")}
          </Button>
        </div>
      ) : (
        <Progress
          percent={status.state === "downloading" ? status.percent : 0}
          label={title}
          cancelLabel={t("list.cancel", { title })}
          onCancel={remove}
        />
      )}
    </li>
  );
};
