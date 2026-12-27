import {
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { useDocumentStore } from "../documentStore";
import { useReading } from "../reading";
import { unmarked, type Sentence, type Word } from "../transcript";
import { editWord, splitWord } from "./editWord";
import { useSaveable } from "./openEditors";

interface WordFieldProps {
  sentence: Sentence;
  word: Word;
  /** The word as it stands in the text, punctuation included. */
  shown: string;
  /** Saved, cancelled or left; `removed` if the word is gone now. */
  onClose: (removed: boolean) => void;
}

/** One word as a text field, where the word stood. */
export const WordField = ({
  sentence,
  word,
  shown,
  onClose,
}: WordFieldProps) => {
  const { t } = useTranslation();
  const { cues } = useReading();
  // As it was opened: the passages may be made anew while it is edited.
  const [opened] = useState(() => {
    const [, core] = splitWord(word.marked);
    const [lead, , trail] = splitWord(shown);
    return { sentence, cue: word.cue, items: cues?.items, core, lead, trail };
  });
  const field = useRef<HTMLSpanElement>(null);
  const closed = useRef(false);

  useLayoutEffect(() => {
    const box = field.current!;
    box.textContent = opened.core;
    box.focus({ preventScroll: true });
    getSelection()!.selectAllChildren(box);
  }, [opened]);

  const finish = (save: boolean) => {
    if (closed.current) return;
    closed.current = true;
    const typed = field.current!.textContent!.replace(/\s+/g, " ").trim();
    if (save && typed !== opened.core) {
      void useDocumentStore.getState().change(({ cues, names }) =>
        // Not if the words were replaced under the field meanwhile.
        cues && cues.items === opened.items
          ? {
              cues: editWord(cues, opened.sentence, opened.cue, typed, names),
            }
          : {},
      );
    }
    onClose(save && unmarked(typed) === "");
  };
  useSaveable(() => finish(true));

  const handleKeys = (event: KeyboardEvent) => {
    // The keys of the window must not hear any of this.
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" || event.key === "Enter") {
      event.preventDefault();
      finish(event.key === "Enter");
      return;
    }
    const left = event.key === "ArrowLeft";
    if (!left && event.key !== "ArrowRight") return;
    if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) {
      return;
    }
    // With all of it selected, the first arrow goes to that end of the word.
    const marked = getSelection()!;
    const text = field.current!.textContent!;
    if (!text || marked.toString() !== text) return;
    event.preventDefault();
    const rtl = getComputedStyle(field.current!).direction === "rtl";
    if (left !== rtl) marked.collapseToStart();
    else marked.collapseToEnd();
  };

  const handleBlur = (event: FocusEvent) => {
    // The whole window went to the back: the cursor stays where it is.
    if (document.activeElement !== event.target) finish(true);
  };

  return (
    <span data-editor>
      {opened.lead}
      <span
        ref={field}
        role="textbox"
        aria-label={t("edit.word")}
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        spellCheck={false}
        dir="auto"
        onKeyDown={handleKeys}
        onBlur={handleBlur}
        className="tx-field"
      />
      {opened.trail}
    </span>
  );
};
