import { useId } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useOrders } from "@/add/ordersStore";
import { ModelChoices } from "@/models/ModelChoices";
import { modelKey, shortName } from "@/models/models";
import { useModelStore } from "@/stores/modelStore";
import { Button } from "@/ui/Button";
import { Popover } from "@/ui/Popover";
import { useReading } from "../reading";

/** Which model wrote this text, and writing it again with another. */
export const ModelMenu = () => {
  const { t } = useTranslation();
  const { entry, job, player } = useReading();
  const models = useModelStore((state) => state.models);
  const orders = useOrders((state) => state.orders);
  const note = useId();
  const mine = orders.filter(
    ({ work }) => "again" in work && work.again === entry.id,
  );
  const reason =
    job || mine.some(({ error }) => !error)
      ? t("choose.busy")
      : player.missing
        ? t("choose.gone")
        : null;
  const current =
    entry.model &&
    (models.find(({ id }) => modelKey(id) === modelKey(entry.model!))?.id ??
      entry.model);

  const write = (model: string) => {
    if (model === current) return;
    const { cancel, start } = useOrders.getState();
    mine.forEach(({ id }) => cancel(id));
    start(
      { again: entry.id },
      { model, speakers: entry.speaker_names.length > 0 },
    );
  };

  return (
    // A button that is off shows no hint of its own.
    <span title={reason ?? t("choose.menu")} className="flex min-w-0">
      <Popover
        label={t("choose.menu")}
        width={440}
        trigger={(props) => (
          <Button
            {...props}
            disabled={reason !== null}
            // Gives way in a narrow window, so that search stays in it.
            className="min-w-0 shrink!"
            aria-describedby={reason ? note : undefined}
          >
            <span className="text-quiet @max-[1060px]:sr-only">
              {t("choose.model")}
            </span>
            <span className="truncate">
              {shortName(entry.model, models) ?? t("choose.unknown")}
            </span>
            <ChevronDown aria-hidden size={14} className="shrink-0" />
          </Button>
        )}
      >
        {(close) => (
          <>
            <p className="px-2.5 pt-1 pb-2 text-quiet">{t("choose.note")}</p>
            <ModelChoices
              role="menuitemradio"
              value={current}
              lengthMs={entry.duration_ms}
              onChoose={(model) => {
                close();
                write(model);
              }}
            />
          </>
        )}
      </Popover>
      {reason && (
        <span id={note} className="sr-only">
          {reason}
        </span>
      )}
    </span>
  );
};
