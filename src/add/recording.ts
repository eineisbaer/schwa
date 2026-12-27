import { listen } from "@tauri-apps/api/event";
import { ask } from "@tauri-apps/plugin-dialog";
import { exit } from "@tauri-apps/plugin-process";
import { create } from "zustand";
import { commands, type Notice } from "@/bindings";
import i18n from "@/i18n";
import { useNoticeStore } from "@/stores/noticeStore";
import { useAddStore } from "./addStore";

/** Asks before a recording is thrown away, and then does it. */
export const discardRecording = async (): Promise<boolean> => {
  const sure = await ask(i18n.t("add.discardQuestion"), {
    kind: "warning",
    okLabel: i18n.t("add.discard"),
    cancelLabel: i18n.t("add.keep"),
  });
  if (!sure) return false;
  const result = await commands.discardEntryRecording();
  if (result.status !== "ok") {
    console.error("Failed to discard the recording:", result.error);
  }
  return true;
};

interface Recording {
  /** When it began, while it runs. */
  since: number | null;
  working: boolean;
  /** The key of a text that says what went wrong. */
  problem: "add.micBusy" | "add.micFailed" | "add.stopFailed" | null;
  start: () => Promise<void>;
  finish: () => Promise<void>;
  discard: () => Promise<void>;
}

export const useRecording = create<Recording>()((set, get) => ({
  since: null,
  working: false,
  problem: null,

  start: async () => {
    if (get().since !== null || get().working) return;
    set({ working: true, problem: null });
    const result = await commands.startEntryRecording();
    if (result.status === "ok") set({ since: Date.now() });
    else {
      console.error("Failed to start recording:", result.error);
      set({
        problem: result.error === "busy" ? "add.micBusy" : "add.micFailed",
      });
    }
    set({ working: false });
  },

  finish: async () => {
    if (get().since === null || get().working) return;
    set({ working: true, problem: null });
    const result = await commands.stopEntryRecording();
    if (result.status === "ok") {
      set({ since: null });
      useAddStore.getState().ask({ recording: result.data });
    } else {
      console.error("Failed to stop recording:", result.error);
      set({ problem: "add.stopFailed" });
    }
    set({ working: false });
  },

  discard: async () => {
    if (await discardRecording()) set({ since: null, problem: null });
  },
}));

let asking = false;

// Quit, while a recording exists only in memory.
void listen("quit-asked", async () => {
  if (asking) return;
  asking = true;
  const sure = await ask(i18n.t("add.quitQuestion"), {
    kind: "warning",
    okLabel: i18n.t("add.quit"),
    cancelLabel: i18n.t("add.cancel"),
  });
  asking = false;
  if (sure) await exit(0);
});

// The microphone went away: end the take and keep what it has.
useNoticeStore.subscribe(({ notices }, before) => {
  const lost = (all: Notice[]) =>
    all.some(({ code }) => code === "MicrophoneLost");
  if (lost(notices) && !lost(before.notices)) {
    void useRecording.getState().finish();
  }
});
