import React from "react";

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  variant?: "default" | "compact";
}

export const Input: React.FC<InputProps> = ({
  className = "",
  variant = "default",
  disabled,
  ...props
}) => {
  const baseClasses =
    "rounded-control border border-line bg-ground text-[13px] text-print text-start placeholder:text-quiet";

  const interactiveClasses = disabled
    ? "cursor-default opacity-45"
    : "hover:border-edge focus:border-accent";

  const variantClasses = {
    default: "h-8 px-2.5",
    compact: "h-8 px-2.5",
  } as const;

  return (
    <input
      className={`${baseClasses} ${variantClasses[variant]} ${interactiveClasses} ${className}`}
      disabled={disabled}
      {...props}
    />
  );
};
