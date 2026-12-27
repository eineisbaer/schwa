import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Plus } from "lucide-react";
import { Button } from "@/ui/Button";
import { Segmented } from "@/ui/Segmented";
import {
  getLanguage,
  LANGUAGES,
  languageList,
  languageName,
  searchLanguages,
} from "@/lib/constants/languages";
import { isWeakLanguage } from "@/lib/models/catalog";
import {
  CHINESE_SCRIPTS,
  isChinese,
  type ChineseScriptChoice,
} from "@/lib/utils/languageSuggestions";
import { languageChoices } from "../languageChoices";

const BUTTONS = 12;

interface LanguagesProps {
  languages: string[];
  script: ChineseScriptChoice;
  onLanguages: (next: string[]) => void;
  onScript: (next: ChineseScriptChoice) => void;
}

/** Which languages, with the Mac's already chosen. */
export const Languages = ({
  languages,
  script,
  onLanguages,
  onScript,
}: LanguagesProps) => {
  const { t, i18n } = useTranslation();
  const ui = i18n.language;
  const [base] = useState(() =>
    languageChoices(
      languages,
      LANGUAGES.map((l) => l.code),
      BUTTONS,
    ),
  );
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");

  const shown = [...new Set([...base, ...languages])];
  const found = searchLanguages(query, ui).filter(
    (l) => !languages.includes(l.code),
  );
  const chinese = languages.filter(isChinese);
  const weak = languages.filter(isWeakLanguage);

  const toggle = (code: string) =>
    onLanguages(
      languages.includes(code)
        ? languages.filter((c) => c !== code)
        : [...languages, code],
    );
  const closeSearch = () => {
    setSearching(false);
    setQuery("");
  };
  const add = (code: string) => {
    toggle(code);
    closeSearch();
  };

  return (
    <>
      {searching ? (
        <div
          onKeyDown={(e) => {
            if (e.key === "Escape") closeSearch();
          }}
        >
          <input
            type="search"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && found[0]) add(found[0].code);
            }}
            aria-label={t("start.languages.search")}
            placeholder={t("start.languages.search")}
            className="h-8 w-full rounded-control border border-line bg-fill px-2.5 text-print select-text placeholder:text-quiet"
          />
          <div className="mt-1.5 flex h-[180px] flex-col overflow-y-auto p-[3px]">
            {found.map((l) => (
              <button
                key={l.code}
                type="button"
                onClick={() => add(l.code)}
                className="flex shrink-0 cursor-pointer justify-between gap-3 rounded-chip px-2 py-1 text-start hover:bg-fill"
              >
                <bdi lang={l.code}>{l.native}</bdi>
                <span className="text-quiet">{languageName(l.code, ui)}</span>
              </button>
            ))}
            {!found.length && (
              <p className="m-0 px-2 text-quiet">
                {t("start.languages.noMatch")}
              </p>
            )}
          </div>
          <Button look="quiet" className="-ms-3 mt-2" onClick={closeSearch}>
            {t("start.back")}
          </Button>
        </div>
      ) : (
        <>
          <div
            role="group"
            aria-label={t("start.languages.group")}
            className="grid grid-cols-3 gap-2"
          >
            {shown.map((code) => {
              const on = languages.includes(code);
              return (
                <Button
                  key={code}
                  aria-pressed={on}
                  title={languageName(code, ui)}
                  onClick={() => toggle(code)}
                >
                  <span className="flex w-full min-w-0 items-center justify-between gap-1">
                    <bdi lang={code} className="truncate">
                      {getLanguage(code).native}
                    </bdi>
                    <Check
                      aria-hidden
                      size={14}
                      className={`shrink-0 ${on ? "" : "invisible"}`}
                    />
                  </span>
                </Button>
              );
            })}
          </div>
          <Button
            look="quiet"
            icon={Plus}
            className="-ms-3 mt-2 self-start"
            onClick={() => setSearching(true)}
          >
            {t("start.languages.more")}
          </Button>
          {chinese.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span>{t("start.languages.script")}</span>
              <Segmented
                label={t("start.languages.script")}
                value={script}
                onChange={onScript}
                options={CHINESE_SCRIPTS.map((s) => ({
                  value: s.id,
                  label: t(`start.languages.${s.id}`),
                }))}
              />
            </div>
          )}
        </>
      )}
      <p role="status" className="m-0 mt-2 text-quiet">
        {!languages.length
          ? t("start.languages.pickOne")
          : weak.length
            ? t("start.languages.weak", { languages: languageList(weak, ui) })
            : ""}
      </p>
    </>
  );
};
