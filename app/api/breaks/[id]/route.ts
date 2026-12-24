import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { breakRequests, dailyPlans } from "@/db/schema";
import { combineDateAndTime } from "@/lib/timezone";
import {
  updateBreakSchema,
  uuidSchema,
  zodErrorMessage,
} from "@/lib/validators";
import { serializeBreakRow } from "@/lib/queries/breaks";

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

  const [updated] = await db
    .update(breakRequests)
    .set({
      startTime: nextStart,
      endTime: nextEnd,
      ...(parsed.data.reason !== undefined
        ? { reason: parsed.data.reason || null }
        : {}),
      ...(parsed.data.status !== undefined
        ? { status: parsed.data.status }
        : {}),
    })
    .where(eq(breakRequests.id, id))
    .returning();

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
    .returning({ id: breakRequests.id });

  if (!deleted) {
    return NextResponse.json(
      { error: "Break request not found." },
      { status: 404 },
    );
  }

  return NextResponse.json({ deletedId: deleted.id });
};
