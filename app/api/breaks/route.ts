import { eq } from "drizzle-orm";
import { connection, NextResponse } from "next/server";
import { db } from "@/db";
import { breakRequests, dailyPlans } from "@/db/schema";
import { getAppSettings } from "@/lib/queries/settings";
import { combineDateAndTime, getTodayInTimeZone } from "@/lib/timezone";
import {
  createBreakSchema,
  plannerQueryDateSchema,
  zodErrorMessage,
} from "@/lib/validators";
import { getBreaksPageData, serializeBreakRow } from "@/lib/queries/breaks";
import { syncPlanNotifications } from "@/lib/queries/notifications";

export const GET = async (req: Request) => {
  await connection();
  const { searchParams } = new URL(req.url);
  const dateParam = searchParams.get("date");

  let targetDate = dateParam;
  if (targetDate) {
    const parsed = plannerQueryDateSchema.safeParse(targetDate);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid date format. Use YYYY-MM-DD." },
        { status: 400 },
      );
    }
    targetDate = parsed.data;
  } else {
    const settings = await getAppSettings();
    targetDate = getTodayInTimeZone(settings.timezone);
  }

  const data = await getBreaksPageData(targetDate);
  return NextResponse.json(data);
};

export const POST = async (req: Request) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = createBreakSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: zodErrorMessage(parsed.error) },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const settings = await getAppSettings();

  await db
    .insert(dailyPlans)
    .values({
      planDate: input.planDate,
      availableStartTime: settings.preferredStartTime,
      availableEndTime: settings.preferredEndTime,
      targetDuration: settings.dailyTargetDuration,
      timezone: settings.timezone,
      status: "draft",
    })
    .onConflictDoNothing({ target: dailyPlans.planDate });

  const [plan] = await db
    .select()
    .from(dailyPlans)
    .where(eq(dailyPlans.planDate, input.planDate))
    .limit(1);

  const startTime = combineDateAndTime(
    plan.planDate,
    input.startTime,
    plan.timezone,
  );
  const endTime = combineDateAndTime(
    plan.planDate,
    input.endTime,
    plan.timezone,
  );

  if (endTime <= startTime) {
    return NextResponse.json(
      { error: "Break end time must be after start time." },
      { status: 400 },
    );
  }

  const now = new Date();
  const resolvedStatus =
    endTime <= now ? "completed" : startTime <= now ? "active" : input.status;

  const [created] = await db
    .insert(breakRequests)
    .values({
      dailyPlanId: plan.id,
      startTime,
      endTime,
      reason: input.reason || null,
      status: resolvedStatus,
    })
    .returning();

  try {
    await syncPlanNotifications(plan.id);
  } catch (err) {
    console.error("Failed to sync break notifications:", err);
  }

  return NextResponse.json(
    { breakRequest: serializeBreakRow(created, plan.planDate, plan.timezone) },
    { status: 201 },
  );
};
