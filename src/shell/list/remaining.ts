import { create } from "zustand";
import { useTranscriptionJobsStore } from "@/stores/transcriptionJobsStore";

// Enough to have seen the pace, not just the first jump.
const MIN_SECONDS = 8;
const MIN_PERCENT = 3;

/** Estimated seconds left per running job, once that means something. */
export const useRemainingStore = create<Record<number, number>>()(() => ({}));

const first = new Map<number, { at: number; percent: number }>();

useTranscriptionJobsStore.subscribe(({ jobs }) => {
  const next: Record<number, number> = {};
  const known = useRemainingStore.getState();
  for (const id of first.keys()) {
    if (jobs[id]?.state !== "running") first.delete(id);
  }
  for (const [key, job] of Object.entries(jobs)) {
    const id = Number(key);
    if (job.state !== "running" || job.percent <= 0) continue;
    const start = first.get(id);
    if (!start || job.percent < start.percent) {
      first.set(id, { at: Date.now(), percent: job.percent });
      continue;
    }
    const seconds = (Date.now() - start.at) / 1000;
    const gained = job.percent - start.percent;
    if (seconds >= MIN_SECONDS && gained >= MIN_PERCENT) {
      next[id] = ((100 - job.percent) * seconds) / gained;
    } else if (id in known) {
      next[id] = known[id];
    }
  }
  useRemainingStore.setState(next, true);
});
