import type { Asked } from "./addStore";

const SHOWN = 3;

const fileName = (path: string) => path.split(/[\\/]/).pop() || path;

/** What came in, as the question shows it. */
export const contents = (
  { files, links, recording }: Asked,
  recordingName: string,
) => {
  const all = [
    ...(recording === null ? [] : [recordingName]),
    ...files.map(fileName),
    ...links.map((link) => link.title || link.url),
  ];
  // The length of a file is only known once it is read.
  const known =
    files.length === 0 && links.every((link) => link.duration_secs != null);
  return {
    names: all.slice(0, SHOWN),
    more: Math.max(0, all.length - SHOWN),
    lengthMs: known
      ? links.reduce(
          (sum, link) => sum + (link.duration_secs ?? 0) * 1000,
          recording ?? 0,
        )
      : null,
  };
};
