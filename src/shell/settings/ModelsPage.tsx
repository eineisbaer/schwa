import { ModelsSettings } from "@/components/settings/models/ModelsSettings";

/** Unlike the other tabs, the table fills the height and scrolls itself. */
export const ModelsPage = ({
  onChangeLanguages,
}: {
  onChangeLanguages: () => void;
}) => (
  <div className="mx-auto flex h-full max-w-[720px] flex-col px-4 pt-3 pb-4">
    <ModelsSettings onChangeLanguages={onChangeLanguages} />
  </div>
);
