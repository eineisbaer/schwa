import React from "react";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?:
    | "primary"
    | "primary-soft"
    | "secondary"
    | "outline"
    | "warning"
    | "danger"
    | "danger-ghost"
    | "ghost";
  size?: "sm" | "md" | "lg";
}

// The looks of src/ui/Button.tsx, under this component's names.
const PLAIN = "border-line bg-ground text-print enabled:hover:bg-fill";
const BARE = "border-transparent enabled:hover:bg-fill";

const VARIANTS = {
  primary:
    "border-transparent bg-accent text-on-accent enabled:hover:opacity-90",
  "primary-soft": PLAIN,
  secondary: PLAIN,
  outline: PLAIN,
  warning: PLAIN,
  danger: "border-line bg-ground text-error enabled:hover:bg-fill",
  "danger-ghost": `${BARE} text-error`,
  ghost: `${BARE} text-current`,
};

const SIZES = {
  sm: "min-h-8 px-3",
  md: "min-h-8 px-3",
  lg: "min-h-9 px-4",
};

export const Button: React.FC<ButtonProps> = ({
  children,
  className = "",
  variant = "primary",
  size = "md",
  ...props
}) => (
  <button
    className={`cursor-pointer rounded-control border text-[13px] leading-4 font-medium transition-colors duration-150 motion-reduce:transition-none disabled:cursor-default disabled:opacity-45 ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
    {...props}
  >
    {children}
  </button>
);
