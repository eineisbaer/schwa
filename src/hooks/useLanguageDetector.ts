import { commands } from "@/bindings";
import { LANGUAGE_DETECTION_MODEL, modelFile } from "@handy-computer/models";
import { BYTES_PER_MB, formatModelSize } from "@/lib/utils/format";
import { LANGUAGE_DETECTOR_ID, useHelperModel } from "./useHelperModel";

/** The size of the detector file the backend fetches. */
export const LANGUAGE_DETECTOR_SIZE = formatModelSize(
  modelFile(LANGUAGE_DETECTION_MODEL).size / BYTES_PER_MB,
);

const check = () => commands.isLanguageDetectorDownloaded();
const fetch = () => commands.downloadLanguageDetector();

/** The language detector's download state, shared everywhere it's offered. */
export const useLanguageDetector = () =>
  useHelperModel(LANGUAGE_DETECTOR_ID, check, fetch);
