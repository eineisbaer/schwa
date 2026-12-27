import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown } from "lucide-react";

export interface DropdownOption {
  value: string;
  label: React.ReactNode;
  description?: string;
  disabled?: boolean;
}

interface DropdownProps {
  options: DropdownOption[];
  className?: string;
  menuClassName?: string;
  selectedValue: string | null;
  onSelect: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  onOpen?: () => void;
  /** Where the menu opens: below the button (default), or above it. */
  placement?: "below" | "above";
  /** Kept for onboarding; there is one look. */
  tone?: "brand" | "neutral";
}

export const Dropdown: React.FC<DropdownProps> = ({
  options,
  selectedValue,
  onSelect,
  className = "",
  menuClassName,
  placeholder,
  disabled = false,
  onOpen,
  placement = "below",
}) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const selectedOption = options.find(
    (option) => option.value === selectedValue,
  );

  const handleSelect = (value: string) => {
    onSelect(value);
    setIsOpen(false);
  };

  const handleToggle = () => {
    if (disabled) return;
    if (!isOpen) onOpen?.();
    // A click doesn't focus a button in WebKit, so Escape would miss it.
    triggerRef.current?.focus();
    setIsOpen(!isOpen);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      setIsOpen(false);
      triggerRef.current?.focus();
      return;
    }
    // Arrows open the list and walk it, like a macOS pop-up button.
    const step =
      event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    if (!isOpen) {
      handleToggle();
      return;
    }
    const items = [
      ...(dropdownRef.current?.querySelectorAll<HTMLButtonElement>(
        "[data-option]:not(:disabled)",
      ) ?? []),
    ];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = at < 0 ? (step > 0 ? 0 : items.length - 1) : at + step;
    items[Math.max(0, Math.min(items.length - 1, next))]?.focus();
  };

  return (
    <div
      className={`relative ${className}`}
      ref={dropdownRef}
      onKeyDown={handleKeyDown}
    >
      <button
        type="button"
        ref={triggerRef}
        className="grid h-8 w-full min-w-[180px] cursor-pointer grid-cols-[1fr_auto] items-center gap-2 rounded-control border border-line bg-ground ps-2.5 pe-2 text-start text-[13px] font-medium enabled:hover:bg-fill aria-expanded:bg-fill disabled:cursor-default disabled:opacity-45"
        onClick={handleToggle}
        disabled={disabled}
        aria-expanded={isOpen}
      >
        <span className="truncate">
          {selectedOption?.label || placeholder || t("pages.choose")}
        </span>
        <ChevronDown
          className={`size-4 text-quiet ${isOpen ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>
      {isOpen && !disabled && (
        <div
          // Near the bottom of the page it would open out of sight.
          ref={(menu) => menu?.scrollIntoView({ block: "nearest" })}
          className={`absolute ${placement === "above" ? "bottom-full mb-1" : "top-full mt-1"} z-50 max-h-60 overflow-y-auto rounded-panel border border-line bg-ground p-1.5 text-[13px] leading-[18px] shadow-[0_10px_34px_rgb(0_0_0/0.2)] dark:bg-side ${
            menuClassName ?? "end-0 w-max min-w-full max-w-xs"
          }`}
        >
          {options.length === 0 ? (
            <div className="px-2.5 py-1.5 text-quiet">
              {t("common.noOptionsFound")}
            </div>
          ) : (
            options.map((option) => {
              const isChosen = selectedValue === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  data-option
                  aria-current={isChosen || undefined}
                  className={`flex w-full cursor-pointer items-center gap-2 rounded-chip px-2.5 py-1.5 text-start enabled:hover:bg-fill focus:bg-fill focus-visible:-outline-offset-2 disabled:cursor-default disabled:opacity-45 ${
                    isChosen ? "bg-accent-wash" : ""
                  }`}
                  onClick={() => handleSelect(option.value)}
                  disabled={option.disabled}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium break-words whitespace-normal">
                      {option.label}
                    </span>
                    {option.description && (
                      <span className="block whitespace-normal text-[12px] leading-4 text-quiet">
                        {option.description}
                      </span>
                    )}
                  </span>
                  {isChosen && (
                    <Check className="size-4 shrink-0" aria-hidden="true" />
                  )}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
