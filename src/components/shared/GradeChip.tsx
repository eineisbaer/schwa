import React from "react";

export type GradeLetter = "A" | "B" | "C" | "D" | "F" | "none";

interface GradeChipProps {
  letter: GradeLetter;
  /** What the chip says: "A+", "B−", or "—" / "?" when there's no grade. */
  label: string;
  /** Narrow, for past five languages in a row of columns. */
  dense?: boolean;
}

// Each letter's full class set, so no two classes compete for a property.
const LETTER_CLASSES: Record<GradeLetter, string> = {
  A: "text-on-accent font-semibold border-transparent bg-accent",
  B: "text-print font-semibold border-transparent bg-fill-strong",
  C: "text-print font-semibold bg-transparent border-edge",
  D: "text-print font-semibold bg-transparent border-dashed border-edge",
  F: "text-print font-semibold bg-transparent border-transparent",
  none: "text-quiet font-medium bg-transparent border-transparent",
};

/** A model's accuracy grade for one language. */
export const GradeChip: React.FC<GradeChipProps> = ({
  letter,
  label,
  dense = false,
}) => (
  <span
    className={`inline-grid place-items-center rounded-chip border leading-none h-5 ${dense ? "min-w-[24px] px-[2px]" : "min-w-[28px] px-[5px]"} text-[12px] ${LETTER_CLASSES[letter]}`}
  >
    {/* Trim to cap height so the letter, is centered. */}
    <span className="block [text-box:trim-both_cap_alphabetic]">{label}</span>
  </span>
);
