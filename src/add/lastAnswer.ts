import type { Choice } from "./orders";

const KEY = "transcriber.lastAnswer";

export const lastAnswer = (): Choice | null => {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return typeof stored?.model === "string" ? stored : null;
  } catch {
    return null;
  }
};

export const rememberAnswer = (choice: Choice) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(choice));
  } catch {
    // Without storage the question starts from the recommendation again.
  }
};
