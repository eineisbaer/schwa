import { Mic } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/ui/Button";
import { useAddStore } from "./addStore";
import { LinkInput } from "./LinkInput";
import { OrderLines } from "./OrderLines";
import { holdsRecording } from "./orders";
import { useOrders } from "./ordersStore";
import { useRecording } from "./recording";
import { RecordingBar } from "./RecordingBar";

/** The field for links and files at the top of the window, and recording. */
export const AddBar = ({ onStarted }: { onStarted: () => void }) => {
  const { t } = useTranslation();
  const { since, working, problem, start } = useRecording();
  // Only one recording can wait at a time.
  const asked = useAddStore((state) => state.asked?.recording != null);
  const ordered = useOrders((state) => holdsRecording(state.orders));
  const held = asked || ordered;

  return (
    <div className="border-b border-line px-7 py-3">
      <div className="flex items-start gap-2">
        <LinkInput hidden={since !== null} onPasted={onStarted} />
        {since === null ? (
          <span title={held ? t("add.recordHeld") : t("add.recordTitle")}>
            <Button
              icon={Mic}
              className="!h-9"
              disabled={held || working}
              onClick={() => void start()}
            >
              {t("add.record")}
            </Button>
          </span>
        ) : (
          <RecordingBar since={since} />
        )}
      </div>
      {problem && (
        <p role="alert" className="mt-1.5 text-[13px] text-error">
          {t(problem)}
        </p>
      )}
      <OrderLines />
    </div>
  );
};
