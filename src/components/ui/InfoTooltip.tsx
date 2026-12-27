import React from "react";
import { Info } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Tooltip } from "./Tooltip";

interface InfoTooltipProps {
  title?: React.ReactNode;
  text: React.ReactNode;
  placement?: "above" | "below";
}

/** An info icon that explains something in a tooltip. */
export const InfoTooltip: React.FC<InfoTooltipProps> = ({
  title,
  text,
  placement = "above",
}) => {
  const { t } = useTranslation();
  return (
    <Tooltip title={title} text={text} placement={placement} showOnPress>
      <button
        type="button"
        aria-label={t("pages.moreInfo")}
        className="grid cursor-help rounded-full text-quiet hover:text-print"
      >
        <Info className="size-4" aria-hidden="true" />
      </button>
    </Tooltip>
  );
};
