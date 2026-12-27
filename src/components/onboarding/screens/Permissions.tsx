import { useEffect, useState, type ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Accessibility, Check, Mic, type LucideIcon } from "lucide-react";
import { commands } from "@/bindings";
import { Button } from "@/ui/Button";
import type { Permissions as PermissionsState } from "../usePermissions";

interface RowProps {
  icon: LucideIcon;
  name: string;
  why: string;
  status: PermissionsState["microphone"];
  action: string;
  /** While waiting, what to do in the system, in place of `why`. */
  instruction?: string;
  autoFocus: boolean;
  onRequest: () => void;
  /** Under the row. */
  children?: ReactNode;
}

const Row = ({
  icon: Icon,
  name,
  why,
  status,
  action,
  instruction,
  autoFocus,
  onRequest,
  children,
}: RowProps) => {
  const { t } = useTranslation();
  const waiting = status === "waiting";
  return (
    <li className="flex flex-wrap items-center gap-3 p-3 [&+&]:border-t [&+&]:border-line">
      <Icon
        aria-hidden
        size={20}
        strokeWidth={1.75}
        className="shrink-0 text-quiet"
      />
      <div className="min-w-0 flex-1">
        <p className="m-0 font-semibold">{name}</p>
        <p
          className={`m-0 text-pretty ${waiting && instruction ? "text-print" : "text-quiet"}`}
        >
          {(waiting && instruction) || why}
        </p>
      </div>
      <span role="status" className="shrink-0">
        {status === "granted" ? (
          <span className="flex items-center gap-1 font-semibold text-accent">
            <Check aria-hidden size={16} />
            {t("start.permissions.allowed")}
          </span>
        ) : waiting ? (
          <span className="text-quiet">{t("start.permissions.waiting")}</span>
        ) : (
          <Button
            autoFocus={autoFocus}
            aria-label={t("start.permissions.allowName", { name })}
            onClick={onRequest}
          >
            {action}
          </Button>
        )}
      </span>
      {children}
    </li>
  );
};

const Key = ({ children }: { children?: ReactNode }) => (
  <kbd className="rounded-[4px] border border-line bg-fill px-1 font-sans font-semibold">
    {children}
  </kbd>
);

/** From macOS 27.3: what to press in System Settings. */
const Guide = ({
  limited,
  onShow,
}: {
  limited: boolean;
  onShow: () => void;
}) => {
  const { t } = useTranslation();
  const steps = limited
    ? ["remove", "again", "confirm"]
    : ["add", "override", "confirm"];
  return (
    <div className="flex w-full flex-col items-start gap-2.5">
      {limited && (
        <p className="m-0 rounded-control bg-warning-wash px-2.5 py-1.5 text-pretty">
          {t("start.permissions.guide.limited")}
        </p>
      )}
      <ol
        aria-label={t("start.permissions.guide.label")}
        className="m-0 flex list-decimal flex-col gap-1.5 ps-5"
      >
        {steps.map((step) => (
          <li key={step} className="text-pretty">
            <Trans
              i18nKey={`start.permissions.guide.${step}`}
              components={{ key: <Key />, b: <b /> }}
            />
          </li>
        ))}
      </ol>
      {!limited && (
        <p className="m-0 text-pretty text-quiet">
          {t("start.permissions.guide.why")}
        </p>
      )}
      <Button onClick={onShow}>{t("start.permissions.guide.show")}</Button>
    </div>
  );
};

/** Microphone, plus Accessibility on macOS, each with its own button. */
export const Permissions = ({
  permissions,
}: {
  permissions: PermissionsState;
}) => {
  const { t } = useTranslation();
  const isMac = permissions.platform === "macos";
  // macOS asks only once for the microphone: after that the row says what to
  // turn on in System Settings.
  const [micInSettings, setMicInSettings] = useState(false);
  const turnOn = t("start.permissions.turnOn");
  const { byList, limited } = permissions;
  const asked = permissions.accessibility === "waiting";
  const guiding =
    byList && permissions.accessibility !== "granted" && (asked || limited);

  // System Settings would cover the steps.
  const beside = guiding && asked;
  useEffect(() => {
    if (!beside) return;
    commands.showBesideSettings(true).catch(console.warn);
    return () => {
      commands.showBesideSettings(false).catch(console.warn);
    };
  }, [beside]);

  return (
    <ul className="m-0 list-none rounded-card border border-line p-0">
      <Row
        icon={Mic}
        name={t("start.permissions.microphone")}
        why={t("start.permissions.microphoneWhy")}
        status={permissions.microphone}
        action={t(
          permissions.microphoneAsked && isMac
            ? "start.permissions.openSettings"
            : "start.permissions.allow",
        )}
        instruction={micInSettings ? turnOn : undefined}
        autoFocus={permissions.microphone !== "granted"}
        onRequest={() => {
          setMicInSettings(!isMac || permissions.microphoneAsked);
          permissions.requestMicrophone();
        }}
      />
      {isMac && (
        <Row
          icon={Accessibility}
          name={t(
            byList
              ? "start.permissions.shortcut"
              : "start.permissions.accessibility",
          )}
          why={t("start.permissions.accessibilityWhy")}
          status={permissions.accessibility}
          action={t("start.permissions.allow")}
          instruction={byList ? undefined : turnOn}
          autoFocus={permissions.microphone === "granted"}
          onRequest={permissions.requestAccessibility}
        >
          {guiding && (
            <Guide
              limited={limited}
              onShow={permissions.requestAccessibility}
            />
          )}
        </Row>
      )}
    </ul>
  );
};

/** "Später" until everything is allowed, then "Weiter". */
export const PermissionsAction = ({
  permissions,
  onContinue,
}: {
  permissions: PermissionsState;
  onContinue: () => void;
}) => {
  const { t } = useTranslation();
  return permissions.allGranted ? (
    <Button key="next" autoFocus look="main" onClick={onContinue}>
      {t("start.next")}
    </Button>
  ) : (
    <Button key="later" onClick={onContinue}>
      {t("start.later")}
    </Button>
  );
};
