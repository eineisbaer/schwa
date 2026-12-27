import React, { useId } from "react";
import { InfoTooltip } from "./InfoTooltip";

interface SettingContainerProps {
  title: string;
  description: string;
  children: React.ReactNode;
  /** Kept for callers; the length of the text decides. */
  descriptionMode?: "inline" | "tooltip";
  grouped?: boolean;
  layout?: "horizontal" | "stacked";
  disabled?: boolean;
  tooltipPosition?: "top" | "bottom";
  /** Horizontal only: the control takes the row's free width, for content that fits itself to it. */
  grow?: boolean;
}

/** Past this an explanation would push the rows apart; it goes behind an icon. */
const INLINE_LIMIT = 140;

export const SettingContainer: React.FC<SettingContainerProps> = ({
  title,
  description,
  children,
  layout = "horizontal",
  disabled = false,
  tooltipPosition = "top",
  grow = false,
}) => {
  const id = useId();
  const long = description.length > INLINE_LIMIT;
  const text = (
    <div
      className={`min-w-0 ${layout === "stacked" ? "" : grow ? "max-w-[55%] shrink-0" : "flex-1"}`}
    >
      <div className="flex items-center gap-1.5">
        <h3 id={id} className={`font-medium ${disabled ? "text-quiet" : ""}`}>
          {title}
        </h3>
        {long && (
          <InfoTooltip
            text={description}
            placement={tooltipPosition === "bottom" ? "below" : "above"}
          />
        )}
      </div>
      {!long && description && (
        <p className="text-[12px] leading-4 text-quiet">{description}</p>
      )}
    </div>
  );

  // The group names the control for screen readers, whatever the control is.
  if (layout === "stacked") {
    return (
      <div role="group" aria-labelledby={id} className="py-2.5">
        {text}
        <div className="mt-2 w-full">{children}</div>
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-labelledby={id}
      className="flex min-h-12 items-center justify-between gap-4 py-2"
    >
      {text}
      <div
        className={`relative flex justify-end ${grow ? "min-w-0 flex-1" : "shrink-0"}`}
      >
        {children}
      </div>
    </div>
  );
};
