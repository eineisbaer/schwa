import type { Subtitle } from "./subtitles";
import { passageText, unstressed, type Passage } from "./transcript";

/** The text as it is on screen, for the clipboard: without underlines. */
export const asText = (
  passages: (Passage | Subtitle)[],
  nameOf: (speaker: number) => string,
): string =>
  passages
    .map((passage) => {
      // A subtitle keeps the lines it is shown in.
      const text =
        "shown" in passage
          ? passage.shown.join("")
          : unstressed(passageText(passage));
      return passage.speaker !== null && passage.newVoice
        ? `${nameOf(passage.speaker)}: ${text}`
        : text;
    })
    .join("\n\n");
