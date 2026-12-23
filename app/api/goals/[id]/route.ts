import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { courses, learningGoals } from "@/db/schema";
import { getGoalsWithProgress } from "@/lib/queries/goals";
import {
  updateGoalSchema,
  uuidSchema,
  zodErrorMessage,
} from "@/lib/validators";

type RouteContext = { params: Promise<{ id: string }> };

export const PATCH = async (req: Request, context: RouteContext) => {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid goal ID." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = updateGoalSchema.safeParse(body);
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
    .select({
      id: learningGoals.id,
      startDate: learningGoals.startDate,
      endDate: learningGoals.endDate,
    })
    .from(learningGoals)
    .where(eq(learningGoals.id, id))
    .limit(1);

  if (!existing) {
    return NextResponse.json({ error: "Goal not found." }, { status: 404 });
  }

  if (parsed.data.courseId) {
    const [course] = await db
      .select({ id: courses.id })
      .from(courses)
      .where(eq(courses.id, parsed.data.courseId))
      .limit(1);
    if (!course) {
      return NextResponse.json(
        { error: "Selected course not found." },
        { status: 404 },
      );
    }
  }

  const nextStartDate = parsed.data.startDate ?? existing.startDate;
  const nextEndDate = parsed.data.endDate ?? existing.endDate;

  if (nextStartDate && nextEndDate && nextEndDate < nextStartDate) {
    return NextResponse.json(
      { error: "End date must be on or after start date." },
      { status: 400 },
    );
  }

  const updatePayload: Partial<typeof learningGoals.$inferInsert> = {};
  if (parsed.data.courseId !== undefined) {
    updatePayload.courseId = parsed.data.courseId;
  }
  if (parsed.data.goalType !== undefined) {
    updatePayload.goalType = parsed.data.goalType;
  }
  if (parsed.data.targetDuration !== undefined) {
    updatePayload.targetDuration = parsed.data.targetDuration;
  }
  if (parsed.data.startDate) {
    updatePayload.startDate = parsed.data.startDate;
  }
  if (parsed.data.endDate) {
    updatePayload.endDate = parsed.data.endDate;
  }
  if (parsed.data.status !== undefined) {
    updatePayload.status = parsed.data.status;
  }

  if (Object.keys(updatePayload).length === 0) {
    return NextResponse.json(
      {
        error:
          "No updatable fields provided (start date and end date cannot be cleared).",
      },
      { status: 400 },
    );
  }

  await db
    .update(learningGoals)
    .set(updatePayload)
    .where(eq(learningGoals.id, id));

  const { goals } = await getGoalsWithProgress({ includeCancelled: true });
  const goal = goals.find((g) => g.id === id) ?? null;

  return NextResponse.json({ goal });
};

export const DELETE = async (_req: Request, context: RouteContext) => {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid goal ID." }, { status: 400 });
  }

  const [deleted] = await db
    .delete(learningGoals)
    .where(eq(learningGoals.id, id))
    .returning({ id: learningGoals.id });

  if (!deleted) {
    return NextResponse.json({ error: "Goal not found." }, { status: 404 });
  }

  return NextResponse.json({ deletedId: deleted.id });
};
