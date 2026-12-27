import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/ui/Button";

interface PanelProps {
  /** Where this is in the first start; a screen on its own has none. */
  step?: number;
  count?: number;
  title: string;
  sub?: ReactNode;
  children: ReactNode;
  onBack?: () => void;
  /** The buttons that go on. */
  actions?: ReactNode;
  /** A line under the panel, for what happens in the background. */
  status?: ReactNode;
}

/** A quiet panel in the middle of the window. */
export const Panel = ({
  step,
  count,
  title,
  sub,
  children,
  onBack,
  actions,
  status,
}: PanelProps) => {
  const { t } = useTranslation();
  const heading = useId();

  return (
    <div
      data-onboarding=""
      className="flex h-screen w-full cursor-default overflow-y-auto bg-side p-4 text-[13px] leading-[19px] text-print select-none"
    >
      <main className="m-auto flex w-full max-w-[480px] flex-col gap-2">
        <section
          aria-labelledby={heading}
          className="flex min-h-[480px] flex-col rounded-panel border border-line bg-ground p-7 shadow-[0_10px_34px_rgb(0_0_0/0.08)]"
        >
          {step !== undefined && (
            <p className="m-0 mb-1 text-quiet">
              {t("start.step", { step, count })}
            </p>
          )}
          <h1
            id={heading}
            className="m-0 text-[20px] leading-[26px] font-semibold text-balance"
          >
            {title}
          </h1>
          {sub && <p className="m-0 mt-1.5 text-pretty text-quiet">{sub}</p>}
          <div className="mt-5 flex flex-1 flex-col">{children}</div>
          {(onBack || actions) && (
            <footer className="mt-5 flex items-center gap-2">
              {onBack && (
                <Button look="quiet" className="-ms-3" onClick={onBack}>
                  {t("start.back")}
                </Button>
              )}
              <div className="ms-auto flex gap-2">{actions}</div>
            </footer>
          )}
        </section>
        <div className="flex min-h-8 items-center justify-center gap-2 text-center text-quiet">
          {status}
        </div>
      </main>
    </div>
  );
};
