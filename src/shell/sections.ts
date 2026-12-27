/** The tabs of the settings, in order. `settings` is the general one. */
export const SETTINGS_TABS = [
  "dictation",
  "models",
  "modules",
  "settings",
] as const;

export type SettingsTab = (typeof SETTINGS_TABS)[number];

/** What the window shows beside the list: the text, or a tab of the settings. */
export type Section = "transcripts" | SettingsTab;
