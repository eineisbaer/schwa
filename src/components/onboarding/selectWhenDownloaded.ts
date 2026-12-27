interface Models {
  currentModel: string;
  models: { id: string; is_downloaded: boolean }[];
  selectModel: (id: string) => Promise<boolean>;
}

/**
 * Use a model once it's on disk, unless another was chosen by then. Outlives
 * the first start, which may be finished while the model is still loading.
 */
export const selectWhenDownloaded = (
  store: {
    getState: () => Models;
    subscribe: (listener: () => void) => () => void;
  },
  id: string,
) => {
  let stop: (() => void) | undefined;
  let done = false;
  const check = () => {
    const { currentModel, models, selectModel } = store.getState();
    if (done || !models.some((m) => m.id === id && m.is_downloaded)) return;
    done = true;
    stop?.();
    if (!currentModel) selectModel(id);
  };
  stop = store.subscribe(check);
  check();
  if (done) stop();
};
