import React from "react";

interface RadioProps {
  checked: boolean;
  className?: string;
}

/** Decorative radio mark; the surrounding row owns the role and click. */
export const Radio: React.FC<RadioProps> = ({ checked, className = "" }) => (
  <span
    aria-hidden="true"
    className={`grid place-items-center shrink-0 size-4 rounded-full border ${
      checked ? "border-accent bg-accent" : "border-edge bg-ground"
    } ${className}`}
  >
    {checked && <span className="size-1.5 rounded-full bg-on-accent" />}
  </span>
);
