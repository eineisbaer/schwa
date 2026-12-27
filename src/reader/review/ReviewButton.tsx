import { useTranslation } from "react-i18next";
import { ListChecks } from "lucide-react";
import { Button } from "@/ui/Button";
import { useReading } from "../reading";
import { useReviewStore } from "./reviewStore";

/** "Durchgehen (23)": starts going through, and stops it again. */
export const ReviewButton = () => {
  const { t } = useTranslation();
  const { steps, player } = useReading();
  const running = useReviewStore((state) => state.run !== null);
  const start = useReviewStore((state) => state.start);
  const stop = useReviewStore((state) => state.stop);
  const count = steps.reduce((sum, { places }) => sum + places.length, 0);
  if (count === 0 && !running) return null;
  const help = t(player.missing ? "review.noAudio" : "review.buttonHelp");
  return (
    <span className="flex shrink-0" title={help}>
      <Button
        icon={ListChecks}
        disabled={player.missing}
        aria-pressed={running}
        aria-description={help}
        onClick={running ? stop : () => start(steps)}
        className="@max-[800px]:gap-1 @max-[800px]:px-2"
      >
        <span className="@max-[800px]:sr-only">{t("review.button")}</span>
        {/* The count alone says enough where the row is narrow. */}
        {count > 0 && <span className="tabular-nums">({count})</span>}
      </Button>
    </span>
  );
};
