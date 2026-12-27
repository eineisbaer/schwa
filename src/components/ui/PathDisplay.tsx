import React from "react";
import { useTranslation } from "react-i18next";
import { Button } from "./Button";

interface PathDisplayProps {
  path: string;
  /** Leave out where the folder can only be chosen, not opened. */
  onOpen?: () => void;
  disabled?: boolean;
}

export const PathDisplay: React.FC<PathDisplayProps> = ({
  path,
  onOpen,
  disabled = false,
}) => {
  const { t } = useTranslation();

  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1 cursor-text select-text break-all rounded-control bg-fill px-2.5 py-2 text-[12px] leading-4 text-quiet">
        {/* A path reads left to right in any language. */}
        <bdi dir="ltr">{path}</bdi>
      </div>
      {onOpen && (
        <Button onClick={onOpen} variant="secondary" disabled={disabled}>
          {t("common.open")}
        </Button>
      )}
    </div>
  );
};
