import {
  useLayoutEffect,
  useRef,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { Underline, UserRound } from "lucide-react";
import { Button } from "@/ui/Button";
import { markName, stress } from "./marks";
import { useSaveable } from "./openEditors";

const NOTES = ["noteLaughs", "noteSighs", "noteUnclear", "noteDrawn"] as const;
const MARKS = [
  ["stress", Underline, stress],
  ["name", UserRound, markName],
] as const;
/** As it is printed on the keyboard, in every language. */
const ESC_KEY = "esc";

interface EditFieldProps {
  initial: string;
  /** What is selected to begin with; `null` puts the cursor at the end. */
  selection: [number, number] | null;
  label: string;
  /** Offers to mark a stressed syllable or a name. */
  marks?: boolean;
  onSave: (text: string) => void;
  /** `byKey` if it was left with a key, so that the focus may go back. */
  onClose: (byKey: boolean) => void;
}

/** Text being corrected where it stands, and what can be done with it below. */
export const EditField = ({
  initial,
  selection,
  label,
  marks = false,
  onSave,
  onClose,
}: EditFieldProps) => {
  const { t } = useTranslation();
  const root = useRef<HTMLSpanElement>(null);
  const field = useRef<HTMLSpanElement>(null);
  const closed = useRef(false);
  const opened = useRef({ initial, selection });
  // Tabbing on to a button may take the selection along.
  const left = useRef<[number, number]>([0, 0]);

  useLayoutEffect(() => {
    const box = field.current!;
    const { initial, selection } = opened.current;
    box.textContent = initial;
    box.focus();
    const marked = getSelection()!;
    marked.selectAllChildren(box);
    const text = box.firstChild;
    if (selection && text) {
      marked.setBaseAndExtent(text, selection[0], text, selection[1]);
    } else {
      marked.collapseToEnd();
    }
  }, []);

  const finish = (save: boolean, byKey: boolean) => {
    if (closed.current) return;
    closed.current = true;
    if (save) onSave(field.current!.innerText);
    onClose(byKey);
  };
  useSaveable(() => finish(true, false));

  const handleKeys = (event: KeyboardEvent) => {
    // The keys of the window must not hear any of this.
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      finish(false, true);
    } else if (event.key === "Enter" && event.target === field.current) {
      event.preventDefault();
      finish(true, true);
    }
  };

  const handleBlur = (event: FocusEvent) => {
    if (root.current!.contains(event.relatedTarget)) return;
    // The whole window went to the back: the cursor stays where it is.
    if (document.activeElement === event.target) return;
    finish(true, false);
  };

  /** What is selected in the field, counted in letters. */
  const selected = (): [number, number] | null => {
    const marked = getSelection()!;
    if (!marked.rangeCount || !field.current!.contains(marked.anchorNode)) {
      return null;
    }
    const range = marked.getRangeAt(0);
    const before = document.createRange();
    before.selectNodeContents(field.current!);
    before.setEnd(range.startContainer, range.startOffset);
    const from = before.toString().length;
    return [from, from + range.toString().length];
  };

  const select = (from: number, to: number) => {
    const place = (offset: number): [Node, number] => {
      const texts = document.createTreeWalker(
        field.current!,
        NodeFilter.SHOW_TEXT,
      );
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        const { length } = node.textContent!;
        if (offset <= length) return [node, offset];
        offset -= length;
      }
      return [field.current!, field.current!.childNodes.length];
    };
    getSelection()!.setBaseAndExtent(...place(from), ...place(to));
  };

  const mark = (change: (typeof MARKS)[number][2]) => {
    const [from, to] = selected() ?? left.current;
    field.current!.focus();
    const done = change(field.current!.textContent!, from, to);
    if (!done) return select(from, to);
    select(done.from, done.to);
    document.execCommand("insertText", false, done.text);
    // Stays selected, so that pressing again takes it back.
    select(done.from, done.from + done.text.length);
  };

  /** Writes a note behind the cursor, or behind what is selected. */
  const write = (note: string) => {
    const box = field.current!;
    box.focus();
    const marked = getSelection()!;
    if (!box.contains(marked.anchorNode)) marked.selectAllChildren(box);
    marked.collapseToEnd();
    const upTo = document.createRange();
    upTo.selectNodeContents(box);
    upTo.setEnd(marked.anchorNode!, marked.anchorOffset);
    let before = upTo.toString();
    let after = box.textContent!.slice(before.length);
    // Never into the middle of a word.
    const rest = /[\p{L}\p{N}]$/u.test(before)
      ? after.match(/^[\p{L}\p{N}]+/u)?.[0]
      : undefined;
    if (rest) {
      for (const _ of rest) marked.modify("move", "forward", "character");
      before += rest;
      after = after.slice(rest.length);
    }
    const lead = before && !/\s$/.test(before) ? " " : "";
    const trail = after && !/^[\s.,;:!?…]/.test(after) ? " " : "";
    // Keeps the field's own undo, unlike changing the text by hand.
    document.execCommand("insertText", false, `${lead}(${note})${trail}`);
  };

  return (
    <span ref={root} onKeyDown={handleKeys} onBlur={handleBlur}>
      <span
        ref={field}
        role="textbox"
        aria-label={label}
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        dir="auto"
        onBlur={() => (left.current = selected() ?? left.current)}
        className="rounded-chip bg-accent-wash box-decoration-clone select-text"
      />
      <span
        // A click here must not take the cursor out of the text.
        onMouseDown={(event) => event.preventDefault()}
        className="mt-2 mb-3 flex flex-wrap items-center gap-1.5 text-[13px] leading-4 select-none"
      >
        {/* WebKit passes over buttons without a tab index, and leaving
            the field would save and close it. */}
        <Button
          tabIndex={0}
          look="main"
          aria-keyshortcuts="Enter"
          onClick={() => finish(true, true)}
        >
          {t("edit.done")}
          <span aria-hidden>↩</span>
        </Button>
        <Button
          tabIndex={0}
          aria-keyshortcuts="Escape"
          onClick={() => finish(false, true)}
        >
          {t("edit.cancel")}
          <span aria-hidden className="text-quiet">
            {ESC_KEY}
          </span>
        </Button>
        <span className="ms-3 flex flex-wrap items-center gap-1">
          <span className="text-quiet">{t("edit.insert")}</span>
          {NOTES.map((note) => (
            <Button
              key={note}
              tabIndex={0}
              title={note === "noteDrawn" ? t("edit.noteDrawnHelp") : undefined}
              onClick={() => write(t(`edit.${note}`))}
            >
              ({t(`edit.${note}`)})
            </Button>
          ))}
        </span>
        {marks && (
          <span className="ms-3 flex items-center gap-1">
            {MARKS.map(([key, icon, change]) => (
              <Button
                key={key}
                tabIndex={0}
                look="quiet"
                icon={icon}
                title={t(`edit.${key}Help`)}
                onClick={() => mark(change)}
              >
                {t(`edit.${key}`)}
              </Button>
            ))}
          </span>
        )}
      </span>
    </span>
  );
};
