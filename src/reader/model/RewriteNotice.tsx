import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { create } from "zustand";
import { commands } from "@/bindings";
import { getTranslatedModelName } from "@/lib/utils/modelTranslation";
import { useModelStore } from "@/stores/modelStore";
import { notify } from "@/stores/noticeStore";
import { useTranscriptionJobsStore } from "@/stores/transcriptionJobsStore";
import { hasText, useTranscriptsStore } from "@/stores/transcriptsStore";
import { Button, IconButton } from "@/ui/Button";
import { useReading } from "../reading";
import { useViewStore } from "../viewStore";
import { compareCues, type Comparison } from "./compare";

interface Rewrite {
  /** Tells one rewrite of an entry from the next. */
  serial: number;
  restored: boolean;
  closed: boolean;
}

interface Rewrites {
  /** Entries written again since the app started. */
  done: Readonly<Record<number, Rewrite>>;
  /** The model that is writing an entry, as far as it is known. */
  models: Readonly<Record<number, string>>;
}

const useRewrites = create<Rewrites>()(() => ({ done: {}, models: {} }));

/** The job itself does not say which model it runs: whoever starts it does. */
export const setWritingModel = (id: number, model: string) =>
  useRewrites.setState(({ models }) => ({
    models: { ...models, [id]: model },
  }));

const entryOf = (id: number) =>
  useTranscriptsStore.getState().entries.find((entry) => entry.id === id);

// Watched from the start of the app, so that a text that was written while
// another one was open is reported too.
const revisions = new Map<number, number>();
let serial = 0;
useTranscriptionJobsStore.subscribe(({ jobs }) => {
  for (const id of Object.keys(jobs).map(Number)) {
    const entry = entryOf(id);
    if (!revisions.has(id) && entry && hasText(entry)) {
      revisions.set(id, entry.revision);
    }
  }
  for (const [id, before] of revisions) {
    if (id in jobs) continue;
    revisions.delete(id);
    const entry = entryOf(id);
    // A cancelled or failed job ends too, but leaves the entry as it was.
    const written = entry?.has_previous && entry.revision > before;
    useRewrites.setState(({ done, models }) => {
      const { [id]: _, ...others } = models;
      if (!written) return { models: others };
      serial += 1;
      const rewrite = { serial, restored: false, closed: false };
      return { done: { ...done, [id]: rewrite }, models: others };
    });
  }
});

const Line = ({ children }: { children: ReactNode }) => (
  <div className="mx-7 mb-2 flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-control bg-accent-wash py-1.5 ps-3 pe-1.5 text-[13px] leading-[18px] motion-safe:animate-fade">
    {children}
  </div>
);

const Writing = () => {
  const { t } = useTranslation();
  const { entry, job } = useReading();
  const id = useRewrites((state) => state.models[entry.id]);
  const model = useModelStore((state) =>
    state.models.find((other) => other.id === id),
  );
  const percent = job?.state === "running" ? job.percent : null;

  const text = () => {
    if (percent === null) return t("rewrite.waiting");
    if (!model) return t("rewrite.writingUnnamed", { percent });
    const name = getTranslatedModelName(model, t);
    return t("rewrite.writing", { model: name, percent });
  };

  return (
    <Line>
      <span className="tabular-nums">{text()}</span>
      <span className="text-quiet">
        {t("rewrite.readOn")} {t("edit.lockedWriting")}
      </span>
      <span
        role="progressbar"
        aria-label={t("rewrite.progress")}
        aria-valuenow={percent ?? 0}
        className="h-1.5 min-w-16 flex-1 overflow-hidden rounded-full bg-fill-strong"
      >
        <span
          className="block h-full bg-accent"
          style={{ width: `${percent ?? 0}%` }}
        />
      </span>
      <Button
        className="h-7"
        onClick={() => void commands.cancelHistoryEntryTranscription(entry.id)}
      >
        {t("rewrite.cancel")}
      </Button>
    </Line>
  );
};

const Written = ({ rewrite }: { rewrite: Rewrite }) => {
  const { t } = useTranslation();
  const { entry } = useReading();
  const { id, revision } = entry;
  const changed = useViewStore((state) => state.changed);
  const setChanged = useViewStore((state) => state.setChanged);
  /** `result` is `null` if the two texts cannot be compared. */
  const [found, setFound] = useState<{
    serial: number;
    result: Comparison | null;
  } | null>(null);
  const [swapping, setSwapping] = useState(false);
  const { serial, restored } = rewrite;

  useEffect(() => {
    if (restored) return;
    let stale = false;
    void Promise.all([
      commands.getPreviousCues(id),
      commands.getHistoryCues(id),
    ]).then(([before, now]) => {
      if (stale) return;
      const result =
        before.status === "ok" && now.status === "ok" && before.data && now.data
          ? compareCues(before.data.items, now.data.items)
          : null;
      setFound({ serial, result });
      // An edit moves the words, and the marks with them.
      if (useViewStore.getState().changed) setChanged(result?.cues ?? null);
    });
    return () => {
      stale = true;
    };
  }, [id, revision, serial, restored, setChanged]);

  const update = (change: Partial<Rewrite>) =>
    useRewrites.setState(({ done }) => ({
      done: { ...done, [id]: { ...done[id], ...change } },
    }));

  const swap = async () => {
    setSwapping(true);
    setChanged(null);
    const result = await commands.restorePreviousText(id);
    setSwapping(false);
    if (result.status === "ok") update({ restored: !restored });
    else {
      console.error("Failed to restore the former text:", result.error);
      notify({ title: t("rewrite.restoreFailed") });
    }
  };

  if (!restored && found?.serial !== serial) return null;
  const comparison = restored ? null : found!.result;

  const text = () => {
    if (restored) return t("rewrite.restored");
    if (!comparison) return t("rewrite.done");
    if (comparison.places === 0) return t("rewrite.same");
    return t("rewrite.differs", { count: comparison.places });
  };

  return (
    <Line>
      <span role="status" className="font-medium">
        {text()}
      </span>
      {comparison && comparison.places > 0 && (
        <Button
          className="h-7"
          onClick={() => setChanged(changed ? null : comparison.cues)}
        >
          {t(changed ? "rewrite.unmark" : "rewrite.mark")}
        </Button>
      )}
      <Button className="h-7" disabled={swapping} onClick={() => void swap()}>
        {t(restored ? "rewrite.newAgain" : "rewrite.restore")}
      </Button>
      <IconButton
        icon={X}
        label={t("rewrite.close")}
        className="ms-auto h-7 w-7"
        onClick={() => {
          setChanged(null);
          update({ closed: true });
        }}
      />
    </Line>
  );
};

/**
 * Says that a text is being written again, and afterwards what changed. Also
 * why nothing can be corrected while its voices are being told apart.
 */
export const RewriteNotice = () => {
  const { t } = useTranslation();
  const { entry, job } = useReading();
  const separating = useTranscriptsStore((state) =>
    state.separating.has(entry.id),
  );
  const rewrite = useRewrites((state) => state.done[entry.id]);
  const setChanged = useViewStore((state) => state.setChanged);
  const busy = !!job;
  useEffect(() => {
    if (busy) setChanged(null);
  }, [busy, setChanged]);

  if (!hasText(entry)) return null;
  if (job) return <Writing />;
  if (separating) {
    return (
      <Line>
        <span role="status">{t("edit.lockedSeparating")}</span>
      </Line>
    );
  }
  if (!rewrite || rewrite.closed) return null;
  return <Written key={entry.id} rewrite={rewrite} />;
};
