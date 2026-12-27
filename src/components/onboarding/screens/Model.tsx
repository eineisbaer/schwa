import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/ui/Button";
import type { CatalogModel, PickRole } from "@/lib/models/catalog";
import { formatModelSize } from "@/lib/utils/format";
import { DownloadLine } from "../DownloadStatus";
import { Panel } from "../Panel";
import type { useOnboardingModels } from "../useOnboardingModels";

interface ModelProps {
  models: ReturnType<typeof useOnboardingModels>;
  /** The one being downloaded (catalog id). */
  downloadId: string | null;
  onBack: () => void;
  onChoose: (modelId: string) => void;
}

/** A model in place of a retired one: the recommendations first. */
export const Model = ({ models, downloadId, onBack, onChoose }: ModelProps) => {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const { picks, offered } = models;

  const selectedId = picked ?? downloadId ?? picks[0]?.model.id;
  const selected = offered.find((m) => m.id === selectedId);
  const loading = offered.find((m) => m.id === downloadId);
  const download = models.downloadState(loading);
  const others = offered.filter((m) => !picks.some((p) => p.model.id === m.id));
  const info = selected && models.infoFor(selected);
  const busy =
    selectedId === downloadId &&
    (download.state === "downloading" || download.state === "checking");

  const row = (model: CatalogModel, role?: PickRole) => (
    <label
      key={model.id}
      className="flex items-center gap-2.5 rounded-chip px-2 py-1.5 hover:bg-fill has-checked:bg-accent-wash"
    >
      <input
        type="radio"
        name="model"
        checked={model.id === selectedId}
        onChange={() => setPicked(model.id)}
      />
      <span className="min-w-0 flex-1">
        <bdi className="font-semibold">{model.name}</bdi>
        {role && (
          <span className="ms-2 text-quiet">{t(`start.replace.${role}`)}</span>
        )}
      </span>
      <span className="text-quiet">
        {formatModelSize(models.infoFor(model)?.size_mb)}
      </span>
    </label>
  );

  return (
    <Panel
      title={t("start.replace.title")}
      sub={t("start.replace.sub")}
      onBack={onBack}
      status={
        <DownloadLine
          download={download}
          onRetry={() => downloadId && onChoose(downloadId)}
        />
      }
      actions={
        <Button
          look="main"
          disabled={!info || busy}
          onClick={() => selectedId && onChoose(selectedId)}
        >
          {info?.is_downloaded
            ? t("start.replace.use")
            : t("start.replace.download", {
                size: formatModelSize(info?.size_mb),
              })}
        </Button>
      }
    >
      <fieldset className="m-0 flex max-h-[300px] flex-col overflow-y-auto border-0 p-[3px]">
        <legend className="sr-only">{t("start.replace.title")}</legend>
        {picks.map((p) => row(p.model, p.role))}
        {all && others.map((m) => row(m))}
      </fieldset>
      {!all && others.length > 0 && (
        <Button
          look="quiet"
          className="-ms-3 mt-2 self-start"
          onClick={() => setAll(true)}
        >
          {t("start.replace.all")}
        </Button>
      )}
    </Panel>
  );
};
