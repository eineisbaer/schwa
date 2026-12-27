import { Fragment, memo, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { Pencil } from "lucide-react";
import { formatDuration } from "@/shell/duration";
import { IconButton } from "@/ui/Button";
import { SentenceEditor } from "../edit/SentenceEditor";
import { WordField } from "../edit/WordField";
import { SpeakerLabel } from "../speakers/SpeakerLabel";
import type { Subtitle } from "../subtitles";
import { STRESS, type Passage, type Word } from "../transcript";

/** What is being corrected: a sentence, or one word of it. */
export type Editing =
  | {
      /** The first cue of the sentence. */
      first: number;
      /** The word to replace by typing. */
      cue: number | null;
    }
  | { word: number };

export const editsIn = (editing: Editing, { sentences }: Passage) =>
  sentences.some(({ words }) =>
    "word" in editing
      ? words.some(({ cue }) => cue === editing.word)
      : words[0].cue === editing.first,
  );

interface PassageProps {
  passage: Passage | Subtitle;
  editing: Editing | null;
  onClose: () => void;
  /** The field of a single word was left; `removed` if the word is gone. */
  onWordClose: (removed: boolean) => void;
}

/** A stressed syllable is underlined, its underscores are not shown. */
const underlined = (text: string) =>
  text.includes("_")
    ? text
        .split(STRESS)
        .map((part, i) => (i % 2 ? <u key={i}>{part}</u> : part))
    : text;

/**
 * A word and what is heard behind it. Marks are set on the element itself. No
 * component and nothing more around it than needed: there are thousands.
 */
const spoken = (
  word: Word,
  shown: string,
  pauseTitle: (seconds: number) => string,
  unclearTitle: string,
  field?: JSX.Element,
) => {
  const own = field ?? (
    <span data-c={word.cue} className={word.mark ? "tx-soft" : undefined}>
      {underlined(shown)}
    </span>
  );
  if (word.after.length === 0) return own;
  // A pause never starts a line on its own, unless it is so long that it has
  // to be broken: "Uni" writes a dash for every second.
  const short =
    word.after.reduce((sum, { text }) => sum + text.length, 0) <= 12;
  return (
    <span className={short ? "whitespace-nowrap" : undefined}>
      {own}
      {word.after.map((aside, i) => (
        <Fragment key={i}>
          {" "}
          <span
            className="tx-aside"
            title={
              aside.kind === "pause"
                ? pauseTitle(aside.length)
                : // Dots in place of a note need saying what they are.
                  aside.length > 0
                  ? unclearTitle
                  : undefined
            }
          >
            {aside.text}
          </span>
        </Fragment>
      ))}
    </span>
  );
};

/** One passage with its time and bar, or one subtitle. */
export const PassageBlock = memo(
  ({ passage, editing, onClose, onWordClose }: PassageProps) => {
    const { t } = useTranslation();
    const subtitle = "shown" in passage ? passage : null;
    const time = formatDuration(passage.start);
    const voice =
      passage.speaker === null
        ? "var(--color-voice-none)"
        : `var(--color-voice-${passage.speaker % 6})`;
    const pauseTitle = (seconds: number) =>
      t("text.pause", { count: Math.round(seconds) || 1 });
    let position = 0;
    const sentences = passage.sentences.map((sentence, i) => {
      if (
        editing &&
        "first" in editing &&
        sentence.words[0].cue === editing.first
      ) {
        return (
          <span key={i} data-editor>
            <SentenceEditor
              sentence={sentence}
              cue={editing.cue}
              onClose={onClose}
            />
          </span>
        );
      }
      return (
        <span key={i} data-s={sentence.words[0].cue}>
          {sentence.words.map((word, at) => {
            const written = subtitle?.shown[position++] ?? word.text;
            // The gap stays outside, so that a mark covers the word alone.
            const gap = /^\s*/.exec(written)![0];
            const own = written.slice(gap.length);
            const field =
              editing && "word" in editing && editing.word === word.cue ? (
                <WordField
                  sentence={sentence}
                  word={word}
                  shown={own}
                  onClose={onWordClose}
                />
              ) : undefined;
            return (
              <Fragment key={at}>
                {gap}
                {spoken(word, own, pauseTitle, t("text.unclear"), field)}
                {!subtitle && " "}
              </Fragment>
            );
          })}
        </span>
      );
    });

    return (
      <article
        className="tx-passage"
        data-turn={passage.newVoice || undefined}
        style={{ "--voice": voice } as CSSProperties}
      >
        <div className="tx-gutter">
          <button
            type="button"
            className="tx-time"
            data-play={passage.start}
            aria-label={t("text.playFrom", { time })}
            title={t("text.playFrom", { time })}
          >
            {time}
          </button>
          {subtitle && (
            <span className="tx-until">
              {t("text.until", { time: formatDuration(passage.end) })}
            </span>
          )}
        </div>
        <span className="tx-bar" aria-hidden />
        <div className="min-w-0">
          {passage.newVoice && (
            <div className="tx-name">
              <SpeakerLabel passage={passage} />
            </div>
          )}
          {/* Not a <p>: the editor has buttons of its own under the sentence. */}
          <div dir="auto" className={subtitle ? "tx-card" : "tx-words"}>
            {sentences}
          </div>
        </div>
        <div className="tx-tools">
          <IconButton icon={Pencil} label={t("text.edit")} data-pencil />
        </div>
      </article>
    );
  },
);
PassageBlock.displayName = "PassageBlock";
