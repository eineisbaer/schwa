import type { AppSettings, ModelInfo, ShortcutBinding } from "@/bindings";
import type { Handlers } from "../preview";

const params = new URLSearchParams(location.search);
const firstStart = params.get("state") === "onboarding";

const binding = (id: string, keys: string): ShortcutBinding => ({
  id,
  name: id,
  description: "",
  default_binding: keys,
  current_binding: keys,
});

const settings = {
  settings_schema_version: 1,
  bindings: {
    transcribe: binding("transcribe", "option+space"),
    cancel: binding("cancel", "escape"),
  },
  audio_feedback: true,
  audio_feedback_volume: 0.6,
  sound_theme: "marimba",
  start_hidden: false,
  autostart_enabled: true,
  selected_model: "parakeet-ultra",
  onboarding_completed: !firstStart,
  spoken_languages: ["de", "en"],
  overlay_position: "bottom",
  custom_words: ["Albers", "Fleimstal"],
  model_unload_timeout: "min_5",
  word_correction_threshold: 0.18,
  history_limit: 200,
  recording_retention_period: "never",
  paste_method: "ctrl_v",
  clipboard_handling: "dont_modify",
  post_process_enabled: false,
  separate_speakers: false,
  transcript_style: "verbatim",
  post_process_providers: [],
  post_process_prompts: [],
  post_process_models: {},
  post_process_api_keys: {},
  app_language: params.get("lang") ?? "de",
  theme: "system",
  show_tray_icon: true,
  auto_save_enabled: true,
  auto_save_dir: null,
  auto_save_formats: ["txt"],
} as unknown as AppSettings;

const model = (
  id: string,
  name: string,
  more: Partial<ModelInfo>,
): ModelInfo => ({
  id,
  name,
  description: "",
  filename: `${id}.gguf`,
  source: { HuggingFace: { repo_id: `example/${id}`, revision: "main" } },
  size_mb: 640,
  is_downloaded: false,
  is_downloading: false,
  partial_size: 0,
  accuracy_score: 0.9,
  speed_score: 0.8,
  supports_translation: false,
  is_recommended: false,
  supported_languages: ["de", "en", "fr", "es", "it"],
  supports_language_selection: true,
  is_custom: false,
  supports_streaming: false,
  supports_language_detection: true,
  ...more,
});

const models: ModelInfo[] = [
  model("parakeet-ultra", "Parakeet Ultra", {
    is_downloaded: true,
    is_recommended: true,
    size_mb: 731,
  }),
  model("cohere-transcribe-2.0-nano", "Cohere Transcribe 2.0 Nano", {
    size_mb: 504,
    accuracy_score: 0.92,
  }),
  model("cohere-transcribe-2.0", "Cohere Transcribe 2.0", {
    size_mb: 2243,
    accuracy_score: 0.96,
    speed_score: 0.5,
  }),
  model("nemotron-3.5-asr-streaming-0.6b", "Nemotron Streaming 3.5", {
    is_downloaded: true,
    size_mb: 731,
    accuracy_score: 0.8,
    supports_streaming: true,
  }),
  model("whisper-large-v3-turbo", "Whisper Large v3 Turbo", {
    is_downloaded: true,
    size_mb: 1624,
    supports_translation: true,
  }),
  model("whisper-small", "Whisper Small", {
    size_mb: 488,
    accuracy_score: 0.6,
  }),
  model("canary-1b", "Canary 1B", { size_mb: 1102 }),
];

const devices = [
  { index: "0", name: "MacBook Pro Mikrofon", is_default: true },
  { index: "1", name: "Tischmikrofon", is_default: false },
];

export const handlers: Handlers = {
  // Every question is answered with yes.
  "plugin:dialog|ask": () => true,
  get_app_settings: () => settings,
  get_default_settings: () => settings,
  change_auto_save_setting: ({ enabled, dir, formats }) => {
    Object.assign(settings, {
      auto_save_enabled: enabled,
      auto_save_dir: dir,
      auto_save_formats: formats,
    });
    return null;
  },
  get_available_models: () => models,
  get_current_model: () => "parakeet-ultra",
  get_retired_models: () => [],
  get_transcription_model_status: () => "parakeet-ultra",
  get_available_microphones: () => devices,
  get_available_output_devices: () => [
    { index: "0", name: "MacBook Pro Lautsprecher", is_default: true },
  ],
  get_microphone_channels: () => 1,
  get_available_accelerators: () => ({ whisper: [], ort: [], gpu_devices: [] }),
  get_active_notices: () => [],
  get_language_status: () => null,
  check_custom_sounds: () => ({ start: false, stop: false }),
  check_apple_intelligence_available: () => false,
  is_portable: () => false,
  is_laptop: () => true,
  is_recording: () => false,
  is_no_tray_flag_set: () => false,
  is_language_detector_downloaded: () => false,
  get_speaker_model: () => ({
    downloaded: params.get("model") !== "missing",
    size_mb: 103.6,
  }),
  delete_speaker_model: () => null,
  change_separate_speakers_setting: ({ enabled }) => {
    Object.assign(settings, { separate_speakers: enabled });
    return null;
  },
  change_transcript_style_setting: ({ style }) => {
    Object.assign(settings, { transcript_style: style });
    return null;
  },
  get_secure_input_status: () => ({
    enabled: false,
    sustained: false,
    culprit_pid: null,
    culprit_name: null,
    fallback_active: false,
    covered_bindings: [],
    degraded_bindings: [],
    uncovered_bindings: [],
    recorder_blocked: false,
  }),
  get_app_dir_path: () =>
    "/Users/beispiel/Library/Application Support/com.eineisbaer.transcriber2",
  get_log_dir_path: () =>
    "/Users/beispiel/Library/Logs/com.eineisbaer.transcriber2",
  "plugin:app|version": () => "1.0.0",
  "plugin:app|name": () => "Schwa",
  "plugin:os|locale": () => "de-DE",
  get_input_access: () => (firstStart ? "none" : "full"),
  uses_protection_override: () => false,
  "plugin:macos-permissions|check_microphone_permission": () => !firstStart,
};
