import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pencil } from "lucide-react";
import { IconButton } from "@/ui/Button";
import { useDocumentStore } from "../documentStore";
import { useReading } from "../reading";
import { EditField } from "./EditField";
import { useLocked } from "./lock";
import { paragraphsOf, rewrite } from "./paragraphs";

interface Editing {
  id: number | null;
  index: number;
  text: string;
  selection: [number, number] | null;
}

/** What a double click selected inside a paragraph. */
const selectedIn = (paragraph: Element): [number, number] | null => {
  const marked = getSelection();
  if (!marked?.rangeCount) return null;
  const range = marked.getRangeAt(0);
  if (range.startContainer !== paragraph.firstChild) return null;
  if (range.endContainer !== paragraph.firstChild) return null;
  const trailing = range.toString().length - range.toString().trimEnd().length;
  return [range.startOffset, range.endOffset - trailing];
};

/** A text without times: read as a page, corrected paragraph by paragraph. */
export const PlainText = () => {
  const { t } = useTranslation();
  const id = useDocumentStore((state) => state.id);
  const text = useDocumentStore((state) => state.content?.text ?? "");
  const paragraphs = useMemo(() => paragraphsOf(text), [text]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const locked = useLocked(useReading().entry.id);
  // The pencil that gets the focus back after the field was left with a key.
  const back = useRef<number | null>(null);

  const edit = (index: number, selection: [number, number] | null) => {
    if (!locked) setEditing({ id, index, text, selection });
  };

  return (
    <div className="max-w-[72ch] text-[17px] leading-7 select-text">
      <p className="mb-4 text-[13px] leading-[18px] text-quiet">
        {t("edit.noTimes")} {!locked && t("edit.howTo")}
      </p>
      {paragraphs.map((paragraph, index) =>
        editing?.id === id && editing.index === index ? (
          <div key={index} className="mb-4 pe-10">
            <EditField
              initial={paragraphs[index].text}
              selection={editing.selection}
              label={t("edit.paragraph")}
              onSave={(wording) =>
                void useDocumentStore
                  .getState()
                  .change((now) =>
                    now.text === editing.text
                      ? { text: rewrite(now.text, index, wording) }
                      : {},
                  )
              }
              onClose={(byKey) => {
                back.current = byKey ? index : null;
                setEditing(null);
              }}
            />
          </div>
        ) : (
          <div key={index} className="group relative mb-4 pe-10">
            <p
              dir="auto"
              onDoubleClick={(event) =>
                edit(index, selectedIn(event.currentTarget))
              }
            >
              {paragraph.text}
            </p>
            <IconButton
              ref={(button) => {
                if (!button || back.current !== index) return;
                back.current = null;
                button.focus();
              }}
              icon={Pencil}
              label={t("edit.paragraph")}
              onClick={() => edit(index, null)}
              className={`absolute end-0 top-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 ${locked ? "invisible" : ""}`}
            />
          </div>
        ),
      )}
    </div>
  );
};
