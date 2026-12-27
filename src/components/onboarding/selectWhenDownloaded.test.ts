// Run with: bun src/components/onboarding/selectWhenDownloaded.test.ts
import assert from "node:assert/strict";
import { selectWhenDownloaded } from "./selectWhenDownloaded";

const fakeStore = (currentModel = "", downloaded = false) => {
  const selected: string[] = [];
  const listeners = new Set<() => void>();
  let state = {
    currentModel,
    models: [{ id: "a", is_downloaded: downloaded }],
    selectModel: async (id: string) => {
      selected.push(id);
      return true;
    },
  };
  return {
    selected,
    listeners,
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set: (patch: Partial<typeof state>) => {
      state = { ...state, ...patch };
      for (const listener of [...listeners]) listener();
    },
  };
};
const arrived = [{ id: "a", is_downloaded: true }];

const later = fakeStore();
selectWhenDownloaded(later, "a");
later.set({ models: [{ id: "a", is_downloaded: false }] });
assert.deepEqual(later.selected, [], "nothing before it is on disk");
later.set({ models: arrived });
assert.deepEqual(later.selected, ["a"]);
later.set({ models: arrived });
assert.deepEqual(later.selected, ["a"], "only once");
assert.equal(later.listeners.size, 0);

const already = fakeStore("", true);
selectWhenDownloaded(already, "a");
assert.deepEqual(already.selected, ["a"]);
assert.equal(already.listeners.size, 0);

const chosen = fakeStore("b");
selectWhenDownloaded(chosen, "a");
chosen.set({ models: arrived });
assert.deepEqual(chosen.selected, [], "a model chosen meanwhile stays");

console.log("selectWhenDownloaded: ok");
