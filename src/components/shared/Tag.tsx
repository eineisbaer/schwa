import React from "react";

/** A small word beside a name ("Recommended", "Old format"). */
export const Tag: React.FC<React.HTMLAttributes<HTMLSpanElement>> = ({
  className = "",
  ...props
}) => (
  <span
    className={`shrink-0 whitespace-nowrap rounded-chip bg-fill-strong px-1.5 text-[11px] leading-4 font-medium text-quiet ${className}`}
    {...props}
  />
);
