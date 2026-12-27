import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

/** Space between the panel and the edge of the window. */
const MARGIN = 8;

export interface TriggerProps {
  ref: RefObject<HTMLButtonElement>;
  onClick: () => void;
  "aria-haspopup": "menu" | "dialog";
  "aria-expanded": boolean;
}

interface PopoverProps {
  /** The button it hangs on: `(props) => <Button {...props}>…</Button>`. */
  trigger: (props: TriggerProps) => ReactNode;
  label: string;
  /** A menu holds `MenuItem`s only, a dialog anything. */
  role?: "menu" | "dialog";
  /** Which edge of the button it lines up with. */
  align?: "start" | "end";
  width?: number;
  children: (close: () => void) => ReactNode;
}

/** A panel that opens at a button, wherever there is room for it. */
export const Popover = ({
  trigger,
  label,
  role = "menu",
  align = "start",
  width = 260,
  children,
}: PopoverProps) => {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    button.current?.focus();
  }, []);

  useLayoutEffect(() => {
    const at = button.current?.getBoundingClientRect();
    const box = panel.current;
    if (!open || !at || !box) return;
    const rtl = getComputedStyle(button.current!).direction === "rtl";
    box.dir = rtl ? "rtl" : "ltr";
    const left =
      (align === "start") === rtl ? at.right - box.offsetWidth : at.left;
    const most = window.innerWidth - box.offsetWidth - MARGIN;
    box.style.left = `${Math.max(MARGIN, Math.min(left, most))}px`;
    const below = window.innerHeight - at.bottom - MARGIN - 4;
    const above = at.top - MARGIN - 4;
    const up = box.scrollHeight > below && above > below;
    box.style.maxHeight = `${up ? above : below}px`;
    if (up) box.style.bottom = `${window.innerHeight - at.top + 4}px`;
    else box.style.top = `${at.bottom + 4}px`;
    const first =
      box.querySelector<HTMLElement>("[aria-checked=true]:not(:disabled)") ??
      box.querySelector<HTMLElement>(
        "button:not(:disabled), input:not(:disabled), textarea",
      );
    (first ?? box).focus({ preventScroll: true });
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const leave = (event: Event) => {
      const target = event.target as Node;
      if (button.current?.contains(target) || panel.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const shut = () => setOpen(false);
    document.addEventListener("pointerdown", leave, true);
    document.addEventListener("focusin", leave);
    window.addEventListener("resize", shut);
    return () => {
      document.removeEventListener("pointerdown", leave, true);
      document.removeEventListener("focusin", leave);
      window.removeEventListener("resize", shut);
    };
  }, [open]);

  const handleKeys = (event: KeyboardEvent) => {
    // The keys of the window below must not hear any of this.
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    const items = [
      ...panel.current!.querySelectorAll<HTMLElement>(
        "[role^=menuitem]:not(:disabled)",
      ),
    ];
    if (items.length === 0) return;
    event.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + step + items.length) % items.length].focus();
  };

  return (
    <>
      {trigger({
        ref: button,
        onClick: () => setOpen(!open),
        "aria-haspopup": role,
        "aria-expanded": open,
      })}
      {open &&
        createPortal(
          <div
            ref={panel}
            role={role}
            aria-label={label}
            tabIndex={-1}
            onKeyDown={handleKeys}
            style={{ width }}
            className="fixed z-50 overflow-y-auto overscroll-contain rounded-panel border border-line bg-ground p-1.5 text-[13px] leading-[18px] text-print shadow-[0_10px_34px_rgb(0_0_0/0.2)] outline-none motion-safe:animate-fade dark:bg-side"
          >
            {children(close)}
          </div>,
          document.body,
        )}
    </>
  );
};

interface MenuItemProps {
  onSelect: () => void;
  children: ReactNode;
  /** A second line that explains the first. */
  detail?: ReactNode;
  /** For choices: whether this one is in force. */
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
}

/** One line of a menu. Close the menu in `onSelect`, or leave it open. */
export const MenuItem = ({
  onSelect,
  children,
  detail,
  checked,
  disabled,
  danger = false,
}: MenuItemProps) => (
  <button
    type="button"
    role={checked === undefined ? "menuitem" : "menuitemradio"}
    aria-checked={checked}
    disabled={disabled}
    onClick={onSelect}
    className={`block w-full cursor-pointer rounded-chip px-2.5 py-1.5 text-start outline-none hover:bg-fill focus:bg-fill disabled:cursor-default disabled:opacity-45 aria-checked:bg-accent-wash ${danger ? "text-error" : ""}`}
  >
    <span className="block font-medium">{children}</span>
    {detail && <span className="block text-quiet">{detail}</span>}
  </button>
);
