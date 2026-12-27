import { useTranslation } from "react-i18next";
import { Button } from "@/ui/Button";
import { BYTES_PER_MB } from "@/lib/utils/format";
import type { DownloadState } from "./useOnboardingModels";

/** Formatters for a download's progress, time left and speed. */
export const useDownloadWords = () => {
  const { t, i18n } = useTranslation();
  return {
    /** Of a share from 0 to 1. Never 100 before it's done. */
    percent: (share: number) =>
      new Intl.NumberFormat(i18n.language, {
        style: "percent",
        maximumFractionDigits: 0,
      }).format(Math.min(0.99, Math.floor(share * 100) / 100)),
    time: (etaSeconds: number | null) => {
      if (etaSeconds == null) return null;
      const minutes = etaSeconds >= 60;
      return new Intl.NumberFormat(i18n.language, {
        style: "unit",
        unit: minutes ? "minute" : "second",
        unitDisplay: "short",
      }).format(Math.ceil(minutes ? etaSeconds / 60 : etaSeconds));
    },
    speed: (bytesPerSec: number) =>
      t("modelSelector.downloadSpeed", {
        speed: (bytesPerSec / BYTES_PER_MB).toFixed(1),
      }),
  };
};

/** One small line about a model on its way. */
export const DownloadLine = ({
  download,
  onRetry,
}: {
  download: DownloadState;
  onRetry: () => void;
}) => {
  const { t } = useTranslation();
  const words = useDownloadWords();

  switch (download.state) {
    case "downloading": {
      const time = words.time(download.etaSeconds);
      return (
        <span>
          {t(`start.download.${time ? "loadingLeft" : "loading"}`, {
            percent: words.percent(download.progress),
            time,
          })}
        </span>
      );
    }
    case "checking":
      return <span role="status">{t("start.download.checking")}</span>;
    case "failed":
      return (
        <>
          <span role="alert" className="text-error">
            {t("start.download.failed")}
          </span>
          <Button onClick={onRetry}>{t("start.download.retry")}</Button>
        </>
      );
    default:
      return null;
  }
};
