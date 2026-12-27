import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatDuration } from "@/shell/duration";
import { Button } from "@/ui/Button";
import { useRecording } from "./recording";

/** What the bar shows while the microphone is recording. */
export const RecordingBar = ({ since }: { since: number }) => {
  const { t } = useTranslation();
  const { working, finish, discard } = useRecording();
  const [now, setNow] = useState(since);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="flex h-9 min-w-0 flex-1 items-center gap-2.5">
      <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-error" />
      <p role="status" className="truncate text-[13px] font-medium">
        {t("add.recording")}
      </p>
      <span className="me-auto text-[13px] tabular-nums" dir="ltr">
        {formatDuration(Math.max(0, now - since) / 1000)}
      </span>
      <Button look="quiet" onClick={() => void discard()}>
        {t("add.discard")}
      </Button>
      {/* Takes the focus, so Enter ends the recording. */}
      <Button
        look="main"
        autoFocus
        disabled={working}
        onClick={() => void finish()}
      >
        {t("add.finish")}
      </Button>
    </div>
  );
};
