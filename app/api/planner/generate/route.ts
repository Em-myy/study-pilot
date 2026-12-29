import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  breakRequests,
  courseModules,
  courses,
  dailyPlans,
  scheduledActivities,
  scheduleRevisions,
} from "@/db/schema";
import {
  generateDailySchedule,
  type SchedulableActivity,
  type TimeInterval,
} from "@/lib/domain/scheduler";
import { getAppSettings } from "@/lib/queries/settings";
import {
  combineDateAndTime,
  deadlineToUtcEndOfDay,
  inferActivityType,
} from "@/lib/timezone";
import { generateDailyPlanSchema, zodErrorMessage } from "@/lib/validators";
import { toSnapshotItem } from "@/lib/queries/planner";
import { syncPlanNotifications } from "@/lib/queries/notifications";

export const POST = async (req: Request) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = generateDailyPlanSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: zodErrorMessage(parsed.error) },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const selectedCourseIds = input.courseIds
    ? Array.from(new Set(input.courseIds))
    : null;

  const settings = await getAppSettings();
  const focusBlockMinutes =
    input.focusBlockDuration ?? settings.focusBlockDuration;
  const defaultBreakMinutes =
    input.defaultBreakDuration ?? settings.defaultBreakDuration;

  const outcome = await db.transaction(async (tx) => {
    const [existingPlan] = await tx
      .select()
      .from(dailyPlans)
      .where(eq(dailyPlans.planDate, input.planDate))
      .limit(1);

    const timeZone = existingPlan?.timezone ?? settings.timezone;
    const existingRows = existingPlan
      ? await tx
          .select()
          .from(scheduledActivities)
          .where(eq(scheduledActivities.dailyPlanId, existingPlan.id))
          .orderBy(asc(scheduledActivities.scheduledStart))
      : [];

    if (existingRows.length > 0 && !input.replaceExisting) {
      return { conflict: true as const, notFoundCourses: false as const };
    }

    const lockedRows = existingRows.filter((row) => row.status !== "pending");
    const timeBlockingRows = lockedRows.filter(
      (row) => row.status === "completed" || row.status === "in_progress",
    );

    const preservedStudyMinutes = timeBlockingRows
      .filter((row) => row.activityType !== "break")
      .reduce(
        (sum, row) =>
          sum +
          Math.max(
            0,
            Math.round(
              (row.scheduledEnd.getTime() - row.scheduledStart.getTime()) /
                60_000,
            ),
          ),
        0,
      );

    const blockedIntervals: TimeInterval[] = timeBlockingRows.map((row) => ({
      start: row.scheduledStart,
      end: row.scheduledEnd,
    }));

    if (existingPlan) {
      const approvedBreaks = await tx
        .select({
          startTime: breakRequests.startTime,
          endTime: breakRequests.endTime,
        })
        .from(breakRequests)
        .where(
          and(
            eq(breakRequests.dailyPlanId, existingPlan.id),
            inArray(breakRequests.status, ["approved", "active"]),
          ),
        );

      for (const br of approvedBreaks) {
        blockedIntervals.push({ start: br.startTime, end: br.endTime });
      }
    }

    // Load explicitly selected courses, or default to all active courses
    const selectedCourses = selectedCourseIds
      ? await tx
          .select()
          .from(courses)
          .where(inArray(courses.id, selectedCourseIds))
      : await tx.select().from(courses).where(eq(courses.status, "active"));

    if (selectedCourseIds && selectedCourses.length === 0) {
      return { conflict: false as const, notFoundCourses: true as const };
    }

    const courseNameById = new Map(
      selectedCourses.map((course) => [course.id, course.name]),
    );

    const moduleRows =
      selectedCourses.length > 0
        ? await tx
            .select()
            .from(courseModules)
            .where(
              inArray(
                courseModules.courseId,
                selectedCourses.map((c) => c.id),
              ),
            )
            .orderBy(asc(courseModules.orderIndex), asc(courseModules.title))
        : [];

    const modulesByCourse = new Map<string, typeof moduleRows>();
    for (const mod of moduleRows) {
      const list = modulesByCourse.get(mod.courseId) ?? [];
      list.push(mod);
      modulesByCourse.set(mod.courseId, list);
    }

    const activeModuleIds = new Set(
      timeBlockingRows
        .map((r) => r.moduleId)
        .filter((id): id is string => Boolean(id)),
    );
    const activeCourseOnlyIds = new Set(
      timeBlockingRows
        .filter((r) => !r.moduleId && r.courseId)
        .map((r) => r.courseId as string),
    );

    const candidates: SchedulableActivity[] = [];
    for (const course of selectedCourses) {
      const mods = modulesByCourse.get(course.id) ?? [];
      const activityType = inferActivityType(course.platform);
      const deadline = deadlineToUtcEndOfDay(course.deadline, timeZone);

      if (mods.length === 0) {
        if (!activeCourseOnlyIds.has(course.id)) {
          candidates.push({
            id: course.id,
            courseId: course.id,
            moduleId: null,
            title: course.name,
            activityType,
            remainingMinutes: course.estimatedDuration,
            priority: course.priority,
            deadline,
            postponedCount: 0,
            orderIndex: 0,
          });
        }
        continue;
      }

      for (const mod of mods) {
        if (mod.status === "completed" || activeModuleIds.has(mod.id)) continue;
        candidates.push({
          id: mod.id,
          courseId: course.id,
          moduleId: mod.id,
          title: mod.title,
          activityType,
          remainingMinutes: mod.estimatedDuration,
          priority: course.priority,
          deadline,
          postponedCount: mod.postponedCount,
          orderIndex: mod.orderIndex,
        });
      }
    }

    const windowStart = combineDateAndTime(
      input.planDate,
      input.availableStartTime,
      timeZone,
    );
    const windowEnd = combineDateAndTime(
      input.planDate,
      input.availableEndTime,
      timeZone,
    );

    const result = generateDailySchedule({
      windowStart,
      windowEnd,
      dailyTargetMinutes: Math.max(
        0,
        input.targetDuration - preservedStudyMinutes,
      ),
      focusBlockMinutes,
      defaultBreakMinutes,
      activities: candidates,
      blockedIntervals,
      now: new Date(),
    });

    // Upsert the daily plan record
    const [plan] = await tx
      .insert(dailyPlans)
      .values({
        planDate: input.planDate,
        availableStartTime: input.availableStartTime,
        availableEndTime: input.availableEndTime,
        targetDuration: input.targetDuration,
        timezone: timeZone,
        status: "active",
      })
      .onConflictDoUpdate({
        target: dailyPlans.planDate,
        set: {
          availableStartTime: input.availableStartTime,
          availableEndTime: input.availableEndTime,
          targetDuration: input.targetDuration,
          status: "active",
        },
      })
      .returning();

    // Replace only pending rows; completed/in-progress/skipped/postponed stay untouched
    await tx
      .delete(scheduledActivities)
      .where(
        and(
          eq(scheduledActivities.dailyPlanId, plan.id),
          eq(scheduledActivities.status, "pending"),
        ),
      );

    const blocksToInsert = [...result.activities, ...result.breaks]
      .sort((a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime())
      .map((block) => ({
        dailyPlanId: plan.id,
        courseId: block.courseId,
        moduleId: block.moduleId,
        title: block.title,
        activityType: block.activityType,
        scheduledStart: block.scheduledStart,
        scheduledEnd: block.scheduledEnd,
        priority: block.priority,
        postponedCount: 0,
        status: "pending" as const,
      }));

    const inserted =
      blocksToInsert.length > 0
        ? await tx
            .insert(scheduledActivities)
            .values(blocksToInsert)
            .returning()
        : [];

    const [{ maxRev }] = await tx
      .select({
        maxRev: sql<number>`coalesce(max(${scheduleRevisions.revisionNumber}), 0)::int`,
      })
      .from(scheduleRevisions)
      .where(eq(scheduleRevisions.dailyPlanId, plan.id));

    const revisionNumber = Number(maxRev) + 1;
    const revisedAll = [...lockedRows, ...inserted].sort(
      (a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime(),
    );

    const changeReason = existingPlan
      ? selectedCourseIds
        ? `Regenerated daily schedule for ${selectedCourses.length} selected course(s) (pending blocks updated)`
        : "Regenerated daily schedule (pending blocks updated)"
      : selectedCourseIds
        ? `Initial daily schedule generated for ${selectedCourses.length} selected course(s)`
        : "Initial daily schedule generated";

    await tx.insert(scheduleRevisions).values({
      dailyPlanId: plan.id,
      revisionNumber,
      changeReason,
      previousSchedule: existingRows.map(toSnapshotItem),
      revisedSchedule: revisedAll.map(toSnapshotItem),
    });

    return {
      conflict: false as const,
      notFoundCourses: false as const,
      plan,
      revisionNumber,
      totalScheduledMinutes:
        preservedStudyMinutes + result.totalScheduledMinutes,
      deferred: result.deferred.map((item) => ({
        id: item.id,
        courseId: item.courseId,
        moduleId: item.moduleId,
        courseName: item.courseId
          ? (courseNameById.get(item.courseId) ?? null)
          : null,
        title: item.title,
        activityType: item.activityType,
        remainingMinutes: item.remainingMinutes,
        priority: item.priority,
      })),
    };
  });

  if (outcome.conflict) {
    return NextResponse.json(
      {
        error:
          "This date already has scheduled activities. Regenerating replaces pending blocks while preserving completed, in-progress, skipped, and postponed items.",
        code: "PLAN_EXISTS",
      },
      { status: 409 },
    );
  }

  if (outcome.notFoundCourses) {
    return NextResponse.json(
      { error: "None of the selected courses were found." },
      { status: 400 },
    );
  }

  try {
    await syncPlanNotifications(outcome.plan.id);
  } catch (err) {
    console.error("Failed to sync planner notifications:", err);
  }

  return NextResponse.json(outcome, { status: 201 });
};
