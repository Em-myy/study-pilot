import { and, asc, desc, eq, gte, inArray, or } from "drizzle-orm";
import { db } from "@/db";
import {
  breakRequests,
  courseModules,
  courses,
  dailyPlans,
  scheduledActivities,
  studySessions,
} from "@/db/schema";
import { getAnalyticsData } from "./analytics";
import { type ChartBucket, dateToLocalDateKey } from "../domain/analytics-math";
import {
  ACTIVITY_TYPE_LABELS,
  type ActivityStatus,
  type ActivityType,
  type Priority,
} from "../format";
import type { GoalDTO } from "./goals";
import { type AppSettingsData, getAppSettings } from "./settings";
import {
  computeElapsedSeconds,
  type TimerSessionStatus,
} from "../domain/timer";
import { getTodayInTimeZone } from "../timezone";

export interface DashboardActivityItem {
  id: string;
  title: string;
  courseName: string | null;
  activityType: ActivityType;
  scheduledStart: string;
  scheduledEnd: string;
  priority: Priority;
  status: ActivityStatus;
}

export interface DashboardActiveSession {
  id: string;
  title: string;
  courseName: string | null;
  activityType: Exclude<ActivityType, "break">;
  status: "running" | "paused";
  startedAt: string;
  elapsedSeconds: number;
}

export interface DashboardCourseItem {
  id: string;
  name: string;
  platform: string | null;
  priority: Priority;
  deadline: string | null;
  totalModules: number;
  completedModules: number;
  progressPercent: number;
}

export interface DashboardData {
  generatedAt: string;
  timezone: string;
  todayDate: string;
  settings: AppSettingsData;
  todaySummary: {
    hasPlan: boolean;
    plannedMinutes: number;
    actualMinutes: number;
    dailyTargetMinutes: number;
    plannedBlocks: number;
    completedBlocks: number;
    pendingBreaksCount: number;
  };
  activeSession: DashboardActiveSession | null;
  todaySchedule: DashboardActivityItem[];
  activeCourses: DashboardCourseItem[];
  weeklyBuckets: ChartBucket[];
  weeklyActualMinutes: number;
  currentStreak: number;
  longestStreak: number;
  activeGoals: GoalDTO[];
}

const getDateStartBufferUtc = (dateKey: string, bufferDays = 1): Date => {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - bufferDays, 0, 0, 0));
};

export const getDashboardData = async (): Promise<DashboardData> => {
  const now = new Date();
  const settings = await getAppSettings();
  const timeZone = settings.timezone;
  const todayDate = getTodayInTimeZone(timeZone, now);

  const [
    courseRows,
    todayPlanRows,
    recentCompletedSessions,
    activeSessionRows,
    pendingBreakRows,
    weeklyAnalytics,
  ] = await Promise.all([
    db
      .select({
        id: courses.id,
        name: courses.name,
        platform: courses.platform,
        priority: courses.priority,
        deadline: courses.deadline,
        status: courses.status,
      })
      .from(courses)
      .orderBy(asc(courses.deadline), asc(courses.name)),
    db
      .select({
        id: dailyPlans.id,
        targetDuration: dailyPlans.targetDuration,
      })
      .from(dailyPlans)
      .where(eq(dailyPlans.planDate, todayDate))
      .limit(1),
    db
      .select({
        startedAt: studySessions.startedAt,
        durationSeconds: studySessions.durationSeconds,
        activityType: studySessions.activityType,
      })
      .from(studySessions)
      .where(
        and(
          eq(studySessions.status, "completed"),
          gte(studySessions.startedAt, getDateStartBufferUtc(todayDate, 1)),
        ),
      ),
    db
      .select({
        id: studySessions.id,
        courseId: studySessions.courseId,
        activityType: studySessions.activityType,
        startedAt: studySessions.startedAt,
        lastResumedAt: studySessions.lastResumedAt,
        accumulatedSeconds: studySessions.accumulatedSeconds,
        durationSeconds: studySessions.durationSeconds,
        status: studySessions.status,
        activityTitle: scheduledActivities.title,
      })
      .from(studySessions)
      .leftJoin(
        scheduledActivities,
        eq(studySessions.scheduledActivityId, scheduledActivities.id),
      )
      .where(
        or(
          eq(studySessions.status, "running"),
          eq(studySessions.status, "paused"),
        ),
      )
      .orderBy(desc(studySessions.startedAt))
      .limit(1),
    db
      .select({ id: breakRequests.id })
      .from(breakRequests)
      .where(eq(breakRequests.status, "pending")),
    getAnalyticsData({ range: "weekly", date: todayDate }),
  ]);

  const courseNameMap = new Map(courseRows.map((c) => [c.id, c.name]));
  const activeCourseRows = courseRows.filter((c) => c.status === "active");
  const todayPlan = todayPlanRows[0] ?? null;

  const [activityRows, moduleRows] = await Promise.all([
    todayPlan
      ? db
          .select({
            id: scheduledActivities.id,
            title: scheduledActivities.title,
            courseId: scheduledActivities.courseId,
            activityType: scheduledActivities.activityType,
            scheduledStart: scheduledActivities.scheduledStart,
            scheduledEnd: scheduledActivities.scheduledEnd,
            priority: scheduledActivities.priority,
            status: scheduledActivities.status,
          })
          .from(scheduledActivities)
          .where(eq(scheduledActivities.dailyPlanId, todayPlan.id))
          .orderBy(asc(scheduledActivities.scheduledStart))
      : Promise.resolve([]),
    activeCourseRows.length > 0
      ? db
          .select({
            courseId: courseModules.courseId,
            status: courseModules.status,
          })
          .from(courseModules)
          .where(
            inArray(
              courseModules.courseId,
              activeCourseRows.map((c) => c.id),
            ),
          )
      : Promise.resolve([]),
  ]);

  // Compute today's actual study minutes in the user's configured timezone
  let todayActualSeconds = 0;
  for (const s of recentCompletedSessions) {
    if (s.activityType === "break" || s.durationSeconds <= 0) continue;
    if (dateToLocalDateKey(s.startedAt, timeZone) === todayDate) {
      todayActualSeconds += s.durationSeconds;
    }
  }

  // Compute today's planned study blocks (excluding breaks & postponed blocks)
  let plannedMinutesRaw = 0;
  let plannedBlocks = 0;
  let completedBlocks = 0;

  const todaySchedule: DashboardActivityItem[] = activityRows
    .filter((a) => a.status !== "postponed")
    .map((a) => {
      if (a.activityType !== "break") {
        plannedBlocks += 1;
        plannedMinutesRaw += Math.max(
          0,
          (a.scheduledEnd.getTime() - a.scheduledStart.getTime()) / 60_000,
        );
        if (a.status === "completed") {
          completedBlocks += 1;
        }
      }

      return {
        id: a.id,
        title: a.title,
        courseName: a.courseId ? (courseNameMap.get(a.courseId) ?? null) : null,
        activityType: a.activityType,
        scheduledStart: a.scheduledStart.toISOString(),
        scheduledEnd: a.scheduledEnd.toISOString(),
        priority: a.priority,
        status: a.status,
      };
    });

  // Aggregate module completion counts per active course
  const moduleStatsMap = new Map<
    string,
    { total: number; completed: number }
  >();
  for (const m of moduleRows) {
    const entry = moduleStatsMap.get(m.courseId) ?? { total: 0, completed: 0 };
    entry.total += 1;
    if (m.status === "completed") entry.completed += 1;
    moduleStatsMap.set(m.courseId, entry);
  }

  const activeCourses: DashboardCourseItem[] = activeCourseRows.map((c) => {
    const stats = moduleStatsMap.get(c.id) ?? { total: 0, completed: 0 };
    return {
      id: c.id,
      name: c.name,
      platform: c.platform,
      priority: c.priority,
      deadline: c.deadline,
      totalModules: stats.total,
      completedModules: stats.completed,
      progressPercent:
        stats.total > 0 ? Math.round((stats.completed / stats.total) * 100) : 0,
    };
  });

  // Serialize active/paused study session if one exists
  const activeRow = activeSessionRows[0] ?? null;
  const activeCourseName = activeRow?.courseId
    ? (courseNameMap.get(activeRow.courseId) ?? null)
    : null;
  const activeSession: DashboardActiveSession | null =
    activeRow && activeRow.activityType !== "break"
      ? {
          id: activeRow.id,
          title:
            activeRow.activityTitle ??
            activeCourseName ??
            ACTIVITY_TYPE_LABELS[activeRow.activityType],
          courseName: activeCourseName,
          activityType: activeRow.activityType as Exclude<
            ActivityType,
            "break"
          >,
          status: activeRow.status as "running" | "paused",
          startedAt: activeRow.startedAt.toISOString(),
          elapsedSeconds: computeElapsedSeconds(
            {
              status: activeRow.status as TimerSessionStatus,
              startedAt: activeRow.startedAt,
              lastResumedAt: activeRow.lastResumedAt,
              accumulatedSeconds: activeRow.accumulatedSeconds,
              durationSeconds: activeRow.durationSeconds,
            },
            now,
          ),
        }
      : null;

  return {
    generatedAt: now.toISOString(),
    timezone: timeZone,
    todayDate,
    settings,
    todaySummary: {
      hasPlan: todayPlan !== null,
      plannedMinutes: Math.round(plannedMinutesRaw),
      actualMinutes: Math.round(todayActualSeconds / 60),
      dailyTargetMinutes:
        todayPlan?.targetDuration ?? settings.dailyTargetDuration,
      plannedBlocks,
      completedBlocks,
      pendingBreaksCount: pendingBreakRows.length,
    },
    activeSession,
    todaySchedule,
    activeCourses,
    weeklyBuckets: weeklyAnalytics.summary.buckets,
    weeklyActualMinutes: weeklyAnalytics.summary.totals.actualMinutes,
    currentStreak: weeklyAnalytics.summary.totals.currentStreak,
    longestStreak: weeklyAnalytics.summary.totals.longestStreak,
    activeGoals: weeklyAnalytics.activeGoals,
  };
};
