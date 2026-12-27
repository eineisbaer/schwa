// No editing while a job writes the text of an entry again or its voices are
// being told apart: what is typed meanwhile would get lost.
import { useTranscriptionJobsStore } from "@/stores/transcriptionJobsStore";
import { useTranscriptsStore } from "@/stores/transcriptsStore";

export const isLocked = (id: number) =>
  id in useTranscriptionJobsStore.getState().jobs ||
  useTranscriptsStore.getState().separating.has(id);

export const useLocked = (id: number) => {
  const writing = useTranscriptionJobsStore((state) => id in state.jobs);
  const separating = useTranscriptsStore((state) => state.separating.has(id));
  return writing || separating;
};
