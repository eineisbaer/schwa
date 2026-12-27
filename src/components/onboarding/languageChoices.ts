/**
 * The languages offered as buttons: those the Mac speaks first, then common
 * ones up to `count`. Fixed on arrival, so no button moves when it's pressed.
 */
export const languageChoices = (
  mac: string[],
  common: string[],
  count: number,
): string[] =>
  [...new Set([...mac, ...common])].slice(0, Math.max(count, mac.length));
