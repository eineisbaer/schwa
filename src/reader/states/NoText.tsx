import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Clock,
  FileText,
  PenLine,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { commands } from "@/bindings";
import { useTranscriptsStore } from "@/stores/transcriptsStore";
import { Button } from "@/ui/Button";
import { ModelMenu } from "../model/ModelMenu";
import { useReading } from "../reading";
import { askForFiles } from "@/components/settings/history/transcribeFiles";
import { failureOf } from "./failure";

interface StateProps {
  icon: LucideIcon;
  iconClass?: string;
  title: string;
  detail?: string;
  children: ReactNode;
}

const State = ({
  icon: Icon,
  iconClass = "text-quiet",
  title,
  detail,
  children,
}: StateProps) => (
  <div className="h-full overflow-y-auto">
    <div className="flex min-h-full flex-col items-center justify-center px-7 py-6 text-center">
      <Icon
        aria-hidden
        size={32}
        strokeWidth={1.5}
        className={`mb-3 shrink-0 ${iconClass}`}
      />
      <div role="status" className="max-w-105">
        <h2 className="text-[17px] leading-6 font-semibold">{title}</h2>
        {detail && (
          <p className="mt-1 text-[13px] text-balance text-quiet">{detail}</p>
        )}
      </div>
      <div className="mt-4 flex w-full max-w-105 flex-col items-center gap-3">
        {children}
      </div>
    </div>
  </div>
);

/** A recording that is waiting, being written, or could not be written. */
export const NoText = () => {
  const { t } = useTranslation();
  const { entry, job, player } = useReading();
  const error = useTranscriptsStore((state) => state.failures[entry.id]);

  const write = () =>
    void commands.retryHistoryEntryTranscription(entry.id, {
      model: entry.model,
      speakers: entry.speaker_names.length > 0,
    });
  const another = (label: string) => (
    <Button look="main" onClick={() => void askForFiles()}>
      {label}
    </Button>
  );

  if (job) {
    const percent = job.state === "running" ? job.percent : null;
    return (
      <State
        icon={percent === null ? Clock : PenLine}
        iconClass={percent === null ? "text-quiet" : "text-accent"}
        title={t(percent === null ? "states.queued" : "states.running")}
        detail={t(
          percent === null ? "states.queuedDetail" : "states.runningDetail",
        )}
      >
        {percent !== null && (
          <div className="flex w-full max-w-72 items-center gap-3">
            <span
              role="progressbar"
              aria-label={t("states.running")}
              aria-valuenow={percent}
              className="h-1.5 flex-1 overflow-hidden rounded-full bg-fill-strong"
            >
              <span
                className="block h-full bg-accent"
                style={{ width: `${percent}%` }}
              />
            </span>
            <span className="text-[13px] tabular-nums">
              {t("states.percent", { percent })}
            </span>
          </div>
        )}
        <Button
          onClick={() =>
            void commands.cancelHistoryEntryTranscription(entry.id)
          }
        >
          {t("states.cancel")}
        </Button>
      </State>
    );
  }

  // Without the recording nothing can be written from it again.
  const failure = player.missing
    ? "unreadable"
    : error === undefined
      ? null
      : failureOf(error);

  if (failure === null) {
    return (
      <State
        icon={FileText}
        title={t("states.never")}
        detail={t("states.neverDetail")}
      >
        <Button look="main" onClick={write}>
          {t("states.write")}
        </Button>
      </State>
    );
  }

  const helps: Record<typeof failure, ReactNode> = {
    format: another(t("states.otherFile")),
    model: <ModelMenu />,
    silent: <ModelMenu />,
    empty: another(t("states.otherFile")),
    unreadable: another(t("states.chooseAgain")),
    unknown: (
      <>
        <Button look="main" onClick={write}>
          {t("states.retry")}
        </Button>
        <details className="w-full text-[13px]">
          <summary className="cursor-pointer text-quiet">
            {t("states.details")}
          </summary>
          <p
            dir="ltr"
            className="mt-2 rounded-control bg-fill px-3 py-2 text-start break-words select-text"
          >
            {error}
          </p>
        </details>
      </>
    ),
  };

  return (
    <State
      icon={TriangleAlert}
      iconClass="text-warning"
      title={t(`states.${failure}`)}
      detail={t(`states.${failure}Detail`)}
    >
      {helps[failure]}
    </State>
  );
};
