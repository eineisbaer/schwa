// Run with: bun src/reader/documentStore.test.ts
import assert from "node:assert/strict";
import { commands, type Cues, type HistoryEntry } from "@/bindings";

// Loading the texts asks for the settings, which nothing here answers.
commands.getAppSettings = async () => ({ status: "error", error: "test" });
// Failures are part of this, and there is no system to ask for its language:
// none of that is worth printing.
console.warn = console.error = () => {};
const { useNoticeStore } = await import("@/stores/noticeStore");
const { useTranscriptsStore } = await import("@/stores/transcriptsStore");
const { useDocumentStore } = await import("./documentStore");

const cuesOf = (text: string): Cues => ({
  kind: "word",
  items: text.split(" ").map((word, i) => ({
    start_ms: i * 1000,
    end_ms: i * 1000 + 800,
    text: word,
  })),
  notes: [],
  pauses: [],
});
const textOf = (cues: Cues) => cues.items.map((cue) => cue.text).join(" ");

/** A backend that answers a save only when told to. */
const stored = new Map<number, Cues | string>();
let loads = 0;
let sent: {
  id: number;
  revision: number;
  answer: (error?: string | Error) => Promise<void>;
}[] = [];

const entryOf = (id: number) =>
  useTranscriptsStore.getState().entries.find((entry) => entry.id === id)!;

/** What the app does when the backend says an entry changed. */
const announce = async (id: number, change: Partial<HistoryEntry>) => {
  useTranscriptsStore.setState(({ entries }) => ({
    entries: entries.map((entry) =>
      entry.id === id ? { ...entry, ...change } : entry,
    ),
  }));
  if (useDocumentStore.getState().id === id) {
    await useDocumentStore.getState().open(entryOf(id));
  }
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const take = (id: number, revision: number, next: Cues | string) =>
  new Promise<
    { status: "ok"; data: number } | { status: "error"; error: string }
  >((resolve, reject) => {
    sent.push({
      id,
      revision,
      answer: async (error) => {
        if (error instanceof Error) reject(error);
        else if (error) resolve({ status: "error", error });
        else if (revision !== entryOf(id).revision) {
          resolve({ status: "error", error: "changed" });
        } else {
          stored.set(id, next);
          const text = typeof next === "string" ? next : textOf(next);
          await announce(id, {
            revision: revision + 1,
            transcription_text: text,
          });
          resolve({ status: "ok", data: revision + 1 });
        }
        await tick();
      },
    });
  });
commands.saveHistoryCues = (id, revision, cues) => take(id, revision, cues);
commands.saveHistoryText = (id, revision, text) => take(id, revision, text);
commands.getHistoryCues = async (id) => {
  loads += 1;
  return { status: "ok", data: stored.get(id) as Cues };
};
commands.measurePauses = async () => ({
  status: "ok",
  data: [{ start_ms: 800, end_ms: 1000 }],
});

const doc = () => useDocumentStore.getState();
const shown = () => textOf(doc().content!.cues!);
const say = (text: string) => doc().change(() => ({ cues: cuesOf(text) }));
const failures = () => useNoticeStore.getState().local.length;

/** Two recordings with times and one without, freshly opened on the first. */
const start = async () => {
  await doc().open(null);
  sent = [];
  stored.clear();
  stored.set(1, cuesOf("eins"));
  stored.set(2, cuesOf("zwei"));
  useNoticeStore.setState({ local: [] });
  useTranscriptsStore.setState({
    entries: [1, 2, 3].map(
      (id) =>
        ({
          id,
          revision: 0,
          has_cues: id !== 3,
          speaker_names: [],
          transcription_text: id === 3 ? "drei" : "x",
          post_processed_text: null,
        }) as unknown as HistoryEntry,
    ),
  });
  await doc().open(entryOf(1));
  loads = 0;
};

// Edits show at once and are stored one after the other.
await start();
void say("a");
void say("b");
assert.equal(shown(), "b");
await tick();
assert.equal(sent.length, 1, "the second waits for the first");
await sent[0].answer();
assert.equal(sent[1].revision, 1, "and builds on it");
await sent[1].answer();
assert.equal(textOf(stored.get(1) as Cues), "b");
assert.equal(loads, 0, "an edit coming back is not loaded again");
assert.ok(doc().canUndo, "and what can be undone stays");

// Undo and redo are saved like any edit.
void doc().undo();
void doc().undo();
assert.equal(shown(), "eins");
assert.equal(doc().canUndo, false);
void doc().redo();
assert.equal(shown(), "a");
await tick();
for (let i = 2; i < 5; i += 1) await sent[i].answer();
assert.equal(textOf(stored.get(1) as Cues), "a");
void say("c");
assert.equal(doc().canRedo, false, "a new edit ends redoing");
await tick();
await sent[5].answer();

// Nothing changed is not saved.
await start();
void doc().change((now) => ({ cues: now.cues }));
await tick();
assert.equal(sent.length, 0);
assert.equal(doc().canUndo, false);

// An error in the middle: what was never stored goes, with what built on it.
for (const error of ["disk full", new Error("gone")]) {
  await start();
  void say("a");
  void say("b");
  const last = say("c");
  await tick();
  await sent[0].answer();
  await sent[1].answer(error);
  await last;
  assert.equal(sent.length, 2, "what built on the lost edit is not sent");
  assert.equal(shown(), "a");
  assert.equal(failures(), 1);
  assert.equal(doc().canUndo, false);
  void say("d");
  await tick();
  assert.equal(sent[2].revision, 1, "and editing goes on");
  await sent[2].answer();
  assert.equal(textOf(stored.get(1) as Cues), "d");
}

// Another recording is opened while an edit is on its way.
await start();
void say("a");
await doc().open(entryOf(2));
assert.equal(shown(), "zwei");
assert.equal(doc().canUndo, false);
await tick();
assert.equal(sent[0].id, 1);
await sent[0].answer();
assert.equal(textOf(stored.get(1) as Cues), "a");
assert.equal(shown(), "zwei");
await doc().open(entryOf(1));
void say("b");
await doc().open(entryOf(2));
await tick();
await sent[1].answer("disk full");
assert.equal(shown(), "zwei", "a failure elsewhere leaves this one alone");
assert.equal(failures(), 1);

// Someone else gives the words to voices: one more step to undo.
await start();
void say("a b");
await tick();
await sent[0].answer();
const voices = stored.get(1) as Cues;
stored.set(1, {
  ...voices,
  items: voices.items.map((cue, speaker) => ({ ...cue, speaker })),
});
await announce(1, { revision: 2, speaker_names: ["", ""] });
assert.deepEqual(doc().content!.names, ["", ""]);
void doc().undo();
assert.deepEqual(doc().content!.names, []);
assert.equal(doc().content!.cues!.items[0].speaker, undefined);
void doc().undo();
assert.equal(shown(), "eins", "what was edited before can still be undone");

// Written anew, there is nothing to undo.
await start();
void say("a");
await tick();
await sent[0].answer();
stored.set(1, cuesOf("ganz neu"));
await announce(1, { revision: 2 });
assert.equal(shown(), "ganz neu");
assert.equal(doc().canUndo, false);

// With every word removed, undo still brings them back.
await start();
void doc().change((now) => ({ cues: { ...now.cues!, items: [] } }));
await tick();
await sent[0].answer();
void doc().undo();
assert.equal(shown(), "eins");
await tick();
await sent[1].answer();

// An old entry is edited while its pauses are still being measured.
await start();
const measure = commands.measurePauses;
let measured = () => {};
commands.measurePauses = (id) =>
  new Promise((resolve) => (measured = () => resolve(measure(id))));
stored.set(2, { ...cuesOf("zwei"), pauses: undefined });
const opening = doc().open(entryOf(2));
await tick();
void doc().change((now) => ({
  cues: { ...now.cues!, items: cuesOf("a").items },
}));
measured();
await opening;
assert.equal(shown(), "a", "the measurement leaves the edit alone");
assert.equal(doc().content!.cues!.pauses!.length, 1);
void doc().undo();
assert.equal(shown(), "zwei");
assert.equal(doc().content!.cues!.pauses!.length, 1, "undoing keeps them");
commands.measurePauses = measure;

// Without times the text is edited.
await start();
await doc().open(entryOf(3));
assert.equal(doc().content!.cues, null);
void doc().change(() => ({ text: "vier" }));
await tick();
await sent[0].answer();
assert.equal(stored.get(3), "vier");
void doc().undo();
assert.equal(doc().content!.text, "drei");

console.log("documentStore: ok");
