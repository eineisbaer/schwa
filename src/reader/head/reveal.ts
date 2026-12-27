import { commands } from "@/bindings";
import i18n from "@/i18n";
import { notify } from "@/stores/noticeStore";

/** Shows the file the recording was last saved to in Finder. */
export const reveal = async (id: number): Promise<void> => {
  const result = await commands.revealSavedTranscript(id);
  if (result.status !== "ok") {
    notify({ title: i18n.t("head.revealFailed") });
  }
};
