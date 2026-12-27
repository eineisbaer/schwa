import { create } from "zustand";
import {
  CHINESE_SCRIPTS,
  suggestedLanguages,
  suggestedScript,
  type ChineseScriptChoice,
} from "@/lib/utils/languageSuggestions";

export type OnboardingStep =
  | "welcome"
  | "permissions"
  | "model"
  | "demo"
  | "try"
  | "done";

export const STEP_ORDER: OnboardingStep[] = ["welcome", "permissions", "try"];

/**
 * "model", "demo" and "done" are no longer steps: progress saved there goes on
 * at the last one.
 */
export const normalizeStep = (step: OnboardingStep): OnboardingStep =>
  step === "model" || step === "demo" || step === "done" ? "try" : step;

/** What the flow remembers between screens, and across a relaunch. */
interface Persisted {
  step: OnboardingStep;
  /** Spoken languages (codes), in the order they were picked. */
  languages: string[];
  script: ChineseScriptChoice;
  /** The model being downloaded, or already on disk (catalog id). */
  downloadId: string | null;
  /** A dictation has arrived in the field. */
  dictated: boolean;
  /** Start at login: set on the last step, saved on finishing. */
  atLogin: boolean;
}

interface OnboardingState extends Persisted {
  /** Debug preview: no permission prompts, downloads or setting writes. */
  preview: boolean;
  /** The download of `downloadId` stopped (failed, or cut off by a quit). */
  downloadFailed: boolean;

  set: (patch: Partial<Persisted & { downloadFailed: boolean }>) => void;
  /** Start over (a new person, or a preview). */
  reset: (preview: boolean) => void;
}

const STORAGE_KEY = "handy.onboarding";

const fresh = (): Persisted => ({
  step: "welcome",
  languages: suggestedLanguages(),
  script: suggestedScript(),
  downloadId: null,
  dictated: false,
  atLogin: true,
});

const isStringList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

/** Saved progress, field by field: anything malformed starts fresh. */
const load = (): Persisted => {
  const base = fresh();
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "null",
    );
    if (!saved || typeof saved !== "object") return base;
    const fields = saved as Record<string, unknown>;
    const pick = <K extends keyof Persisted>(
      key: K,
      ok: (v: unknown) => boolean,
    ): Persisted[K] =>
      ok(fields[key]) ? (fields[key] as Persisted[K]) : base[key];
    const isId = (v: unknown) => v === null || typeof v === "string";
    const isBool = (v: unknown) => typeof v === "boolean";
    return {
      step: normalizeStep(
        pick("step", (v) =>
          [...STEP_ORDER, "model", "demo", "done"].includes(v as string),
        ),
      ),
      languages: pick("languages", isStringList),
      script: pick("script", (v) => CHINESE_SCRIPTS.some((c) => c.id === v)),
      downloadId: pick("downloadId", isId),
      atLogin: pick("atLogin", isBool),
      dictated: pick("dictated", isBool),
    };
  } catch {
    return base;
  }
};

const save = (state: OnboardingState) => {
  if (state.preview) return;
  const persisted: Persisted = {
    step: state.step,
    languages: state.languages,
    script: state.script,
    downloadId: state.downloadId,
    dictated: state.dictated,
    atLogin: state.atLogin,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
  } catch {
    // localStorage unavailable: a relaunch starts over, nothing worse
  }
};

/** Forget the flow (it's done, or starting over), saved and in memory. */
export const clearOnboardingProgress = () => {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  useOnboardingStore.getState().reset(false);
};

export const useOnboardingStore = create<OnboardingState>()((set, get) => ({
  ...load(),
  preview: false,
  downloadFailed: false,

  set: (patch) => {
    set(patch);
    save(get());
  },
  reset: (preview) => {
    set({ ...(preview ? fresh() : load()), preview, downloadFailed: false });
  },
}));
