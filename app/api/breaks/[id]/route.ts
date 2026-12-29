import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { breakRequests, dailyPlans, scheduledActivities } from "@/db/schema";
import { combineDateAndTime } from "@/lib/timezone";
import {
  updateBreakSchema,
  uuidSchema,
  zodErrorMessage,
} from "@/lib/validators";
import { serializeBreakRow } from "@/lib/queries/breaks";
import { syncPlanNotifications } from "@/lib/queries/notifications";

type RouteContext = { params: Promise<{ id: string }> };

export const PATCH = async (req: Request, context: RouteContext) => {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid break ID." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = updateBreakSchema.safeParse(body);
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

  const [existing] = await db
    .select()
    .from(breakRequests)
    .where(eq(breakRequests.id, id))
    .limit(1);

  if (!existing) {
    return NextResponse.json(
      { error: "Break request not found." },
      { status: 404 },
    );
  }

  const [plan] = await db
    .select()
    .from(dailyPlans)
    .where(eq(dailyPlans.id, existing.dailyPlanId))
    .limit(1);

  if (!plan) {
    return NextResponse.json(
      { error: "Daily plan not found." },
      { status: 404 },
    );
  }

  const nextStart = parsed.data.startTime
    ? combineDateAndTime(plan.planDate, parsed.data.startTime, plan.timezone)
    : existing.startTime;
  const nextEnd = parsed.data.endTime
    ? combineDateAndTime(plan.planDate, parsed.data.endTime, plan.timezone)
    : existing.endTime;

  if (nextEnd <= nextStart) {
    return NextResponse.json(
      { error: "Break end time must be after start time." },
      { status: 400 },
    );
  }

  const now = new Date();
  const timesChanged =
    parsed.data.startTime !== undefined || parsed.data.endTime !== undefined;

  let nextStatus = existing.status;
  if (parsed.data.status !== undefined) {
    nextStatus = parsed.data.status;
  } else if (timesChanged && existing.status !== "cancelled") {
    if (nextEnd <= now) {
      nextStatus = "completed";
    } else if (nextStart <= now) {
      nextStatus = "active";
    } else if (
      existing.status === "active" ||
      existing.status === "completed"
    ) {
      nextStatus = "approved";
    }
  }

  const [updated] = await db
    .update(breakRequests)
    .set({
      startTime: nextStart,
      endTime: nextEnd,
      status: nextStatus,
      ...(parsed.data.reason !== undefined
        ? { reason: parsed.data.reason || null }
        : {}),
    })
    .where(eq(breakRequests.id, id))
    .returning();

  // Keep any matching scheduled break activity aligned when ended/cancelled early
  if (
    parsed.data.status === "cancelled" ||
    parsed.data.status === "completed"
  ) {
    await db
      .update(scheduledActivities)
      .set({
        status: parsed.data.status === "cancelled" ? "skipped" : "completed",
      })
      .where(
        and(
          eq(scheduledActivities.dailyPlanId, existing.dailyPlanId),
          eq(scheduledActivities.activityType, "break"),
          eq(scheduledActivities.scheduledStart, existing.startTime),
          eq(scheduledActivities.scheduledEnd, existing.endTime),
          inArray(scheduledActivities.status, ["pending", "in_progress"]),
        ),
      );
  }

  try {
    await syncPlanNotifications(plan.id);
  } catch (err) {
    console.error("Failed to sync break notifications:", err);
  }

  return NextResponse.json({
    breakRequest: serializeBreakRow(updated, plan.planDate, plan.timezone),
  });
};

export const DELETE = async (_req: Request, context: RouteContext) => {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid break ID." }, { status: 400 });
  }

  const [deleted] = await db
    .delete(breakRequests)
    .where(eq(breakRequests.id, id))
    .returning({
      id: breakRequests.id,
      dailyPlanId: breakRequests.dailyPlanId,
      startTime: breakRequests.startTime,
      endTime: breakRequests.endTime,
    });

  if (!deleted) {
    return NextResponse.json(
      { error: "Break request not found." },
      { status: 404 },
    );
  }

  // Prevent phantom alerts from a matching scheduled break row
  await db
    .update(scheduledActivities)
    .set({ status: "skipped" })
    .where(
      and(
        eq(scheduledActivities.dailyPlanId, deleted.dailyPlanId),
        eq(scheduledActivities.activityType, "break"),
        eq(scheduledActivities.scheduledStart, deleted.startTime),
        eq(scheduledActivities.scheduledEnd, deleted.endTime),
        inArray(scheduledActivities.status, ["pending", "in_progress"]),
      ),
    );

  try {
    await syncPlanNotifications(deleted.dailyPlanId);
  } catch (err) {
    console.error("Failed to sync break notifications:", err);
  }

  return NextResponse.json({ deletedId: deleted.id });
};
