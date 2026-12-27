// The edits of speakers that say what they did and offer to take it back.
import i18n from "@/i18n";
import { notify, useNoticeStore } from "@/stores/noticeStore";
import { useDocumentStore, type Content } from "../documentStore";
import { nameVoice } from "./voices";

/** With a key, the note can be taken away again. */
const NOTICE = "speakers";

/** An edit with a notice that offers to take it back. */
export const changeAndSay = (
  title: string,
  edit: (now: Content) => Partial<Content>,
) => {
  const { content, change } = useDocumentStore.getState();
  void change(edit);
  const made = useDocumentStore.getState().content;
  if (made === content) return;
  notify({
    key: NOTICE,
    level: "info",
    title,
    action: {
      label: i18n.t("speakers.undo"),
      onClick: () => {
        const now = useDocumentStore.getState();
        // Only if nothing else happened since.
        if (now.content === made) void now.undo();
        useNoticeStore.getState().clearLocal(NOTICE);
      },
    },
  });
};

/** Names a voice; another voice's name makes the two one, and says so. */
export const rename = (
  voice: number,
  typed: string,
  nameOf: (voice: number) => string,
) => {
  const { content, change } = useDocumentStore.getState();
  if (!content || typed.trim() === nameOf(voice)) return;
  const { names, into } = nameVoice(content.names, voice, typed, nameOf);
  if (into === null) void change(() => ({ names }));
  else {
    changeAndSay(i18n.t("speakers.merged", { name: typed.trim() }), () => ({
      names,
    }));
  }
};
