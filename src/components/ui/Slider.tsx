import React from "react";
import { useTranslation } from "react-i18next";
import { SettingContainer } from "./SettingContainer";
import { ResetButton } from "./ResetButton";

interface SliderProps {
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  label: string;
  description: string;
  descriptionMode?: "inline" | "tooltip";
  grouped?: boolean;
  showValue?: boolean;
  formatValue?: (value: number) => string;
  onReset?: () => void;
  isResetting?: boolean;
}

export const Slider: React.FC<SliderProps> = ({
  value,
  onChange,
  min,
  max,
  step = 0.01,
  disabled = false,
  label,
  description,
  descriptionMode = "tooltip",
  grouped = false,
  showValue = true,
  formatValue = (v) => v.toFixed(2),
  onReset,
  isResetting = false,
}) => {
  const { t } = useTranslation();
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onChange(parseFloat(e.target.value));
  };

  return (
    <SettingContainer
      title={label}
      description={description}
      descriptionMode={descriptionMode}
      grouped={grouped}
      layout="horizontal"
      disabled={disabled}
    >
      <div className="w-full">
        <div className="flex items-center gap-2 h-8">
          <input
            type="range"
            aria-label={label}
            min={min}
            max={max}
            step={step}
            value={value}
            onChange={handleChange}
            // Or the reader's keys, which listen on the whole window, would
            // skip through the recording instead.
            onKeyDown={(event) => {
              if (event.key.startsWith("Arrow")) event.stopPropagation();
            }}
            disabled={disabled}
            className="h-1 w-32 cursor-pointer appearance-none rounded-full bg-fill-strong bg-linear-to-r from-accent to-accent bg-left bg-no-repeat focus-visible:outline-hidden disabled:cursor-default disabled:opacity-45 rtl:bg-right [&:focus-visible::-webkit-slider-thumb]:outline-2 [&:focus-visible::-webkit-slider-thumb]:outline-offset-2 [&:focus-visible::-webkit-slider-thumb]:outline-accent [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-edge [&::-webkit-slider-thumb]:bg-raised"
            style={{
              backgroundSize: `${((value - min) / (max - min)) * 100}% 100%`,
            }}
          />
          {showValue && (
            <span className="w-12 text-end text-[13px] text-quiet tabular-nums">
              {formatValue(value)}
            </span>
          )}
          {onReset && (
            <ResetButton
              onClick={onReset}
              disabled={disabled || isResetting}
              ariaLabel={t("common.resetSetting", { setting: label })}
            />
          )}
        </div>
      </div>
    </SettingContainer>
  );
};
