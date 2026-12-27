import { useReading } from "../reading";
import { useReviewStore } from "./reviewStore";

/**
 * How many names nobody has looked at yet, for an export, and the way to do
 * it. `start` is `null` if that cannot be done now.
 */
export const useOpenNames = () => {
  const { steps, player } = useReading();
  const start = useReviewStore((state) => state.start);
  return {
    count: steps.filter(({ kind }) => kind === "name").length,
    // Names come first, so the first question is one.
    start: player.missing ? null : () => start(steps, 0),
  };
};
