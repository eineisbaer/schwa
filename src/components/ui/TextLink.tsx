import React from "react";

/** An inline, low-emphasis action within a sentence. */
export const TextLink: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement>
> = ({ className = "", type = "button", ...props }) => (
  <button
    type={type}
    className={`cursor-pointer rounded-sm py-[2px] text-[13px] text-accent underline-offset-[3px] hover:underline ${className}`}
    {...props}
  />
);
