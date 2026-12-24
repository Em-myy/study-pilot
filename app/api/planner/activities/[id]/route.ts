import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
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

    const nextStatus = input.status ?? existing.status;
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
        ...(input.status !== undefined ? { status: input.status } : {}),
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
    .returning({ id: scheduledActivities.id });

  if (!deleted) {
    return NextResponse.json({ error: "Activity not found." }, { status: 404 });
  }

  return NextResponse.json({ deletedId: deleted.id });
};
