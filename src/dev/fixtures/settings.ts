import type { Handlers } from "../preview";

export const handlers: Handlers = {
  get_available_accelerators: () => ({
    transcribe: ["auto", "cpu"],
    gpu_devices: [],
  }),
  "plugin:path|resolve_directory": () => "/Users/beispiel/Desktop",
  "plugin:path|join": ({ paths }) => (paths as string[]).join("/"),
};
