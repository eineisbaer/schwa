import { commands } from "@/bindings";
import { transcribeFiles } from "@/components/settings/history/transcribeFiles";
import { SPEAKER_MODEL_ID } from "@/hooks/useHelperModel";
import { saveOpenEdits } from "@/reader/edit/openEditors";
import { setWritingModel } from "@/reader/model/RewriteNotice";
import { useModelStore } from "@/stores/modelStore";
import { useTranscriptsStore } from "@/stores/transcriptsStore";
import { useAddStore } from "./addStore";
import { createOrders, type Deps } from "./orders";

const isLoading = (model: string) => {
  const { downloadingModels, downloadProgress } = useModelStore.getState();
  return model in downloadingModels || model in downloadProgress;
};

/** Resolves once someone else's download of this model has ended. */
const loadingEnded = (model: string) =>
  new Promise<void>((resolve) => {
    const stop = useModelStore.subscribe(() => {
      if (isLoading(model)) return;
      stop();
      resolve();
    });
  });

const running = new Map<string, Promise<unknown>>();

const load: Deps["load"] = async (model) => {
  let loading = running.get(model);
  if (!loading) {
    loading = isLoading(model)
      ? loadingEnded(model)
      : model === SPEAKER_MODEL_ID
        ? commands.downloadSpeakerModel()
        : useModelStore.getState().downloadModel(model);
    running.set(model, loading);
  }
  try {
    await loading;
  } finally {
    if (running.get(model) === loading) running.delete(model);
  }
};

const deliver: Deps["deliver"] = async (work, options, waited) => {
  if ("again" in work) {
    if (options.model) setWritingModel(work.again, options.model);
    await saveOpenEdits(work.again);
    await commands.retryHistoryEntryTranscription(work.again, options);
    return null;
  }
  const { files, links, recording } = work.asked;
  // Someone who waited for a model may be reading something else by now, as
  // may someone who opened it or began to correct while the files were read.
  const before = useTranscriptsStore.getState().selectedId;
  const show = (id: number | undefined) => {
    const { selectedId, select } = useTranscriptsStore.getState();
    if (waited || id === undefined || selectedId !== before) return;
    if (!document.activeElement?.closest("[contenteditable]")) select(id);
  };

  if (recording !== null) {
    const result = await commands.transcribeEntryRecording(options);
    if (result.status !== "ok") return { error: result.error, rest: work };
    show(result.data.id);
  }
  if (files.length > 0) {
    const added = await transcribeFiles(files, options);
    if (recording === null) show(added[0]);
  }
  if (links.length > 0) {
    const result = await commands.importLinks(links, options);
    if (result.status !== "ok") {
      return {
        error: result.error,
        rest: { asked: { files: [], links, recording: null } },
      };
    }
  }
  return null;
};

export const useOrders = createOrders({
  speakerModel: SPEAKER_MODEL_ID,
  isLoaded: async (model) => {
    if (model === SPEAKER_MODEL_ID) {
      return (await commands.getSpeakerModel()).downloaded;
    }
    await useModelStore.getState().loadModels();
    return useModelStore.getState().getModelInfo(model)?.is_downloaded === true;
  },
  load,
  stopLoading: (model) => {
    running.delete(model);
    void useModelStore.getState().cancelDownload(model);
  },
  deliver,
  giveBack: (asked) => useAddStore.getState().ask(asked),
});
