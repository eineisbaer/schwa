interface Escape {
  /** Something inside already answered it. */
  handled: boolean;
  /** A menu, a dialog or a shortcut capture is open and waits for it. */
  busy: boolean;
  /** What the focused text field holds. */
  typed: string;
}

export const escapeDoes = ({ handled, busy, typed }: Escape) => {
  if (handled || busy) return "nothing";
  return typed ? "leave-field" : "close";
};

/** Whether the player, which stays mounted behind the settings, would act. */
export const isPlayerKey = ({
  key,
  meta,
  ctrl,
}: {
  key: string;
  meta: boolean;
  ctrl: boolean;
}) =>
  meta || ctrl
    ? key.toLowerCase() === "z"
    : key === " " || key === "ArrowLeft" || key === "ArrowRight";
