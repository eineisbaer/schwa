import { createContext, useContext } from "react";
import type { Cues, HistoryEntry, TranscriptStyle } from "@/bindings";
import type { ActiveJobStatus } from "@/stores/transcriptionJobsStore";
import type { Step } from "./review/places";
import type { Hit } from "./search";
import type { Passage } from "./transcript";
import type { Playback } from "./usePlayback";

/** The open recording, for everything inside the reader. */
export interface Reading {
  entry: HistoryEntry;
  /** Set while its text is being written, also for a second time. */
  job: ActiveJobStatus | undefined;
  /** `null` without times or without text. */
  cues: Cues | null;
  /** The names of the voices; empty if they were not told apart. */
  names: string[];
  style: TranscriptStyle;
  /** In the chosen view and style; empty without times. */
  passages: Passage[];
  hits: Hit[];
  /** The suggestions still open, as going through asks them. */
  steps: Step[];
  player: Playback;
  /** How a voice is called: its name, or "Sprecher 2". */
  nameOf: (speaker: number) => string;
  /** What stands for it in the transcript: its name, for "Uni" "I" or "B". */
  labelOf: (speaker: number) => string;
  onOpenModules: () => void;
}

export const ReadingContext = createContext<Reading | null>(null);

export const useReading = (): Reading => {
  const reading = useContext(ReadingContext);
  if (!reading) throw new Error("useReading outside of the reader");
  return reading;
};
