import { emit } from "@tauri-apps/api/event";
import type { InputAccess, ModelInfo } from "@/bindings";
import { CURATED_ASR } from "@/lib/models/catalog";
import { handlers as app } from "./app";
import type { Handlers } from "../preview";

// First start in the preview: models the catalog knows, permissions that can be
// granted, and a download that runs.
const firstStart =
  new URLSearchParams(location.search).get("state") === "onboarding";

const models: ModelInfo[] = CURATED_ASR.map((m, i) => ({
  ...(app.get_available_models({}) as ModelInfo[])[2],
  id: m.id,
  name: m.name,
  source: { HuggingFace: { repo_id: m.repository, revision: "main" } },
  size_mb: 400 + (i % 5) * 230,
  // `?ready`: as after the download.
  is_downloaded: new URLSearchParams(location.search).has("ready"),
}));

let microphone = false;
/** What macOS has been asked; `access` can be set from outside. */
const system = {
  access: "none" as InputAccess,
  asked: 0,
  opened: 0,
  beside: false,
};
if (firstStart) Object.assign(window, { system });

export const handlers: Handlers = firstStart
  ? {
      get_available_models: () => models,
      get_current_model: () => "",
      get_input_access: () => system.access,
      // `?override`: as on macOS 27.3, which no longer asks.
      uses_protection_override: () =>
        new URLSearchParams(location.search).has("override"),
      open_input_access_settings: () => {
        system.opened++;
        return null;
      },
      show_beside_settings: ({ beside }) => {
        system.beside = beside as boolean;
        return null;
      },
      "plugin:macos-permissions|check_microphone_permission": () => microphone,
      "plugin:macos-permissions|request_accessibility_permission": () => {
        system.asked++;
        system.access = "full";
        return null;
      },
      "plugin:macos-permissions|request_microphone_permission": () => {
        microphone = true;
        return null;
      },
      initialize_enigo: () => null,
      initialize_shortcuts: () => null,
      download_model: ({ modelId }) => {
        const total = 731_000_000;
        setTimeout(
          () =>
            emit("model-download-progress", {
              model_id: modelId,
              downloaded: total * 0.45,
              total,
              percentage: 45,
            }),
          50,
        );
        return new Promise(() => {});
      },
    }
  : {};
