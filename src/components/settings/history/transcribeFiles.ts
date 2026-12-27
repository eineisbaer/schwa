import { open } from "@tauri-apps/plugin-dialog";
import { create } from "zustand";
import { notify, useNoticeStore } from "@/stores/noticeStore";
import i18n from "@/i18n";
import { commands, type JobOptions } from "@/bindings";
import { useAddStore } from "@/add/addStore";

// What the file picker offers. Dropped files of any type are still tried.
const MEDIA_EXTENSIONS = [
  "mp3",
  "m4a",
  "aac",
  "wav",
  "flac",
  "ogg",
  "oga",
  "opus",
  "aif",
  "aiff",
  "mp4",
  "m4v",
  "mov",
  "webm",
  "mkv",
  "avi",
  "wma",
];

const fileName = (path: string) => path.split(/[\\/]/).pop() || path;

/** Lets someone pick files and asks how to write them. */
export const askForFiles = async (): Promise<void> => {
  const selected = await open({
    multiple: true,
    directory: false,
    filters: [
      {
        name: i18n.t("settings.history.mediaFiles"),
        extensions: MEDIA_EXTENSIONS,
      },
    ],
  });
  if (!selected) return;
  useAddStore
    .getState()
    .ask({ files: Array.isArray(selected) ? selected : [selected] });
};

export interface FileRead {
  id: number;
  name: string;
}

// Files being read before they're added to History, newest first. A long
// file takes a while to read, and History shows these in the meantime.
export const useFileReadsStore = create<{ reads: FileRead[] }>()(() => ({
  reads: [],
}));

let nextReadId = 0;

// Adds each file to History and queues it to be transcribed. Resolves to
// the ids of the entries that were added.
export const transcribeFiles = async (
  paths: string[],
  options: JobOptions,
): Promise<number[]> => {
  const reads = paths.map((path) => ({
    id: nextReadId++,
    name: fileName(path),
  }));
  // Reversed: each file lands in History above the one before it.
  useFileReadsStore.setState((state) => ({
    reads: [...[...reads].reverse(), ...state.reads],
  }));
  const added: number[] = [];
  for (const [index, path] of paths.entries()) {
    // Its audio is read in full before it appears in History.
    const result = await commands.transcribeFile(path, options).finally(() => {
      useFileReadsStore.setState((state) => ({
        reads: state.reads.filter((read) => read.id !== reads[index].id),
      }));
    });
    if (result.status === "ok") {
      added.push(result.data.id);
    } else {
      console.error(`Failed to transcribe ${path}:`, result.error);
      // Keyed by file, so each bad file keeps its own row.
      const key = `file:${path}`;
      const unreadable = result.error === "ffmpeg-missing";
      notify({
        title: i18n.t("add.cantOpen", { name: fileName(path) }),
        detail: unreadable ? i18n.t("add.format") : undefined,
        key,
        action: {
          label: i18n.t(unreadable ? "add.otherFile" : "add.retry"),
          onClick: () => {
            useNoticeStore.getState().clearLocal(key);
            if (unreadable) void askForFiles();
            else useAddStore.getState().ask({ files: [path] });
          },
        },
      });
    }
  }
  return added;
};
