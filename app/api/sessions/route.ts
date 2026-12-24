import { desc, eq } from "drizzle-orm";
import { connection, NextResponse } from "next/server";
import { db } from "@/db";
import { courses, scheduledActivities, studySessions } from "@/db/schema";
import { startSessionSchema, zodErrorMessage } from "@/lib/validators";
import { isPgUniqueViolation, serializeSessions } from "@/lib/queries/sessions";

export const GET = async () => {
  await connection();
  const now = new Date();
  const rows = await db
    .select()
    .from(studySessions)
    .orderBy(desc(studySessions.startedAt))
    .limit(40);

  const sessions = await serializeSessions(rows, now);
  return NextResponse.json({ sessions, serverNow: now.toISOString() });
};

export const POST = async (req: Request) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = startSessionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: zodErrorMessage(parsed.error) },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const now = new Date();

  try {
    const result = await db.transaction(async (tx) => {
      let resolvedCourseId = input.courseId ?? null;

      if (input.scheduledActivityId) {
        const [activity] = await tx
          .select()
          .from(scheduledActivities)
          .where(eq(scheduledActivities.id, input.scheduledActivityId))
          .limit(1);

        if (!activity) {
          return {
            error: "Scheduled activity not found.",
            status: 404 as const,
          };
        }
        if (activity.activityType === "break") {
          return {
            error: "Cannot start a study session on a break block.",
            status: 400 as const,
          };
        }
        if (!resolvedCourseId && activity.courseId) {
          resolvedCourseId = activity.courseId;
        }
        if (activity.status === "pending") {
          await tx
            .update(scheduledActivities)
            .set({ status: "in_progress" })
            .where(eq(scheduledActivities.id, activity.id));
        }
      }

      if (resolvedCourseId) {
        const [course] = await tx
          .select({ id: courses.id })
          .from(courses)
          .where(eq(courses.id, resolvedCourseId))
          .limit(1);
        if (!course) {
          return { error: "Course not found.", status: 404 as const };
        }
      }

      const [created] = await tx
        .insert(studySessions)
        .values({
          scheduledActivityId: input.scheduledActivityId ?? null,
          courseId: resolvedCourseId,
          activityType: input.activityType,
          startedAt: now,
          lastResumedAt: now,
          endedAt: null,
          durationSeconds: 0,
          accumulatedSeconds: 0,
          status: "running",
        })
        .returning();

      return { created, status: 201 as const };
    });

    if ("error" in result) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status },
      );
    }

    const [session] = await serializeSessions([result.created], now);
    return NextResponse.json(
      { session, serverNow: now.toISOString() },
      { status: 201 },
    );
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      return NextResponse.json(
        {
          error:
            "Another study session is already running or paused (possibly from another device). Stop or resume it first.",
          code: "SESSION_ALREADY_OPEN",
        },
        { status: 409 },
      );
    }
    throw err;
  }
};
