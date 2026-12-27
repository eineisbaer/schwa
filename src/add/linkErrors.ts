const LINK = /^(https?:\/\/|www\.)\S+$/i;
const BARE_LINK = /^[\w-]+(\.[\w-]+)+\/\S*$/;

export const looksLikeLink = (text: string) =>
  LINK.test(text) || BARE_LINK.test(text);

/** Several links separated by white space are each their own; anything else is one. */
export const splitLinks = (text: string): string[] => {
  const whole = text.trim();
  if (!whole) return [];
  const parts = whole.split(/\s+/);
  return parts.every(looksLikeLink) ? parts : [whole];
};

export interface LinkProblem {
  url: string;
  /** A backend error code or text, or "empty". */
  error: string;
}
