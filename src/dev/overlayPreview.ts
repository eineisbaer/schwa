// The dictation window in a plain browser: `bun run dev`, then open
// /overlay-preview.html. Development only: the page is not part of the build.
// The dashed frame is the native window, at the size overlay.rs gives it.
//
// ?state=  recording (default), arming, transcribing, processing, loading,
//          notice, live, live-empty, live-loading, live-working, live-notice
// ?lang=en        another app language
// ?bg=dark        what lies behind: light (default), dark, busy
// ?position=top   the window at the top of the screen
// ?code=PasteFailed  which notice
// ?scale=3        bigger, to look closely
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";

const params = new URLSearchParams(location.search);
const state = params.get("state") ?? "recording";
const code = params.get("code") ?? "NoMicrophone";
const live = state.startsWith("live");

const settings = {
  app_language: params.get("lang") ?? "de",
  overlay_position: params.get("position") ?? "bottom",
  theme: "system",
};

Object.assign(window, {
  __TAURI_OS_PLUGIN_INTERNALS__: { platform: "macos" },
});
mockWindows("recording_overlay");
mockIPC(
  (command) => {
    if (command === "get_app_settings") return settings;
    if (
      command === "cancel_operation" ||
      command === "dismiss_overlay_notice"
    ) {
      void emit("hide-overlay");
    }
    return null;
  },
  { shouldMockEvents: true },
);

const backgrounds: Record<string, string> = {
  light: "#ffffff",
  dark: "#000000",
  busy: "repeating-linear-gradient(115deg, #fff 0 14px, #2b6cb0 14px 30px, #111 30px 38px, #f2c94c 38px 52px)",
};
document.body.style.cssText = `margin:0;height:100vh;display:grid;place-items:center;background:${
  backgrounds[params.get("bg") ?? "light"]
}`;
document.getElementById("root")!.style.cssText = `position:relative;width:${
  live ? 400 : 266
}px;height:${live ? 120 : 50}px;transform:scale(${
  params.get("scale") ?? 1
});outline:1px dashed #e0479e`;

await import("../overlay/main");

const words =
  "Also, ich habe mir das gestern noch einmal angesehen und glaube, wir sollten den Termin auf Donnerstag legen, dann haben alle genug Zeit,";

/** A moment of speech, loud enough to see. */
const speak = async () => {
  for (const loudness of [0.5, 0.8, 0.7]) {
    await emit(
      "mic-level",
      [0.6, 0.9, 1, 0.75, 0.85, 0.55, 0.4].map((v) => v * loudness + 0.1),
    );
  }
};

const show = (name: string) => emit("show-overlay", name);
const text = (committed: string, tentative: string) =>
  emit("stream-text-event", { committed, tentative });
const settle = () => new Promise((done) => setTimeout(done, 200));

const listening = async (name: "recording" | "streaming") => {
  await show(name);
  await settle();
  await emit("recording-ready");
  await settle();
  await speak();
};

const notice = async (session: "notice" | "live_notice") => {
  await emit("overlay-notice", {
    code,
    level: code === "PostProcessFailed" ? "warning" : "error",
    source: "dictation",
    detail: null,
  });
  await show(session);
};

const scenes: Record<string, () => Promise<unknown>> = {
  recording: () => listening("recording"),
  arming: () => show("recording"),
  transcribing: () => show("transcribing"),
  processing: () => show("processing"),
  loading: async () => {
    await emit("model-state-changed", { event_type: "loading_started" });
    await show("transcribing");
  },
  notice: () => notice("notice"),
  live: async () => {
    await listening("streaming");
    await text(words, "weil vorher noch");
  },
  "live-empty": () => listening("streaming"),
  "live-loading": async () => {
    await emit("model-state-changed", { event_type: "loading_started" });
    await listening("streaming");
  },
  "live-working": async () => {
    await listening("streaming");
    await text(words, "");
    await emit("stream-phase-event", {
      phase: "working",
      kind: "transcribing",
    });
  },
  "live-notice": async () => {
    await listening("streaming");
    await text(words, "");
    await notice("live_notice");
  },
};

// The overlay has to be listening before anything is said to it.
await settle();
await scenes[state]?.();

// For the console and for tests: `preview.emit("mic-level", [...])`.
Object.assign(window, { preview: { emit, speak } });
