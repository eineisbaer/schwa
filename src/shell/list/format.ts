import type { TFunction } from "i18next";

export const remainingText = (seconds: number, t: TFunction): string => {
  if (seconds < 60) return t("list.leftUnderMinute");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t("list.leftMinutes", { minutes });
  return t("list.leftHours", {
    hours: Math.floor(minutes / 60),
    minutes: minutes % 60,
  });
};

/** Today, yesterday, the weekday within a week, then the date. */
export const dayName = (
  timestamp: number,
  locale: string,
  words: { today: string; yesterday: string },
  now = new Date(),
): string => {
  const date = new Date(timestamp * 1000);
  const midnight = (day: Date) => new Date(day).setHours(0, 0, 0, 0);
  // Rounded: the days around a clock change are not 24 hours long.
  const ago = Math.round((midnight(now) - midnight(date)) / 86_400_000);
  if (ago === 0) return words.today;
  if (ago === 1) return words.yesterday;
  return new Intl.DateTimeFormat(
    locale,
    ago > 1 && ago < 7
      ? { weekday: "long" }
      : {
          day: "numeric",
          month: "long",
          year:
            date.getFullYear() === now.getFullYear() ? undefined : "numeric",
        },
  ).format(date);
};

export const byDay = <T extends { timestamp: number }>(
  entries: T[],
  name: (timestamp: number) => string,
): [string, T[]][] => {
  const days = new Map<string, T[]>();
  for (const entry of entries) {
    const day = name(entry.timestamp);
    const same = days.get(day);
    if (same) same.push(entry);
    else days.set(day, [entry]);
  }
  return [...days];
};

export const clockTime = (timestamp: number, locale: string): string =>
  new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(timestamp * 1000);
