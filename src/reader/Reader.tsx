import { useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useRecording } from "@/add/recording";
import { useSettings } from "@/hooks/useSettings";
import { useTranscriptionJobsStore } from "@/stores/transcriptionJobsStore";
import {
  hasText,
  useSelectedEntry,
  useTranscriptsStore,
} from "@/stores/transcriptsStore";
import { useDocumentStore } from "./documentStore";
import { Head } from "./head/Head";
import { Tools } from "./head/Tools";
import { RewriteNotice } from "./model/RewriteNotice";
import { PlayerBar } from "./player/PlayerBar";
import { ReadingContext, type Reading } from "./reading";
import { openSteps } from "./review/places";
import { ReviewCard } from "./review/ReviewCard";
import { useReviewStore } from "./review/reviewStore";
import { findHits } from "./search";
import { NothingOpen } from "./states/NothingOpen";
import { NoText } from "./states/NoText";
import { toSubtitles } from "./subtitles";
import { TextView } from "./text/TextView";
import type { WordKeys } from "./text/useWordKeys";
import { Timeline } from "./timeline/Timeline";
import { toPassages, uniCodes } from "./transcript";
import { usePlayback } from "./usePlayback";
import { useReaderKeys } from "./useReaderKeys";
import { useViewStore } from "./viewStore";

/** The open recording: its text, its timeline and what can be done with it. */
export const Reader = ({ onOpenModules }: { onOpenModules: () => void }) => {
  const { t } = useTranslation();
  const entry = useSelectedEntry();
  const job = useTranscriptionJobsStore((state) =>
    entry ? state.jobs[entry.id] : undefined,
  );
  const style = useSettings().getSetting("transcript_style") ?? "verbatim";
  const view = useViewStore((state) => state.view);
  const query = useViewStore((state) => state.query);
  const open = useDocumentStore((state) => state.open);
  const loaded = useDocumentStore((state) =>
    state.id === entry?.id ? state.content : null,
  );
  const id = entry?.id;
  useEffect(() => useViewStore.getState().reset(), [id]);
  useEffect(() => void open(entry), [open, entry]);

  const player = usePlayback(
    id ?? null,
    entry?.file_name ?? null,
    entry?.original_name ?? null,
    (entry?.duration_ms ?? 0) / 1000,
  );
  const cues = loaded?.cues ?? null;
  const names = useMemo(() => loaded?.names ?? [], [loaded?.names]);
  const passages = useMemo(() => {
    if (!cues) return [];
    return view === "subtitles"
      ? toSubtitles(cues, names)
      : toPassages(cues, style, names);
  }, [cues, names, style, view]);
  const hits = useMemo(() => findHits(passages, query), [passages, query]);
  const nameOf = useCallback(
    (speaker: number) =>
      names[speaker] || t("reader.speaker", { number: speaker + 1 }),
    [names, t],
  );
  // Subtitles are the same in every style.
  const codes = useMemo(
    () =>
      style === "uni" && view !== "subtitles" && cues
        ? uniCodes(cues.items, names)
        : null,
    [style, view, cues, names],
  );
  const labelOf = useCallback(
    (speaker: number) => codes?.[speaker] || nameOf(speaker),
    [codes, nameOf],
  );
  const words = useRef<WordKeys>(null);
  useReaderKeys(player, passages, words);

  // Suggestions for the open text, looked for now if that was never done.
  const separating = useTranscriptsStore(
    (state) => id !== undefined && state.separating.has(id),
  );
  const timed = entry?.has_cues === true && !job && !separating;
  const revision = entry?.revision;
  useEffect(() => {
    if (id !== undefined && timed) void useReviewStore.getState().load(id);
  }, [id, revision, timed]);
  // Going through ends with the recording, its sound or its text.
  const missing = player.missing;
  useEffect(() => () => useReviewStore.getState().stop(), [id, missing, timed]);
  const found = useReviewStore((state) =>
    state.id === id ? state.found : undefined,
  );
  const rejected = useReviewStore((state) => state.rejected);
  const steps = useMemo(
    () => (timed && cues && found ? openSteps(cues, found, rejected) : []),
    [timed, cues, found, rejected],
  );

  // The microphone would hear the recording that is playing.
  const recording = useRecording((state) => state.since !== null);
  const { playing, toggle } = player;
  useEffect(() => {
    if (recording && playing) toggle();
  }, [recording, playing, toggle]);

  const reading = useMemo<Reading | null>(
    () =>
      entry && {
        entry,
        job,
        cues,
        names,
        style,
        passages,
        hits,
        steps,
        player,
        nameOf,
        labelOf,
        onOpenModules,
      },
    [
      entry,
      job,
      cues,
      names,
      style,
      passages,
      hits,
      steps,
      player,
      nameOf,
      labelOf,
      onOpenModules,
    ],
  );

  if (!reading) return <NothingOpen />;
  const written = hasText(reading.entry);
  return (
    <ReadingContext.Provider value={reading}>
      <div data-reader className="flex h-full min-h-0 flex-col">
        <Head />
        {written && <Tools />}
        <RewriteNotice />
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="min-h-0 flex-1">
              {written ? loaded && <TextView ref={words} /> : <NoText />}
            </div>
            {written && loaded && <ReviewCard />}
          </div>
          {cues && <Timeline />}
        </div>
        <PlayerBar />
      </div>
    </ReadingContext.Provider>
  );
};
