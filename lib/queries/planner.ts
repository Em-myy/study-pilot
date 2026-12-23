import { and, asc, gte, inArray, lte, ne } from "drizzle-orm";
import { db } from "@/db";
import {
  courseModules,
  courses,
  dailyPlans,
  scheduledActivities,
  type ScheduleSnapshotItem,
} from "@/db/schema";
import type { ActivityStatus, ActivityType, Priority } from "../format";
import { type AppSettingsData, getAppSettings } from "./settings";
import { formatTimeInZone } from "../timezone";

export interface PlannerActivityDTO {
  id: string;
  dailyPlanId: string;
  courseId: string | null;
  courseName: string | null;
  moduleId: string | null;
  title: string;
  activityType: ActivityType;
  scheduledStart: string;
  scheduledEnd: string;
  startTime: string; // HH:mm in plan timezone
  endTime: string; // HH:mm in plan timezone
  durationMinutes: number;
  priority: Priority;
  postponedCount: number;
  status: ActivityStatus;
}

export interface PlannerPlanDTO {
  id: string;
  planDate: string;
  availableStartTime: string;
  availableEndTime: string;
  targetDuration: number;
  timezone: string;
  status: "draft" | "active" | "completed";
  activities: PlannerActivityDTO[];
}

export interface PlannerCourseOption {
  id: string;
  name: string;
  platform: string;
  priority: Priority;
  status: "active" | "paused" | "completed" | "archived";
  modules: Array<{
    id: string;
    title: string;
    estimatedDuration: number;
    status: "not_started" | "in_progress" | "completed";
  }>;
}

export interface PlannerDataPayload {
  settings: AppSettingsData;
  plans: PlannerPlanDTO[];
  courses: PlannerCourseOption[];
}

export const intervalsOverlap = (
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date,
): boolean => {
  return aStart < bEnd && aEnd > bStart;
};

export const toSnapshotItem = (row: {
  id: string;
  courseId: string | null;
  moduleId: string | null;
  title: string;
  activityType: ActivityType;
  scheduledStart: Date;
  scheduledEnd: Date;
  priority: Priority;
  status: ActivityStatus;
}): ScheduleSnapshotItem => {
  return {
    id: row.id,
    courseId: row.courseId,
    moduleId: row.moduleId,
    title: row.title,
    activityType: row.activityType,
    scheduledStart: row.scheduledStart.toISOString(),
    scheduledEnd: row.scheduledEnd.toISOString(),
    priority: row.priority,
    status: row.status,
  };
};

export const serializeActivity = (
  row: typeof scheduledActivities.$inferSelect,
  timeZone: string,
  courseNameMap: Map<string, string>,
): PlannerActivityDTO => {
  const durationMinutes = Math.max(
    0,
    Math.round(
      (row.scheduledEnd.getTime() - row.scheduledStart.getTime()) / 60_000,
    ),
  );
  return {
    id: row.id,
    dailyPlanId: row.dailyPlanId,
    courseId: row.courseId,
    courseName: row.courseId ? (courseNameMap.get(row.courseId) ?? null) : null,
    moduleId: row.moduleId,
    title: row.title,
    activityType: row.activityType,
    scheduledStart: row.scheduledStart.toISOString(),
    scheduledEnd: row.scheduledEnd.toISOString(),
    startTime: formatTimeInZone(row.scheduledStart, timeZone),
    endTime: formatTimeInZone(row.scheduledEnd, timeZone),
    durationMinutes,
    priority: row.priority,
    postponedCount: row.postponedCount,
    status: row.status,
  };
};

export const getPlannerData = async (
  startDate: string,
  endDate: string,
): Promise<PlannerDataPayload> => {
  const [settings, planRows, courseRows] = await Promise.all([
    getAppSettings(),
    db
      .select()
      .from(dailyPlans)
      .where(
        and(
          gte(dailyPlans.planDate, startDate),
          lte(dailyPlans.planDate, endDate),
        ),
      )
      .orderBy(asc(dailyPlans.planDate)),
    db
      .select()
      .from(courses)
      .where(ne(courses.status, "archived"))
      .orderBy(asc(courses.name)),
  ]);

  const courseNameMap = new Map(courseRows.map((c) => [c.id, c.name]));

  const [activityRows, moduleRows] = await Promise.all([
    planRows.length > 0
      ? db
          .select()
          .from(scheduledActivities)
          .where(
            inArray(
              scheduledActivities.dailyPlanId,
              planRows.map((p) => p.id),
            ),
          )
          .orderBy(asc(scheduledActivities.scheduledStart))
      : Promise.resolve([]),
    courseRows.length > 0
      ? db
          .select({
            id: courseModules.id,
            courseId: courseModules.courseId,
            title: courseModules.title,
            estimatedDuration: courseModules.estimatedDuration,
            status: courseModules.status,
            orderIndex: courseModules.orderIndex,
          })
          .from(courseModules)
          .where(
            inArray(
              courseModules.courseId,
              courseRows.map((c) => c.id),
            ),
          )
          .orderBy(asc(courseModules.orderIndex), asc(courseModules.title))
      : Promise.resolve([]),
  ]);

  const activitiesByPlan = new Map<string, PlannerActivityDTO[]>();
  const planTimezoneMap = new Map(planRows.map((p) => [p.id, p.timezone]));

  for (const row of activityRows) {
    const tz = planTimezoneMap.get(row.dailyPlanId) ?? settings.timezone;
    const list = activitiesByPlan.get(row.dailyPlanId) ?? [];
    list.push(serializeActivity(row, tz, courseNameMap));
    activitiesByPlan.set(row.dailyPlanId, list);
  }

  const modulesByCourse = new Map<string, PlannerCourseOption["modules"]>();
  for (const mod of moduleRows) {
    const list = modulesByCourse.get(mod.courseId) ?? [];
    list.push({
      id: mod.id,
      title: mod.title,
      estimatedDuration: mod.estimatedDuration,
      status: mod.status,
    });
    modulesByCourse.set(mod.courseId, list);
  }

  return {
    settings,
    plans: planRows.map((plan) => ({
      id: plan.id,
      planDate: plan.planDate,
      availableStartTime: plan.availableStartTime,
      availableEndTime: plan.availableEndTime,
      targetDuration: plan.targetDuration,
      timezone: plan.timezone,
      status: plan.status,
      activities: activitiesByPlan.get(plan.id) ?? [],
    })),
    courses: courseRows.map((course) => ({
      id: course.id,
      name: course.name,
      platform: course.platform,
      priority: course.priority,
      status: course.status,
      modules: modulesByCourse.get(course.id) ?? [],
    })),
  };
};
