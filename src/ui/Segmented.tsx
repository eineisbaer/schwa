import { useRef, type KeyboardEvent } from "react";

interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  /** `title` says more about a choice, under the pointer. */
  options: { value: T; label: string; title?: string; disabled?: boolean }[];
  onChange: (value: T) => void;
}

/** A few choices side by side, one of them in force. */
export const Segmented = <T extends string>({
  label,
  value,
  options,
  onChange,
}: SegmentedProps<T>) => {
  const root = useRef<HTMLDivElement>(null);

  const handleKeys = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const rtl = getComputedStyle(root.current!).direction === "rtl";
    const open = options.filter((option) => !option.disabled);
    const at = open.findIndex((option) => option.value === value);
    const by = rtl ? -step : step;
    const next = open[(at + by + open.length) % open.length];
    onChange(next.value);
    root.current
      ?.querySelector<HTMLElement>(`[data-value="${next.value}"]`)
      ?.focus();
  };

  return (
    <div
      ref={root}
      role="radiogroup"
      aria-label={label}
      onKeyDown={handleKeys}
      className="inline-flex h-8 shrink-0 rounded-control bg-fill-strong p-0.5"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          data-value={option.value}
          aria-checked={option.value === value}
          tabIndex={option.value === value ? 0 : -1}
          disabled={option.disabled}
          title={option.title}
          onClick={(event) => {
            onChange(option.value);
            // A click with the mouse does not keep the arrow keys here: in
            // the reader they move through the words.
            if (event.detail > 0) event.currentTarget.blur();
          }}
          className="cursor-pointer rounded-chip px-3 text-[13px] leading-4 font-medium whitespace-nowrap text-quiet transition-colors duration-150 hover:text-print disabled:cursor-default disabled:opacity-45 aria-checked:bg-raised aria-checked:text-print aria-checked:shadow-[0_1px_2px_rgb(0_0_0/0.16)]"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
};
