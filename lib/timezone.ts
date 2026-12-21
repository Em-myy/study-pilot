import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import type { ActivityType } from "./scheduler/engine";

const getTimeZoneOffsetMinutes = (date: Date, timeZone: string): number => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);

  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") map[part.type] = Number(part.value);
  }

  // Some runtimes emit "24" for midnight when hour12 is false
  const hour = map.hour === 24 ? 0 : map.hour;
  const asUtc = Date.UTC(
    map.year,
    map.month - 1,
    map.day,
    hour,
    map.minute,
    map.second,
  );
  const truncatedMs = Math.floor(date.getTime() / 1000) * 1000;
  return Math.round((asUtc - truncatedMs) / 60_000);
};

/** Converts YYYY-MM-DD + HH:mm(:ss) in an IANA timezone to a UTC Date. */
export function combineDateAndTime(
  dateStr: string,
  timeStr: string,
  timeZone: string,
): Date {
  const [year, month, day] = dateStr.split("-").map(Number);
  const [hour = 0, minute = 0, second = 0] = timeStr.split(":").map(Number);

  const wallAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second, 0);
  const firstOffset = getTimeZoneOffsetMinutes(new Date(wallAsUtcMs), timeZone);
  const candidate = wallAsUtcMs - firstOffset * 60_000;
  // Refine once for DST transition boundaries
  const secondOffset = getTimeZoneOffsetMinutes(new Date(candidate), timeZone);
  return new Date(wallAsUtcMs - secondOffset * 60_000);
}

export const getTodayInTimeZone = (
  timeZone: string,
  now: Date = new Date(),
): string => {
  return format(new TZDate(now, timeZone), "yyyy-MM-dd");
};

export const formatTimeInZone = (
  input: Date | string,
  timeZone: string,
): string => {
  const date = input instanceof Date ? input : new Date(input);

  return format(new TZDate(date.getTime(), timeZone), "HH:mm");
};

export const shiftDateString = (dateStr: string, days: number): string => {
  const [y, m, d] = dateStr.split("-").map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  return shifted.toISOString().slice(0, 10);
};

/** Returns Monday–Sunday YYYY-MM-DD strings containing anchorDateStr. */
export const getWeekDates = (anchorDateStr: string): string[] => {
  const [y, m, d] = anchorDateStr.split("-").map(Number);
  const utcDay = new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay(); // 0=Sun..6=Sat
  const offsetFromMonday = utcDay === 0 ? -6 : 1 - utcDay;
  const monday = shiftDateString(anchorDateStr, offsetFromMonday);
  return Array.from({ length: 7 }, (_, i) => shiftDateString(monday, i));
};

export const formatDisplayDate = (
  dateStr: string,
  options: Intl.DateTimeFormatOptions = {
    weekday: "short",
    month: "short",
    day: "numeric",
  },
): string => {
  const [y, m, d] = dateStr.split("-").map(Number);
  const utcNoon = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    ...options,
  }).format(utcNoon);
};

export const deadlineToUtcEndOfDay = (
  deadline: string | null,
  timeZone: string,
): Date | null => {
  if (!deadline) return null;
  return combineDateAndTime(deadline, "23:59:59", timeZone);
};

export const inferActivityType = (
  platform: string,
): Exclude<ActivityType, "break"> => {
  const p = platform.toLowerCase();
  if (/(paper|arxiv|ieee|acm|journal|research)/.test(p))
    return "research_paper";
  if (/(doc|mdn|manual|spec|reference)/.test(p)) return "documentation";
  if (/(book|read|pdf|article|blog|oreilly|o'reilly)/.test(p)) return "reading";
  if (/(project|github|build|portfolio)/.test(p)) return "project";
  if (/(lab|leetcode|hackerrank|exercise|practice|drill|sandbox)/.test(p)) {
    return "practical_exercise";
  }
  return "online_course";
};
