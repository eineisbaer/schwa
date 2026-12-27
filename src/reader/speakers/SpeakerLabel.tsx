import { useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, UserPlus } from "lucide-react";
import { MenuItem, Popover } from "@/ui/Popover";
import { useDocumentStore } from "../documentStore";
import { useSaveable } from "../edit/openEditors";
import { useReading } from "../reading";
import { voicesBy, type Passage } from "../transcript";
import { changeAndSay, rename } from "./actions";
import {
  giveTo,
  mergeVoices,
  newVoice,
  voiceColor,
  voiceShares,
  voiceTextColor,
} from "./voices";

const Heading = ({ children }: { children: string }) => (
  <div role="presentation" className="px-2.5 pt-1.5 pb-1 text-quiet">
    {children}
  </div>
);

const Choice = ({ voice, name }: { voice: number; name: string }) => (
  <span className="flex items-center gap-2">
    <span
      aria-hidden
      className="size-2.5 shrink-0 rounded-full"
      style={{ background: voiceColor(voice) }}
    />
    <span className="truncate">{name}</span>
  </span>
);

/** Who speaks a passage; a click changes the name or the speaker. */
export const SpeakerLabel = ({ passage }: { passage: Passage }) => {
  const { t } = useTranslation();
  const { cues, names, passages, style, job, nameOf, labelOf } = useReading();
  const [draft, setDraft] = useState<string | null>(null);
  const done = useRef(true);
  const refocus = useRef(false);
  // A name that is being typed; set further down, once there is one.
  const save = useRef(() => {});
  useSaveable(() => save.current());
  const voice = passage.speaker;
  if (voice === null || !cues) return null;
  const name = labelOf(voice);
  // "Uni" shows a code: typing one says who asks, a name stays unseen.
  const coded = style === "uni" && name !== nameOf(voice);

  const start = () => {
    done.current = false;
    setDraft(name);
  };
  const finish = (save: boolean, byKey: boolean) => {
    if (done.current) return;
    done.current = true;
    refocus.current = byKey;
    // Left as it was, the code would otherwise replace the name.
    if (save && draft !== null && draft.trim() !== name) {
      rename(voice, draft, nameOf);
    }
    setDraft(null);
  };
  save.current = () => finish(true, false);
  const handleKeys = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key !== "Enter" && event.key !== "Escape") return;
    // Or the same Enter would press the name, which gets the focus back.
    event.preventDefault();
    finish(event.key === "Enter", true);
  };
  const handleBlur = (event: FocusEvent) => {
    // Not when only the window went to the back.
    if (document.activeElement !== event.target) finish(true, false);
  };

  /** Gives this passage to a voice, also one that has not spoken yet. */
  const give = (to: number | null) =>
    void useDocumentStore.getState().change((now) => {
      if (!now.cues) return {};
      const fresh = to === null ? newVoice(now.cues, now.names) : null;
      return {
        cues: giveTo(now.cues, passages, passage.index, fresh?.voice ?? to!),
        ...(fresh && { names: fresh.names }),
      };
    });

  const merge = (into: number) =>
    changeAndSay(
      t("speakers.merged", {
        name: coded
          ? labelOf(into)
          : names[into] || names[voice] || nameOf(into),
      }),
      (now) => ({ names: mergeVoices(now.names, voice, into, nameOf) }),
    );

  return (
    <span className="flex min-w-0 items-center gap-1 text-[15px] leading-6 select-none">
      {draft === null ? (
        <button
          type="button"
          ref={(button) => {
            if (!button || !refocus.current) return;
            refocus.current = false;
            button.focus();
          }}
          title={t(coded ? "speakers.renameCode" : "speakers.rename")}
          onClick={start}
          disabled={!!job}
          className="-ms-1 max-w-[32ch] truncate rounded-chip px-1 font-semibold enabled:cursor-pointer enabled:hover:bg-fill"
          style={{ color: voiceTextColor(voice) }}
        >
          {name}
        </button>
      ) : (
        // The hidden copy makes the field as wide as the name.
        <span className="-ms-1 inline-grid max-w-[32ch] font-semibold">
          <span
            aria-hidden
            className="invisible col-start-1 row-start-1 overflow-hidden px-1.5 whitespace-pre"
          >
            {draft}
          </span>
          <input
            autoFocus
            size={1}
            value={draft}
            aria-label={t("speakers.nameOf", { name })}
            onFocus={(event) => event.target.select()}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeys}
            onBlur={handleBlur}
            className="col-start-1 row-start-1 w-full min-w-[10ch] rounded-chip bg-fill px-1 font-semibold select-text"
            style={{ color: voiceTextColor(voice) }}
          />
        </span>
      )}
      <Popover
        label={t("speakers.assign")}
        width={280}
        trigger={(props) => (
          <button
            {...props}
            type="button"
            aria-label={t("speakers.assign")}
            title={t("speakers.assign")}
            disabled={!!job}
            className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-chip text-quiet hover:bg-fill hover:text-print disabled:invisible aria-expanded:bg-fill-strong"
          >
            <ChevronDown aria-hidden size={14} strokeWidth={2} />
          </button>
        )}
      >
        {(close) => {
          const others = voiceShares(cues, names)
            .map((other) => other.voice)
            .filter((other) => other !== voice);
          const pick = (action: () => void) => () => {
            close();
            action();
          };
          return (
            <>
              <Heading>{t("speakers.thisPassage")}</Heading>
              {others.map((other) => (
                <MenuItem key={other} onSelect={pick(() => give(other))}>
                  <Choice voice={other} name={labelOf(other)} />
                </MenuItem>
              ))}
              <MenuItem onSelect={pick(() => give(null))}>
                <span className="flex items-center gap-2">
                  <UserPlus aria-hidden size={14} strokeWidth={1.75} />
                  {t("speakers.someoneNew")}
                </span>
              </MenuItem>
              {others.length > 0 && (
                <div className="mt-1.5 border-t border-line pt-1">
                  <Heading>{t("speakers.sameAs", { name })}</Heading>
                  {others.map((other) => (
                    <MenuItem key={other} onSelect={pick(() => merge(other))}>
                      <Choice voice={other} name={labelOf(other)} />
                    </MenuItem>
                  ))}
                </div>
              )}
            </>
          );
        }}
      </Popover>
    </span>
  );
};
