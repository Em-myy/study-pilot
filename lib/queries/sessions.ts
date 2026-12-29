import { and, asc, desc, eq, inArray, like, ne, or } from "drizzle-orm";
import { db } from "@/db";
import {
  courses,
  dailyPlans,
  scheduledActivities,
  scheduledNotifications,
  studySessions,
} from "@/db/schema";
import type { ActivityType, SessionStatus } from "../format";
import { getAppSettings } from "./settings";
import { computeElapsedSeconds } from "../domain/timer";
import { formatTimeInZone, getTodayInTimeZone } from "../timezone";

const SESSION_ALERT_KEY_RE =
  /^session:([^:]+):(repeat|target):(?:(\d+):)?(\d+)$/;

export interface StudySessionDTO {
  id: string;
  scheduledActivityId: string | null;
  activityTitle: string | null;
  activityScheduledStart?: string | null;
  activityScheduledEnd?: string | null;
  courseId: string | null;
  courseName: string | null;
  activityType: Exclude<ActivityType, "break">;
  startedAt: string;
  lastResumedAt: string | null;
  endedAt: string | null;
  durationSeconds: number;
  accumulatedSeconds: number;
  elapsedSeconds: number;
  targetEndsAt?: string | null;
  targetIntervalMinutes?: number | null;
  targetRepeat?: boolean;
  status: SessionStatus;
}

export interface TrackerActivityOption {
  id: string;
  title: string;
  courseId: string | null;
  courseName: string | null;
  activityType: Exclude<ActivityType, "break">;
  startTime: string;
  endTime: string;
  scheduledStartIso?: string;
  scheduledEndIso?: string;
  status: "pending" | "in_progress" | "completed" | "skipped" | "postponed";
}

export interface TrackerCourseOption {
  id: string;
  name: string;
}

export interface TrackerInitialData {
  timezone: string;
  todayDate: string;
  serverNow: string;
  activeSession: StudySessionDTO | null;
  recentSessions: StudySessionDTO[];
  todayActivities: TrackerActivityOption[];
  courses: TrackerCourseOption[];
}

export const isPgUniqueViolation = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null) return false;
  const direct = (error as { code?: unknown }).code;
  if (direct === "23505") return true;
  const cause = (error as { cause?: unknown }).cause;
  return (
    typeof cause === "object" &&
    cause !== null &&
    (cause as { code?: unknown }).code === "23505"
  );
};

export const serializeSessions = async (
  rows: Array<typeof studySessions.$inferSelect>,
  now: Date = new Date(),
): Promise<StudySessionDTO[]> => {
  if (rows.length === 0) return [];

  const activityIds = Array.from(
    new Set(
      rows
        .map((r) => r.scheduledActivityId)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const courseIds = Array.from(
    new Set(
      rows.map((r) => r.courseId).filter((id): id is string => Boolean(id)),
    ),
  );
  const runningIds = rows
    .filter((r) => r.status === "running")
    .map((r) => r.id);
  const targetConditions = runningIds.map((id) =>
    like(scheduledNotifications.dedupeKey, `session:${id}:%`),
  );

  const [activityRows, courseRows, pendingTargetRows] = await Promise.all([
    activityIds.length > 0
      ? db
          .select({
            id: scheduledActivities.id,
            title: scheduledActivities.title,
            scheduledStart: scheduledActivities.scheduledStart,
            scheduledEnd: scheduledActivities.scheduledEnd,
          })
          .from(scheduledActivities)
          .where(inArray(scheduledActivities.id, activityIds))
      : Promise.resolve([]),
    courseIds.length > 0
      ? db
          .select({ id: courses.id, name: courses.name })
          .from(courses)
          .where(inArray(courses.id, courseIds))
      : Promise.resolve([]),
    targetConditions.length > 0
      ? db
          .select({
            dedupeKey: scheduledNotifications.dedupeKey,
            scheduledFor: scheduledNotifications.scheduledFor,
          })
          .from(scheduledNotifications)
          .where(
            and(
              eq(scheduledNotifications.status, "pending"),
              targetConditions.length === 1
                ? targetConditions[0]
                : or(...targetConditions),
            ),
          )
      : Promise.resolve([]),
  ]);

  const activityMap = new Map(activityRows.map((a) => [a.id, a]));
  const courseMap = new Map(courseRows.map((c) => [c.id, c.name]));
  const targetAlertMap = new Map<
    string,
    { scheduledFor: Date; intervalMinutes: number | null; repeat: boolean }
  >();

  for (const notif of pendingTargetRows) {
    const match = SESSION_ALERT_KEY_RE.exec(notif.dedupeKey);
    if (!match) continue;
    const sessionId = match[1];
    const repeat = match[2] === "repeat";
    const rawInterval = match[3] ? Number(match[3]) : null;
    const intervalMinutes =
      rawInterval !== null && Number.isFinite(rawInterval) && rawInterval > 0
        ? rawInterval
        : null;
    const current = targetAlertMap.get(sessionId);
    if (!current || notif.scheduledFor < current.scheduledFor) {
      targetAlertMap.set(sessionId, {
        scheduledFor: notif.scheduledFor,
        intervalMinutes,
        repeat,
      });
    }
  }

  return rows.map((row) => {
    const linked = row.scheduledActivityId
      ? (activityMap.get(row.scheduledActivityId) ?? null)
      : null;
    const targetAlert = targetAlertMap.get(row.id) ?? null;

    return {
      id: row.id,
      scheduledActivityId: row.scheduledActivityId,
      activityTitle: linked?.title ?? null,
      activityScheduledStart: linked?.scheduledStart.toISOString() ?? null,
      activityScheduledEnd: linked?.scheduledEnd.toISOString() ?? null,
      courseId: row.courseId,
      courseName: row.courseId ? (courseMap.get(row.courseId) ?? null) : null,
      activityType: row.activityType as Exclude<ActivityType, "break">,
      startedAt: row.startedAt.toISOString(),
      lastResumedAt: row.lastResumedAt?.toISOString() ?? null,
      endedAt: row.endedAt?.toISOString() ?? null,
      durationSeconds: row.durationSeconds,
      accumulatedSeconds: row.accumulatedSeconds,
      elapsedSeconds: computeElapsedSeconds(row, now),
      targetEndsAt: targetAlert?.scheduledFor.toISOString() ?? null,
      targetIntervalMinutes: targetAlert?.intervalMinutes ?? null,
      targetRepeat: targetAlert?.repeat ?? false,
      status: row.status,
    };
  });
};

export const getActiveSessionRow = async (): Promise<
  typeof studySessions.$inferSelect | null
> => {
  const [row] = await db
    .select()
    .from(studySessions)
    .where(inArray(studySessions.status, ["running", "paused"]))
    .limit(1);

  return row ?? null;
};

export const getTrackerInitialData = async (): Promise<TrackerInitialData> => {
  const now = new Date();
  const settings = await getAppSettings();
  const todayDate = getTodayInTimeZone(settings.timezone, now);

  const [activeRow, recentRows, courseRows, todayPlanRows] = await Promise.all([
    getActiveSessionRow(),
    db
      .select()
      .from(studySessions)
      .where(inArray(studySessions.status, ["completed", "cancelled"]))
      .orderBy(desc(studySessions.startedAt))
      .limit(25),
    db
      .select({ id: courses.id, name: courses.name })
      .from(courses)
      .where(ne(courses.status, "archived"))
      .orderBy(asc(courses.name)),
    db
      .select()
      .from(dailyPlans)
      .where(eq(dailyPlans.planDate, todayDate))
      .limit(1),
  ]);

  const todayPlan = todayPlanRows[0];
  const todayActivityRows = todayPlan
    ? await db
        .select()
        .from(scheduledActivities)
        .where(eq(scheduledActivities.dailyPlanId, todayPlan.id))
        .orderBy(asc(scheduledActivities.scheduledStart))
    : [];

  const courseNameMap = new Map(courseRows.map((c) => [c.id, c.name]));
  const [activeSerialized, recentSerialized] = await Promise.all([
    activeRow ? serializeSessions([activeRow], now) : Promise.resolve([]),
    serializeSessions(recentRows, now),
  ]);

  const planTz = todayPlan?.timezone ?? settings.timezone;
  const todayActivities: TrackerActivityOption[] = todayActivityRows
    .filter((a) => a.activityType !== "break" && a.status !== "skipped")
    .map((a) => ({
      id: a.id,
      title: a.title,
      courseId: a.courseId,
      courseName: a.courseId ? (courseNameMap.get(a.courseId) ?? null) : null,
      activityType: a.activityType as Exclude<ActivityType, "break">,
      startTime: formatTimeInZone(a.scheduledStart, planTz),
      endTime: formatTimeInZone(a.scheduledEnd, planTz),
      scheduledStartIso: a.scheduledStart.toISOString(),
      scheduledEndIso: a.scheduledEnd.toISOString(),
      status: a.status,
    }));

  return {
    timezone: settings.timezone,
    todayDate,
    serverNow: now.toISOString(),
    activeSession: activeSerialized[0] ?? null,
    recentSessions: recentSerialized,
    todayActivities,
    courses: courseRows,
  };
};
