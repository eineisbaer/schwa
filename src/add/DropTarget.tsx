import { useEffect, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { FileDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAddStore } from "./addStore";

/** While files are over the window, all of it takes them. */
export const DropTarget = ({ onDropped }: { onDropped: () => void }) => {
  const { t } = useTranslation();
  const [count, setCount] = useState(0);

  useEffect(() => {
    const unlisten = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "enter") {
        setCount(payload.paths.length);
      } else if (payload.type === "leave") {
        setCount(0);
      } else if (payload.type === "drop") {
        setCount(0);
        if (payload.paths.length === 0) return;
        onDropped();
        useAddStore.getState().ask({ files: payload.paths });
      }
    });
    return () => {
      unlisten.then((stop) => stop());
    };
  }, [onDropped]);

  if (count === 0) return null;

  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-0 z-[70] flex bg-ground p-3 motion-safe:animate-fade"
    >
      <div className="flex flex-1 flex-col items-center justify-center rounded-panel border-2 border-dashed border-accent bg-accent-wash p-8 text-center">
        <FileDown
          aria-hidden
          size={48}
          strokeWidth={1.25}
          className="text-accent"
        />
        <p className="mt-4 text-[21px] leading-7 font-semibold">
          {t("add.drop", { count })}
        </p>
        <p className="mt-1 text-[15px] text-print">{t("add.dropAfter")}</p>
      </div>
    </div>
  );
};
