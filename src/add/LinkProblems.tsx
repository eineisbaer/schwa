import { useTranslation } from "react-i18next";
import type { LinkProblem } from "./linkErrors";

const TEXTS: Record<string, string> = {
  "not-link": "add.notLink",
  "invalid-link": "add.linkInvalid",
  empty: "add.linkEmpty",
  "yt-dlp-missing": "add.linkHelper",
  "link-refused": "add.linkRefused",
};

export const LinkProblems = ({ problems }: { problems: LinkProblem[] }) => {
  const { t } = useTranslation();

  return (
    <div className="mt-1.5 space-y-1">
      {problems.map(({ url, error }) => (
        <div key={url}>
          {problems.length > 1 && (
            <p className="truncate text-quiet" title={url} dir="ltr">
              {url}
            </p>
          )}
          <p className="break-words text-error">
            {t(TEXTS[error] ?? "add.linkFailed")}
          </p>
        </div>
      ))}
    </div>
  );
};
