import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CircleAlert, TriangleAlert, X } from "lucide-react";
import { noticeDisplay } from "@/lib/notices";
import {
  type LocalLevel,
  type LocalNotice,
  useNoticeStore,
} from "@/stores/noticeStore";
import { Button, IconButton } from "@/ui/Button";

// Longer than a usual toast: a notice can carry a raw error worth reading.
const TOAST_MS = 8000;

interface NoticeRowProps {
  level: LocalLevel;
  title: string;
  explanation?: string;
  detail?: string | null;
  action?: LocalNotice["action"];
  onDismiss: () => void;
}

const NoticeRow: React.FC<NoticeRowProps> = ({
  level,
  title,
  explanation,
  detail,
  action,
  onDismiss,
}) => {
  const { t } = useTranslation();
  const info = level === "info";
  const Icon = level === "error" ? CircleAlert : TriangleAlert;

  return (
    <div
      className={`flex gap-2.5 py-2 pe-1.5 ps-3.5 ${info ? "items-center" : "items-start"}`}
    >
      {!info && (
        <Icon
          aria-hidden
          size={16}
          className={`mt-2 shrink-0 ${level === "error" ? "text-error" : "text-warning"}`}
        />
      )}
      <div
        className={`min-w-0 flex-1 select-text break-words ${info ? "" : "py-1.5"}`}
      >
        <p className={info ? "" : "font-semibold"}>{title}</p>
        {explanation && <p className="mt-0.5 text-quiet">{explanation}</p>}
        {detail && <p className="mt-0.5 text-quiet">{detail}</p>}
        {action && !info && (
          <button
            type="button"
            onClick={action.onClick}
            className="mt-1 cursor-pointer rounded-chip font-semibold text-accent hover:underline"
          >
            {action.label}
          </button>
        )}
      </div>
      {action && info && (
        <Button
          look="quiet"
          onClick={action.onClick}
          className="text-accent! hover:text-accent"
        >
          {action.label}
        </Button>
      )}
      <IconButton icon={X} label={t("common.close")} onClick={onDismiss} />
    </div>
  );
};

const NoticeCard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const toasts = useNoticeStore((s) => s.toasts);
  const local = useNoticeStore((s) => s.local);
  const notices = useNoticeStore((s) => s.notices);
  const panelOpen = useNoticeStore((s) => s.panelOpen);
  const footerShown = useNoticeStore((s) => s.footerShown);
  const hide = useNoticeStore((s) => s.hide);
  const hold = useNoticeStore((s) => s.hold);
  const card = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const held = hovered || focused;

  useEffect(() => {
    if (!held) return;
    hold(true);
    return () => hold(false);
  }, [held, hold]);

  // A focused button that goes away with its row never reports a blur.
  useEffect(() => {
    setFocused(card.current!.contains(document.activeElement));
  }, [local]);

  // A new or repeated notice restarts the time. "info" notices keep their own,
  // and one of those ending must not restart it.
  const passing = toasts.filter(
    (id) => !local.some((n) => n.id === id && n.level === "info"),
  );
  const newest = local.find((n) => passing.includes(n.id));
  const waiting = passing.join();
  useEffect(() => {
    if (panelOpen || held || !waiting) return;
    const timer = setTimeout(hide, TOAST_MS);
    return () => clearTimeout(timer);
  }, [panelOpen, held, waiting, newest, notices, hide]);

  // Only the open list closes this way. A toast ends by itself, and dialogs
  // and shortcut capture have their own use for Escape.
  useEffect(() => {
    if (!panelOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    const handleClickOutside = (event: MouseEvent) => {
      if (!(event.target as Element).closest("[data-notices]")) hide();
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [panelOpen, hide]);

  // Over dialogs, and above the player's buttons. Onboarding has its Continue
  // button where the card would be, so there it sits below the window's top bar.
  const position = footerShown ? "bottom-[76px]" : "top-14";

  return (
    <div
      ref={card}
      data-notices
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) =>
        setFocused(event.currentTarget.contains(event.relatedTarget))
      }
      className={`fixed ${position} end-4 z-[60] max-h-[60vh] w-[320px] divide-y divide-line overflow-y-auto rounded-panel border border-line bg-ground text-[13px] leading-[18px] text-print shadow-[0_10px_34px_rgb(0_0_0/0.2)] motion-safe:animate-fade dark:bg-side`}
    >
      {children}
    </div>
  );
};

/**
 * The only place messages are drawn. It's mounted outside the app's screens, so
 * it also works during onboarding, and a toast opens into the panel in place:
 * they're this one card, showing some notices or all of them.
 */
export const NoticePanel: React.FC = () => {
  const { t } = useTranslation();
  const notices = useNoticeStore((s) => s.notices);
  const local = useNoticeStore((s) => s.local);
  const toasts = useNoticeStore((s) => s.toasts);
  const panelOpen = useNoticeStore((s) => s.panelOpen);
  const dismiss = useNoticeStore((s) => s.dismiss);
  const clearLocal = useNoticeStore((s) => s.clearLocal);

  const isShown = (id: string) => panelOpen || toasts.includes(id);
  const rows: (NoticeRowProps & { id: string })[] = [
    ...local
      .filter((notice) => isShown(notice.id))
      .map(({ id, level, title, detail, action }) => ({
        id,
        level,
        title,
        detail,
        action,
        onDismiss: () => clearLocal(id),
      })),
    ...notices
      .filter((notice) => isShown(notice.source))
      .map((notice) => {
        const { title, explanation } = noticeDisplay(notice.code);
        return {
          id: notice.source,
          level: notice.level,
          title: t(title),
          explanation: explanation?.(t),
          detail: notice.detail,
          onDismiss: () => dismiss(notice),
        };
      }),
  ];

  return (
    <>
      {/* Always mounted: a screen reader only announces changes to a live
          region that was already there. New toasts only: the open list is
          content to move through, not to read out. */}
      <div role="status" aria-atomic="true" className="sr-only">
        {rows
          .filter(({ id }) => toasts.includes(id))
          .flatMap(({ title, explanation, detail }) => [
            title,
            explanation,
            detail,
          ])
          .filter(Boolean)
          .map((line, index) => (
            <p key={index}>{line}</p>
          ))}
      </div>
      {rows.length > 0 && (
        <NoticeCard>
          {rows.map(({ id, ...row }) => (
            <NoticeRow key={id} {...row} />
          ))}
        </NoticeCard>
      )}
    </>
  );
};
