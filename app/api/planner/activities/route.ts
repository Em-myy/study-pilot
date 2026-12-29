import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  courseModules,
  courses,
  dailyPlans,
  scheduledActivities,
} from "@/db/schema";
import { getAppSettings } from "@/lib/queries/settings";
import { combineDateAndTime, formatTimeInZone } from "@/lib/timezone";
import {
  createScheduledActivitySchema,
  zodErrorMessage,
} from "@/lib/validators";
import { intervalsOverlap, serializeActivity } from "@/lib/queries/planner";
import { syncPlanNotifications } from "@/lib/queries/notifications";

export const POST = async (req: Request) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = createScheduledActivitySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: zodErrorMessage(parsed.error) },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const settings = await getAppSettings();
  const now = new Date();

  const result = await db.transaction(async (tx) => {
    // Verify optional course/module linkage
    const courseNameMap = new Map<string, string>();
    if (input.courseId) {
      const [course] = await tx
        .select({ id: courses.id, name: courses.name })
        .from(courses)
        .where(eq(courses.id, input.courseId))
        .limit(1);
      if (!course) {
        return {
          error: "Selected course was not found.",
          status: 404 as const,
        };
      }
      courseNameMap.set(course.id, course.name);
    }

    if (input.moduleId) {
      const [mod] = await tx
        .select({ id: courseModules.id, courseId: courseModules.courseId })
        .from(courseModules)
        .where(eq(courseModules.id, input.moduleId))
        .limit(1);
      if (!mod) {
        return {
          error: "Selected module was not found.",
          status: 404 as const,
        };
      }
      if (input.courseId && mod.courseId !== input.courseId) {
        return {
          error: "Selected module does not belong to that course.",
          status: 400 as const,
        };
      }
    }

    let plan: typeof dailyPlans.$inferSelect | undefined;
    if (input.dailyPlanId) {
      [plan] = await tx
        .select()
        .from(dailyPlans)
        .where(eq(dailyPlans.id, input.dailyPlanId))
        .limit(1);
    }

    if (!plan) {
      await tx
        .insert(dailyPlans)
        .values({
          planDate: input.planDate,
          availableStartTime: settings.preferredStartTime,
          availableEndTime: settings.preferredEndTime,
          targetDuration: settings.dailyTargetDuration,
          timezone: settings.timezone,
          status: "active",
        })
        .onConflictDoNothing({ target: dailyPlans.planDate });

      [plan] = await tx
        .select()
        .from(dailyPlans)
        .where(eq(dailyPlans.planDate, input.planDate))
        .limit(1);
    }

    const scheduledStart = combineDateAndTime(
      plan.planDate,
      input.startTime,
      plan.timezone,
    );
    const scheduledEnd = combineDateAndTime(
      plan.planDate,
      input.endTime,
      plan.timezone,
    );

    const activeRows = await tx
      .select()
      .from(scheduledActivities)
      .where(
        and(
          eq(scheduledActivities.dailyPlanId, plan.id),
          inArray(scheduledActivities.status, [
            "pending",
            "in_progress",
            "completed",
          ]),
        ),
      );

    const clash = activeRows.find((row) =>
      intervalsOverlap(
        scheduledStart,
        scheduledEnd,
        row.scheduledStart,
        row.scheduledEnd,
      ),
    );
    if (clash) {
      const from = formatTimeInZone(clash.scheduledStart, plan.timezone);
      const to = formatTimeInZone(clash.scheduledEnd, plan.timezone);
      return {
        error: `Overlaps with "${clash.title}" (${from}–${to}). Pick a free time slot.`,
        status: 409 as const,
      };
    }

    const initialStatus =
      input.activityType === "break"
        ? scheduledEnd <= now
          ? ("completed" as const)
          : scheduledStart <= now
            ? ("in_progress" as const)
            : ("pending" as const)
        : ("pending" as const);

    const [created] = await tx
      .insert(scheduledActivities)
      .values({
        dailyPlanId: plan.id,
        courseId: input.courseId ?? null,
        moduleId: input.moduleId ?? null,
        title: input.title,
        activityType: input.activityType,
        scheduledStart,
        scheduledEnd,
        priority: input.priority,
        postponedCount: 0,
        status: initialStatus,
      })
      .returning();

    return {
      dailyPlanId: plan.id,
      activity: serializeActivity(created, plan.timezone, courseNameMap),
      status: 201 as const,
    };
  });

  if ("error" in result) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }

  try {
    await syncPlanNotifications(result.dailyPlanId);
  } catch (err) {
    console.error("Failed to sync planner activity notifications:", err);
  }

  return NextResponse.json({ activity: result.activity }, { status: 201 });
};
