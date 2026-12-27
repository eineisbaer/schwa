import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useDocumentStore } from "../documentStore";
import { useReading } from "../reading";
import { changeAndSay, rename } from "./actions";
import {
  mergeVoices,
  voiceColor,
  voiceShares,
  voiceTextColor,
  withoutVoices,
} from "./voices";

interface VoiceRowProps {
  voice: number;
  share: number;
  others: number[];
}

/** One voice: its colour, its name, how much it talks. */
const VoiceRow = ({ voice, share, others }: VoiceRowProps) => {
  const { t, i18n } = useTranslation();
  const { entry, names, nameOf } = useReading();
  const name = nameOf(voice);
  const [draft, setDraft] = useState<string | null>(null);
  const typed = useRef<string | null>(null);
  const type = (value: string | null) => {
    typed.current = value;
    setDraft(value);
  };

  const commit = () => {
    const value = typed.current;
    if (value === null) return;
    type(null);
    if (useDocumentStore.getState().id === entry.id) {
      rename(voice, value, nameOf);
    }
  };
  // A click outside closes the list before the field notices it was left.
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => () => latest.current(), []);

  const handleKeys = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") commit();
    // The first Esc takes the typing back, the next one closes the list.
    else if (event.key === "Escape" && draft !== null) {
      event.stopPropagation();
      event.preventDefault();
      type(null);
    }
  };

  const merge = (into: number) => {
    commit();
    changeAndSay(
      t("speakers.merged", {
        name: names[into] || names[voice] || nameOf(into),
      }),
      (now) => ({ names: mergeVoices(now.names, voice, into, nameOf) }),
    );
  };

  const percent = new Intl.NumberFormat(i18n.language, {
    style: "percent",
  }).format(share);

  return (
    <div className="grid grid-cols-[10px_1fr_auto] items-center gap-x-2.5 gap-y-1.5 px-1.5 py-2">
      <span
        aria-hidden
        className="size-2.5 rounded-full"
        style={{ background: voiceColor(voice) }}
      />
      <input
        value={draft ?? name}
        aria-label={t("speakers.nameOf", { name })}
        title={t("speakers.rename")}
        onFocus={(event) => event.target.select()}
        onChange={(event) => type(event.target.value)}
        onKeyDown={handleKeys}
        onBlur={commit}
        className="-ms-1.5 h-7 min-w-0 rounded-chip bg-transparent px-1.5 text-[14px] font-semibold text-ellipsis hover:bg-fill focus:bg-fill"
        style={{ color: voiceTextColor(voice) }}
      />
      <span
        className="text-quiet tabular-nums"
        title={t("speakers.share", { percent })}
      >
        {percent}
        <span className="sr-only"> {t("speakers.share", { percent: "" })}</span>
      </span>
      <span
        aria-hidden
        className="col-start-2 col-end-4 h-1 overflow-hidden rounded-full bg-fill-strong"
      >
        <span
          className="block h-full rounded-full"
          style={{ width: `${share * 100}%`, background: voiceColor(voice) }}
        />
      </span>
      {others.length > 0 && (
        <select
          value=""
          aria-label={t("speakers.mergeWith", { name })}
          onChange={(event) => merge(Number(event.target.value))}
          className="col-start-2 col-end-4 mt-0.5 h-7 cursor-pointer justify-self-start rounded-chip border border-line bg-ground px-1.5 text-quiet hover:text-print"
        >
          <option value="" disabled>
            {t("speakers.merge")}
          </option>
          {others.map((other) => (
            <option key={other} value={other}>
              {nameOf(other)}
            </option>
          ))}
        </select>
      )}
    </div>
  );
};

/** All voices of the recording, with what can be changed about them. */
export const SpeakerList = ({ close }: { close: () => void }) => {
  const { t } = useTranslation();
  const { cues, names } = useReading();
  const shares = voiceShares(cues!, names);

  const remove = () => {
    close();
    changeAndSay(t("speakers.removed"), (now) =>
      now.cues ? { cues: withoutVoices(now.cues), names: [] } : {},
    );
  };

  return (
    <>
      {shares.map(({ voice, share }) => (
        <VoiceRow
          key={voice}
          voice={voice}
          share={share}
          others={shares
            .map((other) => other.voice)
            .filter((other) => other !== voice)}
        />
      ))}
      <p className="px-1.5 py-2 text-quiet">{t("speakers.hint")}</p>
      <div className="border-t border-line pt-1">
        <button
          type="button"
          onClick={remove}
          className="w-full cursor-pointer rounded-chip px-1.5 py-1.5 text-start font-medium hover:bg-fill"
        >
          {t("speakers.remove")}
        </button>
      </div>
    </>
  );
};
