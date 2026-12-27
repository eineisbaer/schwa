import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Accessibility, Check, Mic, type LucideIcon } from "lucide-react";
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
}: RowProps) => {
  const { t } = useTranslation();
  const waiting = status === "waiting";
  return (
    <li className="flex items-center gap-3 p-3 [&+&]:border-t [&+&]:border-line">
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
    </li>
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
          name={t("start.permissions.accessibility")}
          why={t("start.permissions.accessibilityWhy")}
          status={permissions.accessibility}
          action={t("start.permissions.allow")}
          instruction={turnOn}
          autoFocus={permissions.microphone === "granted"}
          onRequest={permissions.requestAccessibility}
        />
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
