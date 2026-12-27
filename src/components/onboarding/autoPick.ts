import {
  modelMatchesLanguage,
  type CatalogModel,
} from "@handy-computer/models";
import type { PickRole } from "@/lib/models/catalog";

/**
 * The model the first start uses, without asking. The current one stays while
 * it speaks every language. Otherwise the recommendation, unless another model
 * that does is on disk already and the recommendation isn't.
 */
export const autoPick = (
  current: CatalogModel | undefined,
  picks: { model: CatalogModel; role: PickRole }[],
  languages: string[],
  onDisk: CatalogModel[] = [],
): CatalogModel | undefined => {
  const fits = (model: CatalogModel) =>
    languages.every((l) => modelMatchesLanguage(model, l));
  if (current && fits(current)) return current;
  const best = (picks.find((p) => p.role === "pick") ?? picks[0])?.model;
  const local = onDisk.filter(fits);
  return (
    [best, ...picks.map((p) => p.model)].find(
      (m) => m && local.some((l) => l.id === m.id),
    ) ??
    local[0] ??
    best
  );
};
