// The app in a plain browser with made-up data: `bun run dev`, then open
// /preview.html. Development only: the page is not part of the build.
//
// ?state=empty        no recordings yet
// ?state=onboarding   first start
// ?state=demo         an English conversation, for pictures
// ?lang=en            another app language
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";

export type Handler = (args: Record<string, unknown>) => unknown;
/** What a file in ./fixtures exports: answers to backend commands by name. */
export type Handlers = Record<string, Handler>;

const modules = import.meta.glob<{ handlers: Handlers }>("./fixtures/*.ts", {
  eager: true,
});
const handlers: Handlers = Object.assign(
  {},
  ...Object.values(modules).map((module) => module.handlers),
);

Object.assign(window, {
  __TAURI_OS_PLUGIN_INTERNALS__: {
    platform: "macos",
    os_type: "macos",
    family: "unix",
    arch: "aarch64",
    version: "27.0.0",
    eol: "\n",
    exe_extension: "",
  },
});
mockWindows("main");
mockIPC(
  (command, args) => {
    const handler = handlers[command];
    if (handler) return handler((args ?? {}) as Record<string, unknown>);
    console.warn(`[preview] no answer for ${command}`, args);
    return null;
  },
  { shouldMockEvents: true },
);

// Recordings are answered with silence of the right length.
const silence = (seconds: number): string => {
  const rate = 8000;
  const size = Math.round(seconds * rate);
  const buffer = new ArrayBuffer(44 + size);
  const view = new DataView(buffer);
  const ascii = (at: number, text: string) =>
    [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, "RIFF");
  view.setUint32(4, 36 + size, true);
  ascii(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  ascii(36, "data");
  view.setUint32(40, size, true);
  new Uint8Array(buffer, 44).fill(128);
  return URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
};
const internals = (
  window as unknown as {
    __TAURI_INTERNALS__: { convertFileSrc: (path: string) => string };
  }
).__TAURI_INTERNALS__;
internals.convertFileSrc = (path) => {
  // As in the app, the window cannot play this kind of file.
  if (path.endsWith(".mka")) {
    return URL.createObjectURL(new Blob(["?"], { type: "audio/x-matroska" }));
  }
  const seconds = Number(/-(\d+)s\./.exec(path)?.[1] ?? 60);
  return silence(seconds);
};

// For the console and for tests: `preview.emit("transcription-job", {...})`.
Object.assign(window, { preview: { emit } });

await import("../main");
