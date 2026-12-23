import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { db } from "@/db";
import {
  courses,
  dailyPlans,
  scheduledActivities,
  studySessions,
} from "@/db/schema";
import {
  type AnalyticsRange,
  type AnalyticsSessionInput,
  type AnalyticsSummary,
  computeAnalyticsSummary,
  getRangeBounds,
  type StudyActivityType,
} from "../domain/analytics-math";
import { getGoalsWithProgress, type GoalDTO } from "./goals";
import { getAppSettings } from "./settings";
import { getTodayInTimeZone } from "../timezone";

export interface AnalyticsPageData {
  timezone: string;
  todayDate: string;
  summary: AnalyticsSummary;
  activeGoals: GoalDTO[];
}

export const getAnalyticsData = async (params: {
  range: AnalyticsRange;
  date?: string | null;
}): Promise<AnalyticsPageData> => {
  const settings = await getAppSettings();
  const timeZone = settings.timezone;
  const todayDate = getTodayInTimeZone(timeZone);
  const anchorDate =
    params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date)
      ? params.date
      : todayDate;

  const bounds = getRangeBounds(params.range, anchorDate);

  const [courseRows, planRows, completedSessionRows, activeGoalRes] =
    await Promise.all([
      db.select({ id: courses.id, name: courses.name }).from(courses),
      db
        .select({ id: dailyPlans.id, planDate: dailyPlans.planDate })
        .from(dailyPlans)
        .where(
          and(
            gte(dailyPlans.planDate, bounds.startDate),
            lte(dailyPlans.planDate, bounds.endDate),
          ),
        ),
      // Fetch all completed sessions so currentStreak/longestStreak remain accurate even when viewing past dates
      db
        .select({
          courseId: studySessions.courseId,
          activityType: studySessions.activityType,
          startedAt: studySessions.startedAt,
          endedAt: studySessions.endedAt,
          durationSeconds: studySessions.durationSeconds,
          status: studySessions.status,
        })
        .from(studySessions)
        .where(eq(studySessions.status, "completed")),
      getGoalsWithProgress({ activeOnly: true }),
    ]);

  const courseNameMap = new Map(courseRows.map((c) => [c.id, c.name]));
  const planDateMap = new Map(planRows.map((p) => [p.id, p.planDate]));

  const activityRows =
    planRows.length > 0
      ? await db
          .select({
            dailyPlanId: scheduledActivities.dailyPlanId,
            courseId: scheduledActivities.courseId,
            activityType: scheduledActivities.activityType,
            scheduledStart: scheduledActivities.scheduledStart,
            scheduledEnd: scheduledActivities.scheduledEnd,
            status: scheduledActivities.status,
          })
          .from(scheduledActivities)
          .where(
            inArray(
              scheduledActivities.dailyPlanId,
              planRows.map((p) => p.id),
            ),
          )
      : [];

  const normalizedSessions: AnalyticsSessionInput[] = [];
  for (const s of completedSessionRows) {
    if (s.activityType === "break") continue;
    normalizedSessions.push({
      courseId: s.courseId,
      courseName: s.courseId ? (courseNameMap.get(s.courseId) ?? null) : null,
      activityType: s.activityType as StudyActivityType,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      durationSeconds: s.durationSeconds,
      status: s.status,
    });
  }

  const summary = computeAnalyticsSummary({
    range: params.range,
    anchorDate,
    todayDate,
    timeZone,
    activities: activityRows.map((a) => ({
      planDate: planDateMap.get(a.dailyPlanId) ?? anchorDate,
      courseId: a.courseId,
      courseName: a.courseId ? (courseNameMap.get(a.courseId) ?? null) : null,
      activityType: a.activityType,
      scheduledStart: a.scheduledStart,
      scheduledEnd: a.scheduledEnd,
      status: a.status,
    })),
    sessions: normalizedSessions,
  });

  return {
    timezone: timeZone,
    todayDate,
    summary,
    activeGoals: activeGoalRes.goals.slice(0, 4),
  };
};
