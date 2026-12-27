import { useEffect, useRef, useState } from "react";
import { commands } from "@/bindings";
import { useTranscriptsStore } from "@/stores/transcriptsStore";
import { createSearcher, type Answer } from "./search";

/** `null` while the field asks for nothing: then the list is shown. */
export const useSearch = (text: string): Answer | null => {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const search = useRef<(text: string) => void>();
  search.current ??= createSearcher(async (query) => {
    const result = await commands.searchTranscripts(query);
    if (result.status !== "ok") throw new Error(result.error);
    // A result needs its entry for the title, also one far down the list.
    await useTranscriptsStore
      .getState()
      .ensureLoaded(result.data.map((hit) => hit.id));
    return result.data;
  }, setAnswer);
  useEffect(() => search.current!(text), [text]);
  return answer;
};
