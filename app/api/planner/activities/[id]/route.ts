import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  breakRequests,
  courseModules,
  courses,
  dailyPlans,
  scheduledActivities,
} from "@/db/schema";
import { combineDateAndTime, formatTimeInZone } from "@/lib/timezone";
import {
  updateScheduledActivitySchema,
  uuidSchema,
  zodErrorMessage,
} from "@/lib/validators";
import { intervalsOverlap, serializeActivity } from "@/lib/queries/planner";
import { syncPlanNotifications } from "@/lib/queries/notifications";

type RouteContext = { params: Promise<{ id: string }> };

export const PATCH = async (req: Request, context: RouteContext) => {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: "Invalid activity ID." },
      { status: 400 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = updateScheduledActivitySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: zodErrorMessage(parsed.error) },
      { status: 400 },
    );
  }

  if (Object.keys(parsed.data).length === 0) {
    return NextResponse.json(
      { error: "No fields provided to update." },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const now = new Date();

  const outcome = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(scheduledActivities)
      .where(eq(scheduledActivities.id, id))
      .limit(1);

    if (!existing) {
      return { error: "Activity not found.", status: 404 as const };
    }

    const [plan] = await tx
      .select()
      .from(dailyPlans)
      .where(eq(dailyPlans.id, existing.dailyPlanId))
      .limit(1);

    if (!plan) {
      return { error: "Daily plan not found.", status: 404 as const };
    }

    const nextStart = input.startTime
      ? combineDateAndTime(plan.planDate, input.startTime, plan.timezone)
      : existing.scheduledStart;
    const nextEnd = input.endTime
      ? combineDateAndTime(plan.planDate, input.endTime, plan.timezone)
      : existing.scheduledEnd;

    if (nextEnd <= nextStart) {
      return {
        error: "End time must be after start time.",
        status: 400 as const,
      };
    }

    const nextActivityType = input.activityType ?? existing.activityType;
    let nextStatus = input.status ?? existing.status;
    const timesOrTypeChanged =
      input.startTime !== undefined ||
      input.endTime !== undefined ||
      input.activityType !== undefined;

    if (
      nextActivityType === "break" &&
      input.status === undefined &&
      timesOrTypeChanged &&
      nextStatus !== "skipped" &&
      nextStatus !== "postponed"
    ) {
      if (nextEnd <= now) {
        nextStatus = "completed";
      } else if (nextStart <= now) {
        nextStatus = "in_progress";
      } else {
        nextStatus = "pending";
      }
    }

    const occupiesSlot =
      nextStatus === "pending" ||
      nextStatus === "in_progress" ||
      nextStatus === "completed";

    if (
      occupiesSlot &&
      (input.startTime || input.endTime || nextStatus !== existing.status)
    ) {
      const siblingRows = await tx
        .select()
        .from(scheduledActivities)
        .where(
          and(
            eq(scheduledActivities.dailyPlanId, existing.dailyPlanId),
            ne(scheduledActivities.id, id),
            inArray(scheduledActivities.status, [
              "pending",
              "in_progress",
              "completed",
            ]),
          ),
        );

      const clash = siblingRows.find((row) =>
        intervalsOverlap(
          nextStart,
          nextEnd,
          row.scheduledStart,
          row.scheduledEnd,
        ),
      );
      if (clash) {
        const from = formatTimeInZone(clash.scheduledStart, plan.timezone);
        const to = formatTimeInZone(clash.scheduledEnd, plan.timezone);
        return {
          error: `Overlaps with "${clash.title}" (${from}–${to}).`,
          status: 409 as const,
        };
      }
    }

    const newlyPostponed =
      existing.status !== "postponed" && nextStatus === "postponed";

    const [updated] = await tx
      .update(scheduledActivities)
      .set({
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.activityType !== undefined
          ? { activityType: input.activityType }
          : {}),
        ...(input.priority !== undefined ? { priority: input.priority } : {}),
        status: nextStatus,
        scheduledStart: nextStart,
        scheduledEnd: nextEnd,
        ...(newlyPostponed
          ? { postponedCount: sql`${scheduledActivities.postponedCount} + 1` }
          : {}),
      })
      .where(eq(scheduledActivities.id, id))
      .returning();

    if (newlyPostponed && existing.moduleId) {
      await tx
        .update(courseModules)
        .set({ postponedCount: sql`${courseModules.postponedCount} + 1` })
        .where(eq(courseModules.id, existing.moduleId));
    }

    // Keep matching break_requests rows aligned when break blocks are edited in Planner
    if (existing.activityType === "break") {
      if (nextActivityType !== "break") {
        await tx
          .update(breakRequests)
          .set({ status: "cancelled" })
          .where(
            and(
              eq(breakRequests.dailyPlanId, existing.dailyPlanId),
              eq(breakRequests.startTime, existing.scheduledStart),
              eq(breakRequests.endTime, existing.scheduledEnd),
              inArray(breakRequests.status, ["pending", "approved", "active"]),
            ),
          );
      } else if (
        nextStatus !== existing.status ||
        nextStart.getTime() !== existing.scheduledStart.getTime() ||
        nextEnd.getTime() !== existing.scheduledEnd.getTime()
      ) {
        const mappedBreakStatus =
          nextStatus === "completed"
            ? ("completed" as const)
            : nextStatus === "in_progress"
              ? ("active" as const)
              : nextStatus === "skipped" || nextStatus === "postponed"
                ? ("cancelled" as const)
                : ("approved" as const);

        await tx
          .update(breakRequests)
          .set({
            startTime: nextStart,
            endTime: nextEnd,
            status: mappedBreakStatus,
          })
          .where(
            and(
              eq(breakRequests.dailyPlanId, existing.dailyPlanId),
              eq(breakRequests.startTime, existing.scheduledStart),
              eq(breakRequests.endTime, existing.scheduledEnd),
              inArray(breakRequests.status, ["pending", "approved", "active"]),
            ),
          );
      }
    }

    const courseNameMap = new Map<string, string>();
    if (updated.courseId) {
      const [course] = await tx
        .select({ id: courses.id, name: courses.name })
        .from(courses)
        .where(eq(courses.id, updated.courseId))
        .limit(1);
      if (course) courseNameMap.set(course.id, course.name);
    }

    return {
      dailyPlanId: plan.id,
      activity: serializeActivity(updated, plan.timezone, courseNameMap),
      status: 200 as const,
    };
  });

  if ("error" in outcome) {
    return NextResponse.json(
      { error: outcome.error },
      { status: outcome.status },
    );
  }

  try {
    await syncPlanNotifications(outcome.dailyPlanId);
  } catch (err) {
    console.error("Failed to sync planner activity notifications:", err);
  }

  return NextResponse.json({ activity: outcome.activity });
};

export const DELETE = async (_req: Request, context: RouteContext) => {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: "Invalid activity ID." },
      { status: 400 },
    );
  }

  const [deleted] = await db
    .delete(scheduledActivities)
    .where(eq(scheduledActivities.id, id))
    .returning({
      id: scheduledActivities.id,
      dailyPlanId: scheduledActivities.dailyPlanId,
      activityType: scheduledActivities.activityType,
      scheduledStart: scheduledActivities.scheduledStart,
      scheduledEnd: scheduledActivities.scheduledEnd,
    });

  if (!deleted) {
    return NextResponse.json({ error: "Activity not found." }, { status: 404 });
  }

  if (deleted.activityType === "break") {
    await db
      .update(breakRequests)
      .set({ status: "cancelled" })
      .where(
        and(
          eq(breakRequests.dailyPlanId, deleted.dailyPlanId),
          eq(breakRequests.startTime, deleted.scheduledStart),
          eq(breakRequests.endTime, deleted.scheduledEnd),
          inArray(breakRequests.status, ["pending", "approved", "active"]),
        ),
      );
  }

  try {
    await syncPlanNotifications(deleted.dailyPlanId);
  } catch (err) {
    console.error("Failed to sync planner activity notifications:", err);
  }

  return NextResponse.json({ deletedId: deleted.id });
};
