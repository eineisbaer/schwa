import { useTranslation } from "react-i18next";
import { SPEAKER_MODEL_ID } from "@/hooks/useHelperModel";
import { modelKey } from "@/models/models";
import { useModelStore } from "@/stores/modelStore";
import { Button } from "@/ui/Button";
import type { Order } from "./orders";
import { useOrders } from "./ordersStore";

const OrderLine = ({ order }: { order: Order }) => {
  const { t } = useTranslation();
  const { cancel, retry } = useOrders();
  const [model = order.options.model] = order.needs;
  const info = useModelStore((state) =>
    state.models.find((item) => item.id === model),
  );
  const percent = useModelStore((state) =>
    Math.round(state.downloadProgress[model]?.percentage ?? 0),
  );
  const checking = useModelStore((state) => model in state.verifyingModels);
  const name =
    model === SPEAKER_MODEL_ID
      ? t("add.speakerModel")
      : (info?.name ?? modelKey(model));

  const text = () => {
    if (order.error === "load") return t("add.loadFailed", { name });
    if (order.error === "busy") return t("add.micBusy");
    if (order.error) return t("add.startFailed");
    return checking
      ? t("add.checking", { name })
      : t("add.loading", { name, percent });
  };

  return (
    <div className="mt-2 flex items-center gap-3 text-[13px] leading-[18px]">
      <div className="min-w-0 flex-1">
        <p role="status" className={order.error ? "text-error" : ""}>
          {text()}
        </p>
        {!order.error && (
          <div
            role="progressbar"
            aria-label={name}
            aria-valuenow={percent}
            className="mt-1 h-[3px] overflow-hidden rounded-full bg-fill-strong"
          >
            <div
              className="h-full rounded-full bg-accent motion-safe:transition-[width] motion-safe:duration-200"
              style={{ width: `${percent}%` }}
            />
          </div>
        )}
      </div>
      {order.error && (
        <Button className="!h-7" onClick={() => retry(order.id)}>
          {t("add.retry")}
        </Button>
      )}
      <Button look="quiet" className="!h-7" onClick={() => cancel(order.id)}>
        {t("add.cancel")}
      </Button>
    </div>
  );
};

/** What waits for a model to be loaded, or could not be started. */
export const OrderLines = () => {
  const orders = useOrders((state) => state.orders);
  return orders
    .filter((order) => order.needs.length > 0 || order.error)
    .map((order) => <OrderLine key={order.id} order={order} />);
};
