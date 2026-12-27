import { X, type LucideIcon } from "lucide-react";

export const ITEM = "group relative rounded-control";
export const ROW = "flex w-full items-start gap-2 px-2.5 py-2 text-start";
export const TITLE =
  "line-clamp-2 text-[13px] leading-[17px] font-medium break-words text-print";
export const META = "mt-0.5 block text-[12px] leading-4 text-quiet";

export const RowIcon = ({
  icon: Icon,
  label,
  className = "text-quiet",
}: {
  icon: LucideIcon;
  label?: string;
  className?: string;
}) => (
  <>
    <Icon
      aria-hidden
      size={14}
      strokeWidth={1.75}
      className={`mt-px shrink-0 ${className}`}
    />
    {label && <span className="sr-only">{label}, </span>}
  </>
);

/** How far it is, and the way to stop it. */
export const Progress = ({
  percent,
  label,
  cancelLabel,
  tabIndex,
  onCancel,
}: {
  percent: number;
  label: string;
  cancelLabel: string;
  tabIndex?: number;
  onCancel: () => void;
}) => (
  <div className="-mt-1.5 flex items-center gap-1.5 pe-1.5 pb-1 ps-[32px]">
    <progress
      max={100}
      value={percent}
      aria-label={label}
      className="block h-[3px] min-w-0 flex-1 appearance-none overflow-hidden rounded-full bg-fill-strong [&::-webkit-progress-bar]:bg-fill-strong [&::-webkit-progress-value]:bg-accent"
    />
    <button
      type="button"
      tabIndex={tabIndex}
      aria-label={cancelLabel}
      title={cancelLabel}
      onClick={onCancel}
      className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-chip text-quiet hover:bg-fill-strong hover:text-print"
    >
      <X aria-hidden size={14} />
    </button>
  </div>
);
