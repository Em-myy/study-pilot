import { eq } from "drizzle-orm";
import { connection, NextResponse } from "next/server";
import { db } from "@/db";
import { courses, learningGoals } from "@/db/schema";
import { formatGoalDisplayName } from "@/lib/format";
import { getGoalsPageData, getGoalsWithProgress } from "@/lib/queries/goals";
import { getAppSettings } from "@/lib/queries/settings";
import { getTodayInTimeZone } from "@/lib/timezone";
import { createGoalSchema, zodErrorMessage } from "@/lib/validators";
import { addDaysToDateKey, getRangeBounds } from "@/lib/domain/analytics-math";

export const GET = async () => {
  await connection();
  const data = await getGoalsPageData();
  return NextResponse.json(data);
};

export const POST = async (req: Request) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = createGoalSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: zodErrorMessage(parsed.error) },
      { status: 400 },
    );
  }

  const input = parsed.data;
  let courseName: string | null = null;
  if (input.courseId) {
    const [course] = await db
      .select({ id: courses.id, name: courses.name })
      .from(courses)
      .where(eq(courses.id, input.courseId))
      .limit(1);
    if (!course) {
      return NextResponse.json(
        { error: "Selected course not found." },
        { status: 404 },
      );
    }
    courseName = course.name;
  }

  const settings = await getAppSettings();
  const startDate = input.startDate ?? getTodayInTimeZone(settings.timezone);
  const endDate =
    input.endDate ??
    (input.goalType === "daily"
      ? startDate
      : input.goalType === "weekly"
        ? getRangeBounds("weekly", startDate).endDate
        : addDaysToDateKey(startDate, 30));

  if (endDate < startDate) {
    return NextResponse.json(
      { error: "End date must be on or after start date." },
      { status: 400 },
    );
  }

  const title = formatGoalDisplayName(input.goalType, courseName);

  const [created] = await db
    .insert(learningGoals)
    .values({
      title,
      courseId: input.courseId ?? null,
      goalType: input.goalType,
      targetDuration: input.targetDuration,
      startDate,
      endDate,
      status: input.status,
    })
    .returning({ id: learningGoals.id });

  const { goals } = await getGoalsWithProgress({ includeCancelled: true });
  const goal = goals.find((g) => g.id === created.id) ?? null;

  return NextResponse.json({ goal }, { status: 201 });
};
