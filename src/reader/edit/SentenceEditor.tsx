import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDocumentStore } from "../documentStore";
import { useReading } from "../reading";
import type { Sentence } from "../transcript";
import { EditField } from "./EditField";
import { editorText, editSentence, wordRange } from "./editSentence";

interface SentenceEditorProps {
  sentence: Sentence;
  /** The cue to mark, so that typing replaces it; `null` marks nothing. */
  cue: number | null;
  /** Edited, cancelled or left. */
  onClose: () => void;
}

/** A sentence while its words are being corrected, in place of the sentence. */
export const SentenceEditor = ({
  sentence,
  cue,
  onClose,
}: SentenceEditorProps) => {
  const { t } = useTranslation();
  const { cues } = useReading();
  // As it was opened: the passages may be made anew while it is edited.
  const [opened] = useState(() => ({
    sentence,
    items: cues?.items,
    text: editorText(sentence),
    selection: cue === null ? null : wordRange(sentence, cue),
  }));

  const save = (wording: string) =>
    void useDocumentStore.getState().change(({ cues, names }) =>
      // Not if the words were replaced under the field meanwhile.
      cues && cues.items === opened.items
        ? { cues: editSentence(cues, opened.sentence, wording, names) }
        : {},
    );

  return (
    <EditField
      initial={opened.text}
      selection={opened.selection}
      label={t("edit.sentence")}
      marks
      onSave={save}
      onClose={onClose}
    />
  );
};
