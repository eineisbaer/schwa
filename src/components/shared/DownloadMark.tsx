import React from "react";
import { ArrowDown } from "lucide-react";

/** Marks something not downloaded yet; turns solid while its `group` row is hovered. */
export const DownloadMark: React.FC<{ accent?: boolean }> = () => (
  <span
    aria-hidden="true"
    className="grid size-[18px] shrink-0 place-items-center rounded-full border-[1.5px] border-dashed border-edge text-quiet group-hover:border-solid group-hover:border-accent group-hover:text-accent"
  >
    <ArrowDown className="size-[11px]" strokeWidth={2.75} />
  </span>
);
