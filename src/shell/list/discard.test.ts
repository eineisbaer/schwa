// Run with: bun src/shell/list/discard.test.ts
import assert from "node:assert/strict";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { HistoryEntry } from "@/bindings";

// A clock that only moves when told to.
let now = 0;
let timers: { id: number; at: number; run: () => void }[] = [];
let lastTimer = 0;
Object.assign(globalThis, {
  window: globalThis,
  setTimeout: (run: () => void, ms = 0) => {
    timers.push({ id: ++lastTimer, at: now + ms, run });
    return lastTimer;
  },
  clearTimeout: (id: number) => {
    timers = timers.filter((timer) => timer.id !== id);
  },
});
const settle = () => new Promise((done) => setImmediate(done));
const pass = async (seconds: number) => {
  const until = now + seconds * 1000;
  for (;;) {
    const next = timers
      .filter((timer) => timer.at <= until)
      .sort((a, b) => a.at - b.at)[0];
    if (!next) break;
    timers = timers.filter((timer) => timer !== next);
    now = next.at;
    next.run();
    await settle();
  }
  now = until;
  await settle();
};

const entry = (id: number) =>
  ({
    id,
    title: `T${id}`,
    transcription_text: "a",
    post_processed_text: null,
    name: null,
  }) as HistoryEntry;
let stored: HistoryEntry[] = [];
const deleted: number[] = [];
const cancelled: number[] = [];
let refuse = false;
mockIPC((command, args) => {
  const { id } = (args ?? {}) as { id: number };
  if (command === "get_history_entries") {
    return { entries: stored, has_more: false };
  }
  if (command === "delete_history_entry") {
    if (refuse) throw "disk";
    deleted.push(id);
    stored = stored.filter((item) => item.id !== id);
  }
  if (command === "cancel_history_entry_transcription") cancelled.push(id);
  if (command === "get_recordings_size") return 0;
  return null;
});

const { useTranscriptsStore } = await import("@/stores/transcriptsStore");
const { useNoticeStore } = await import("@/stores/noticeStore");
const { useTranscriptionJobsStore } = await import(
  "@/stores/transcriptionJobsStore"
);

const transcripts = () => useTranscriptsStore.getState();
const notices = () => useNoticeStore.getState();
const ids = () => transcripts().entries.map((item) => item.id);
const reset = () => {
  stored = [5, 4, 3, 2, 1].map(entry);
  deleted.length = 0;
  useTranscriptsStore.setState({
    entries: stored,
    selectedId: 4,
    hasMore: false,
    discarded: new Map(),
  });
};

// Gone at once, deleted only when the notice is.
reset();
transcripts().discard(4);
assert.deepEqual(ids(), [5, 3, 2, 1]);
assert.equal(transcripts().selectedId, 3, "the next one is opened");
assert.equal(notices().local[0].level, "info");
assert.deepEqual(notices().toasts, ["discard:4"]);
await pass(7.9);
assert.deepEqual(deleted, []);
await pass(0.2);
assert.deepEqual(deleted, [4]);
assert.deepEqual(notices().local, []);
assert.equal(transcripts().discarded.size, 0);

// Undo brings it back to its place and opens it.
reset();
transcripts().discard(4);
notices().local[0].action!.onClick();
assert.deepEqual(ids(), [5, 4, 3, 2, 1]);
assert.equal(transcripts().selectedId, 4);
assert.deepEqual(notices().local, []);
await pass(20);
assert.deepEqual(deleted, []);

// One that was not open stays closed.
reset();
transcripts().discard(1);
transcripts().restore(1);
assert.deepEqual(ids(), [5, 4, 3, 2, 1]);
assert.equal(transcripts().selectedId, 4);

// Several in a row, each with its own time and its own way back.
reset();
transcripts().discard(5);
await pass(3);
transcripts().discard(3);
assert.equal(notices().local.length, 2);
await pass(5.1);
assert.deepEqual(deleted, [5]);
transcripts().restore(3);
assert.deepEqual(ids(), [4, 3, 2, 1]);
await pass(20);
assert.deepEqual(deleted, [5]);

// Closing the notice ends it.
reset();
transcripts().discard(2);
notices().clearLocal("discard:2");
await settle();
assert.deepEqual(deleted, [2]);

// Putting all notices away leaves the way back open.
reset();
transcripts().discard(2);
notices().openPanel();
notices().hide();
assert.deepEqual(notices().toasts, ["discard:2"]);
assert.deepEqual(deleted, []);
await pass(9);
assert.deepEqual(deleted, [2]);

// The time stands still while someone is on the card.
reset();
transcripts().discard(2);
await pass(5);
notices().hold(true);
await pass(60);
transcripts().discard(1);
await pass(60);
assert.deepEqual(deleted, []);
notices().hold(false);
await pass(8.1);
assert.deepEqual(deleted.sort(), [1, 2]);

// What is being written goes on, for Undo. The delete itself ends it.
reset();
useTranscriptionJobsStore.setState({
  jobs: { 5: { state: "running", percent: 10 } },
});
transcripts().discard(5);
assert.deepEqual(cancelled, []);
transcripts().restore(5);
assert.deepEqual(deleted, []);
transcripts().discard(5);
await pass(9);
assert.deepEqual(deleted, [5]);
useTranscriptionJobsStore.setState({ jobs: {} });

// Loading the list again does not bring it back early.
reset();
useTranscriptsStore.setState({ entries: stored.slice(0, 2), hasMore: true });
transcripts().discard(4);
await transcripts().loadMore();
assert.deepEqual(ids(), [5, 3, 2, 1]);
transcripts().restore(4);
assert.deepEqual(ids(), [5, 4, 3, 2, 1]);

// If deleting fails it comes back, and says so.
reset();
refuse = true;
transcripts().discard(3);
await pass(9);
assert.deepEqual(ids(), [5, 4, 3, 2, 1]);
assert.equal(notices().local[0].level, "error");
notices().clearLocal(notices().local[0].id);
refuse = false;

// A search can point at a recording that is not loaded yet.
reset();
useTranscriptsStore.setState({ entries: stored.slice(0, 2), hasMore: true });
await transcripts().ensureLoaded([5]);
assert.deepEqual(ids(), [5, 4]);
await transcripts().ensureLoaded([1]);
assert.deepEqual(ids(), [5, 4, 3, 2, 1]);
assert.equal(transcripts().hasMore, false);
