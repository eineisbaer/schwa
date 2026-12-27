// Run with: bun src/add/recording.test.ts
import assert from "node:assert/strict";
import { mockIPC } from "@tauri-apps/api/mocks";

Object.assign(globalThis, { window: globalThis });
const settle = () => new Promise((done) => setTimeout(done, 0));

let answer = false;
let questions = 0;
let exits = 0;
mockIPC(
  (command) => {
    if (command === "stop_entry_recording") return 4000;
    if (command === "plugin:dialog|ask") {
      questions += 1;
      return answer;
    }
    if (command === "plugin:process|exit") exits += 1;
    return null;
  },
  { shouldMockEvents: true },
);
const { emit } = await import("@tauri-apps/api/event");

const { useRecording } = await import("./recording");
const { useAddStore } = await import("./addStore");
const { useNoticeStore } = await import("@/stores/noticeStore");

// The microphone is gone: what was recorded is kept and offered at once.
await useRecording.getState().start();
useNoticeStore.setState({
  notices: [
    {
      code: "MicrophoneLost",
      level: "error",
      source: "recording",
      detail: null,
    },
  ],
});
await settle();
assert.equal(useRecording.getState().since, null);
assert.equal(useAddStore.getState().asked?.recording, 4000);

// Quitting with a recording waiting: asked once, however often Quit comes.
// Both arrive before the dialog is answered.
await Promise.all([emit("quit-asked"), emit("quit-asked")]);
await settle();
assert.equal(questions, 1);
assert.equal(exits, 0);

answer = true;
await emit("quit-asked");
await settle();
assert.equal(questions, 2);
assert.equal(exits, 1);

console.log("recording: ok");
