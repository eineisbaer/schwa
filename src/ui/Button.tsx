import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

const LOOKS = {
  /** The one button that goes on. */
  main: "bg-accent text-on-accent hover:opacity-90",
  plain: "border border-line bg-ground text-print hover:bg-fill",
  quiet: "text-quiet hover:bg-fill hover:text-print",
};

const SHARED =
  "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-control text-[13px] leading-4 font-medium whitespace-nowrap transition-colors duration-150 disabled:cursor-default disabled:opacity-45 aria-pressed:bg-accent-wash aria-pressed:text-accent aria-expanded:bg-fill-strong";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  look?: keyof typeof LOOKS;
  icon?: LucideIcon;
  children: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ look = "plain", icon: Icon, className = "", children, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      className={`${SHARED} px-3 ${LOOKS[look]} ${className}`}
      {...props}
    >
      {Icon && <Icon aria-hidden size={16} strokeWidth={1.75} />}
      {children}
    </button>
  ),
);
Button.displayName = "Button";

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  look?: keyof typeof LOOKS;
  icon: LucideIcon;
  /** Says what it does; also shown under the pointer. */
  label: string;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ look = "quiet", icon: Icon, label, className = "", ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      className={`${SHARED} w-8 ${LOOKS[look]} ${className}`}
      {...props}
    >
      <Icon aria-hidden size={16} strokeWidth={1.75} />
    </button>
  ),
);
IconButton.displayName = "IconButton";
