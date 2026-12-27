import assert from "node:assert/strict";
import { createOrders, holdsRecording, type Deps, type Work } from "./orders";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const asked = (recording: number | null = null): Work => ({
  asked: { files: ["a.mp3"], links: [], recording },
});

const world = (loaded: string[] = []) => {
  const have = new Set(loaded);
  const waiting = new Map<string, () => void>();
  const log: string[] = [];
  let failWith: { error: string; rest: Work } | null = null;
  const deps: Deps = {
    speakerModel: "voices",
    isLoaded: async (model) => have.has(model),
    load: (model) =>
      new Promise((resolve) => {
        log.push(`load ${model}`);
        waiting.set(model, resolve);
      }),
    stopLoading: (model) => {
      log.push(`stop ${model}`);
      waiting.get(model)?.();
    },
    deliver: async (work, options, waited) => {
      const what = "again" in work ? `again ${work.again}` : "new";
      log.push(`write ${what} with ${options.model}${waited ? " late" : ""}`);
      return failWith;
    },
    giveBack: (back) => log.push(`back ${back.recording}`),
  };
  return {
    log,
    store: createOrders(deps),
    finish: async (model: string, ok = true) => {
      if (ok) have.add(model);
      waiting.get(model)!();
      await tick();
    },
    fail: (next: typeof failWith) => (failWith = next),
  };
};

const plain = { model: "m", speakers: false };
const both = { model: "m", speakers: true };

{
  const { store, log } = world(["m"]);
  store.getState().start(asked(), plain);
  await tick();
  assert.deepEqual(log, ["write new with m"]);
  assert.equal(store.getState().orders.length, 0);
}

{
  const { store, log, finish } = world();
  store.getState().start({ again: 7 }, both);
  await tick();
  assert.deepEqual(store.getState().orders[0].needs, ["m", "voices"]);
  await finish("m");
  assert.deepEqual(store.getState().orders[0].needs, ["voices"]);
  await finish("voices");
  assert.deepEqual(log, ["load m", "load voices", "write again 7 with m late"]);
  assert.equal(store.getState().orders.length, 0);
}

{
  const { store, log } = world();
  store.getState().start(asked(), plain);
  await tick();
  store.getState().cancel(store.getState().orders[0].id);
  await tick();
  assert.deepEqual(log, ["load m", "stop m"], "nothing is written");
  assert.equal(store.getState().orders.length, 0);
}

{
  const { store, log } = world();
  store.getState().start(asked(), plain);
  store.getState().start(asked(), plain);
  await tick();
  store.getState().cancel(store.getState().orders[0].id);
  await tick();
  assert(!log.includes("stop m"), "the other one still waits for it");
  assert.equal(store.getState().orders.length, 1);
}

{
  const { store, log } = world();
  store.getState().start(asked(42_000), plain);
  await tick();
  assert(holdsRecording(store.getState().orders));
  store.getState().cancel(store.getState().orders[0].id);
  assert.equal(
    log[log.length - 1],
    "back 42000",
    "a recording is never just dropped",
  );
  assert(!holdsRecording(store.getState().orders));
}

{
  const { store, log, finish } = world();
  store.getState().start(asked(), plain);
  await tick();
  await finish("m", false);
  const [order] = store.getState().orders;
  assert.equal(order.error, "load");
  store.getState().retry(order.id);
  await tick();
  assert.equal(store.getState().orders[0].error, null);
  await finish("m");
  assert.equal(log[log.length - 1], "write new with m late");
  assert.equal(store.getState().orders.length, 0);
}

{
  const { store, log, fail } = world(["m"]);
  const rest = asked(1000);
  fail({ error: "busy", rest });
  store.getState().start(asked(1000), plain);
  await tick();
  const [order] = store.getState().orders;
  assert.equal(order.error, "busy");
  assert.equal(order.work, rest, "only what is left is tried again");
  fail(null);
  store.getState().retry(order.id);
  await tick();
  assert.equal(store.getState().orders.length, 0);
  assert.equal(log.length, 2);
}

console.log("orders: ok");
