import type { DocumentHead, ExportFormat, HistoryEntry } from "@/bindings";

/**
 * What the head of the "Uni" document starts with: what was typed before, else
 * what the recording tells. Only one made here says when it was made.
 */
export const documentHead = (
  entry: HistoryEntry,
  locale: string,
  duration: (minutes: number) => string,
): DocumentHead => {
  if (entry.document_head) return entry.document_head;
  const seconds = entry.duration_ms === null ? null : entry.duration_ms / 1000;
  // It was saved when it ended.
  const began =
    entry.source_name === null
      ? new Date((entry.timestamp - (seconds ?? 0)) * 1000)
      : null;
  const written = (options: Intl.DateTimeFormatOptions) =>
    began ? new Intl.DateTimeFormat(locale, options).format(began) : "";
  return {
    interviewer: "",
    date: written({ day: "2-digit", month: "2-digit", year: "numeric" }),
    place: "",
    time: written({ hour: "2-digit", minute: "2-digit" }),
    duration:
      seconds === null ? "" : duration(Math.max(1, Math.round(seconds / 60))),
    person: "",
    age: "",
    gender: "",
  };
};

/**
 * What to store when the title field is left: `null` to leave things as they
 * are, "" to bring the recording's own title back.
 */
export const nameToStore = (draft: string, shown: string): string | null => {
  const name = draft.trim();
  return name === shown ? null : name;
};

/** The hit before or after this one, going round at both ends. */
export const stepHit = (hit: number, count: number, by: number): number =>
  count > 0 ? (((hit + by) % count) + count) % count : 0;

/** Whether the file cannot be made without knowing when each word was said. */
export const needsTimes = (format: ExportFormat): boolean =>
  format === "rtf" || format === "srt" || format === "vtt";
