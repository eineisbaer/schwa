import type { HistoryEntry } from "@/bindings";

export type EntryKind = "file" | "link" | "dictation";

export const entryKind = (entry: HistoryEntry): EntryKind =>
  entry.source_url ? "link" : entry.source_name ? "file" : "dictation";

const MEDIA_EXTENSION =
  /\.(mp3|m4a|aac|wav|flac|og[ga]|opus|aiff?|mp4|m4v|mov|webm|mkv|avi|wma)$/i;

/**
 * What a person would call this recording: the name they gave it, the video title, the file name
 * without its extension, or how a dictation begins.
 */
export const entryTitle = (entry: HistoryEntry): string => {
  if (entry.name) return entry.name;
  if (entry.source_url && entry.source_name) return entry.source_name;
  if (entry.source_name) return entry.source_name.replace(MEDIA_EXTENSION, "");
  const text = (entry.post_processed_text ?? entry.transcription_text).trim();
  if (!text) return entry.title;
  const start = text.slice(0, 60);
  return start.length < text.length
    ? `${start.replace(/\s+\S*$/, "")} …`
    : start;
};

export const fileNameOf = (path: string): string =>
  path.split(/[\\/]/).pop() || path;
