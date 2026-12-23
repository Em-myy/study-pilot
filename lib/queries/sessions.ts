import { asc, desc, eq, inArray, ne } from "drizzle-orm";
import { db } from "@/db";
import {
  courses,
  dailyPlans,
  scheduledActivities,
  studySessions,
} from "@/db/schema";
import type { ActivityType, SessionStatus } from "../format";
import { getAppSettings } from "./settings";
import { computeElapsedSeconds } from "../domain/timer";
import { formatTimeInZone, getTodayInTimeZone } from "../timezone";

export interface StudySessionDTO {
  id: string;
  scheduledActivityId: string | null;
  activityTitle: string | null;
  courseId: string | null;
  courseName: string | null;
  activityType: Exclude<ActivityType, "break">;
  startedAt: string;
  lastResumedAt: string | null;
  endedAt: string | null;
  durationSeconds: number;
  accumulatedSeconds: number;
  elapsedSeconds: number;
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

  const [activityRows, courseRows] = await Promise.all([
    activityIds.length > 0
      ? db
          .select({
            id: scheduledActivities.id,
            title: scheduledActivities.title,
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
  ]);

  const activityMap = new Map(activityRows.map((a) => [a.id, a.title]));
  const courseMap = new Map(courseRows.map((c) => [c.id, c.name]));

  return rows.map((row) => ({
    id: row.id,
    scheduledActivityId: row.scheduledActivityId,
    activityTitle: row.scheduledActivityId
      ? (activityMap.get(row.scheduledActivityId) ?? null)
      : null,
    courseId: row.courseId,
    courseName: row.courseId ? (courseMap.get(row.courseId) ?? null) : null,
    activityType: row.activityType as Exclude<ActivityType, "break">,
    startedAt: row.startedAt.toISOString(),
    lastResumedAt: row.lastResumedAt?.toISOString() ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
    durationSeconds: row.durationSeconds,
    accumulatedSeconds: row.accumulatedSeconds,
    elapsedSeconds: computeElapsedSeconds(row, now),
    status: row.status,
  }));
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
