import { desc, eq } from "drizzle-orm";
import { connection, NextResponse } from "next/server";
import { db } from "@/db";
import { dailyPlans, scheduleRevisions } from "@/db/schema";
import { plannerQueryDateSchema, uuidSchema } from "@/lib/validators";

export const GET = async (req: Request) => {
  await connection();
  const { searchParams } = new URL(req.url);
  const dailyPlanId = searchParams.get("dailyPlanId");
  const dateParam = searchParams.get("date");

  let targetPlanId: string | null = null;
  if (dailyPlanId) {
    if (!uuidSchema.safeParse(dailyPlanId).success) {
      return NextResponse.json(
        { error: "Invalid dailyPlanId." },
        { status: 400 },
      );
    }
    targetPlanId = dailyPlanId;
  } else if (dateParam) {
    const parsed = plannerQueryDateSchema.safeParse(dateParam);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid date format. Use YYYY-MM-DD." },
        { status: 400 },
      );
    }
    const [plan] = await db
      .select({ id: dailyPlans.id })
      .from(dailyPlans)
      .where(eq(dailyPlans.planDate, parsed.data))
      .limit(1);
    targetPlanId = plan?.id ?? null;
  } else {
    return NextResponse.json(
      { error: "Provide date or dailyPlanId." },
      { status: 400 },
    );
  }

  if (!targetPlanId) {
    return NextResponse.json({ revisions: [] });
  }

  const revisions = await db
    .select()
    .from(scheduleRevisions)
    .where(eq(scheduleRevisions.dailyPlanId, targetPlanId))
    .orderBy(desc(scheduleRevisions.revisionNumber));

  return NextResponse.json({
    revisions: revisions.map((r) => ({
      id: r.id,
      dailyPlanId: r.dailyPlanId,
      revisionNumber: r.revisionNumber,
      changeReason: r.changeReason,
      previousSchedule: r.previousSchedule,
      revisedSchedule: r.revisedSchedule,
      createdAt: r.createdAt.toISOString(),
    })),
  });
};
