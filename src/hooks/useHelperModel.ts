import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useModelStore } from "@/stores/modelStore";

/** Download id of the language detector (`LANGUAGE_DETECTOR_ID` in Rust). */
export const LANGUAGE_DETECTOR_ID = "language-detector";
/** Download id of the speaker model (`SPEAKER_MODEL_ID` in Rust). */
export const SPEAKER_MODEL_ID = "speaker-model";

/** Downloads like a transcription model, but can't be chosen as one. */
export const isHelperModel = (id: string): boolean =>
  id === LANGUAGE_DETECTOR_ID || id === SPEAKER_MODEL_ID;

/**
 * The download state of a helper model, shared everywhere it's offered.
 * `check` and `fetch` must not change between renders.
 */
export const useHelperModel = (
  id: string,
  check: () => Promise<boolean>,
  fetch: () => Promise<unknown>,
) => {
  const [downloaded, setDownloaded] = useState<boolean | null>(null);
  const [starting, setStarting] = useState(false);
  const progress = useModelStore((state) => state.downloadProgress[id]);

  const refresh = useCallback(() => check().then(setDownloaded), [check]);

  useEffect(() => {
    refresh();
    // A model download can bring a helper along, so any completion may change
    // it.
    const unlisten = listen("model-download-complete", refresh);
    return () => {
      unlisten.then((stop) => stop());
    };
  }, [refresh]);

  const download = useCallback(async () => {
    setStarting(true);
    try {
      // Failure notices come from the model store's download-failed listener.
      await fetch();
    } finally {
      setStarting(false);
    }
    await refresh();
  }, [fetch, refresh]);

  // Stops at once in the UI; the next download resumes where this one ended.
  const cancel = useCallback(() => {
    setStarting(false);
    return useModelStore.getState().cancelDownload(id);
  }, [id]);

  return {
    downloaded,
    downloading: starting || progress !== undefined,
    percent: Math.round(progress?.percentage ?? 0),
    download,
    cancel,
    refresh,
  };
};

export type HelperModel = ReturnType<typeof useHelperModel>;
