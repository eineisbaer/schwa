import React from "react";
import { RotateCcw } from "lucide-react";

interface ResetButtonProps {
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
  children?: React.ReactNode;
}

export const ResetButton: React.FC<ResetButtonProps> = React.memo(
  ({ onClick, disabled = false, className = "", ariaLabel, children }) => (
    <button
      type="button"
      aria-label={ariaLabel}
      className={`grid size-8 shrink-0 place-items-center rounded-control ${
        disabled
          ? "cursor-default text-quiet opacity-45"
          : "cursor-pointer text-quiet hover:bg-fill hover:text-print"
      } ${className}`}
      onClick={onClick}
      disabled={disabled}
    >
      {children ?? <RotateCcw className="size-4" aria-hidden="true" />}
    </button>
  ),
);
