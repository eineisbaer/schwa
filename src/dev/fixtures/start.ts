import { emit } from "@tauri-apps/api/event";
import type { ModelInfo } from "@/bindings";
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

const granted = { accessibility: false, microphone: false };
const grant = (what: keyof typeof granted) => () => {
  granted[what] = true;
  return null;
};

export const handlers: Handlers = firstStart
  ? {
      get_available_models: () => models,
      get_current_model: () => "",
      "plugin:macos-permissions|check_accessibility_permission": () =>
        granted.accessibility,
      "plugin:macos-permissions|check_microphone_permission": () =>
        granted.microphone,
      "plugin:macos-permissions|request_accessibility_permission":
        grant("accessibility"),
      "plugin:macos-permissions|request_microphone_permission":
        grant("microphone"),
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
