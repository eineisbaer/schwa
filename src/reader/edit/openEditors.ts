// The text fields that are open, so that they can be saved before the words
// under them are written anew.
import { useEffect, useRef } from "react";
import { useDocumentStore } from "../documentStore";

const fields = new Set<() => void>();

/** Lets `saveOpenEdits` save a field for as long as it is on screen. */
export const useSaveable = (save: () => void) => {
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => {
    const field = () => latest.current();
    fields.add(field);
    return () => void fields.delete(field);
  }, []);
};

/** Saves what is being typed about entry `id`, and waits until it is stored. */
export const saveOpenEdits = async (id: number) => {
  if (useDocumentStore.getState().id !== id) return;
  fields.forEach((save) => save());
  await useDocumentStore.getState().saved();
};
