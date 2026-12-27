import React from "react";
import { AlertCircle, AlertTriangle, Info, CheckCircle } from "lucide-react";

type AlertVariant = "error" | "warning" | "info" | "success";

interface AlertProps {
  variant?: AlertVariant;
  /** When true, removes rounded corners for use inside containers */
  contained?: boolean;
  children: React.ReactNode;
  className?: string;
}

const variantStyles: Record<
  AlertVariant,
  { container: string; icon: string; text: string }
> = {
  error: { container: "bg-fill", icon: "text-error", text: "text-error" },
  warning: {
    container: "bg-fill",
    icon: "text-warning",
    text: "text-warning",
  },
  info: { container: "bg-fill", icon: "text-quiet", text: "text-print" },
  success: { container: "bg-fill", icon: "text-print", text: "text-print" },
};

const variantIcons: Record<AlertVariant, React.ElementType> = {
  error: AlertCircle,
  warning: AlertTriangle,
  info: Info,
  success: CheckCircle,
};

export const Alert: React.FC<AlertProps> = ({
  variant = "error",
  contained = false,
  children,
  className = "",
}) => {
  const styles = variantStyles[variant];
  const Icon = variantIcons[variant];

  return (
    <div
      className={`flex items-start gap-2.5 p-3 ${styles.container} ${contained ? "" : "rounded-card"} ${className}`}
    >
      <Icon
        aria-hidden="true"
        className={`size-4 shrink-0 mt-px ${styles.icon}`}
      />
      <p className={`text-[13px] leading-[18px] ${styles.text}`}>{children}</p>
    </div>
  );
};
