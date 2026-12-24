import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { scheduledActivities, studySessions } from "@/db/schema";
import {
  buildPausePatch,
  buildResumePatch,
  buildStopPatch,
  computeElapsedSeconds,
} from "@/lib/domain/timer";
import {
  sessionActionSchema,
  uuidSchema,
  zodErrorMessage,
} from "@/lib/validators";
import { serializeSessions } from "@/lib/queries/sessions";

type RouteContext = { params: Promise<{ id: string }> };

export const PATCH = async (req: Request, context: RouteContext) => {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid session ID." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = sessionActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: zodErrorMessage(parsed.error) },
      { status: 400 },
    );
  }

  const { action, markActivityCompleted } = parsed.data;
  const now = new Date();

  const outcome = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(studySessions)
      .where(eq(studySessions.id, id))
      .limit(1);

    if (!existing) {
      return { error: "Session not found.", status: 404 as const };
    }

    let patch: Partial<typeof studySessions.$inferInsert>;
    try {
      if (action === "pause") {
        patch = buildPausePatch(existing, now);
      } else if (action === "resume") {
        patch = buildResumePatch(existing, now);
      } else if (action === "stop") {
        patch = buildStopPatch(existing, now);
      } else {
        if (existing.status !== "running" && existing.status !== "paused") {
          throw new Error("Session is already closed.");
        }
        const total = computeElapsedSeconds(existing, now);
        patch = {
          status: "cancelled",
          endedAt: now,
          lastResumedAt: null,
          accumulatedSeconds: total,
          durationSeconds: total,
        };
      }
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : "Invalid timer transition.",
        status: 409 as const,
      };
    }

    const [updated] = await tx
      .update(studySessions)
      .set(patch)
      .where(eq(studySessions.id, id))
      .returning();

    // Update linked scheduled activity when closing the session
    if (
      existing.scheduledActivityId &&
      (action === "stop" || action === "cancel")
    ) {
      const nextActivityStatus =
        action === "stop" && markActivityCompleted ? "completed" : "pending";
      const [linked] = await tx
        .select({
          id: scheduledActivities.id,
          status: scheduledActivities.status,
        })
        .from(scheduledActivities)
        .where(eq(scheduledActivities.id, existing.scheduledActivityId))
        .limit(1);

      if (linked && linked.status === "in_progress") {
        await tx
          .update(scheduledActivities)
          .set({ status: nextActivityStatus })
          .where(eq(scheduledActivities.id, linked.id));
      }
    }

    return { updated, status: 200 as const };
  });

  if ("error" in outcome) {
    return NextResponse.json(
      { error: outcome.error },
      { status: outcome.status },
    );
  }

  const [session] = await serializeSessions([outcome.updated], now);
  return NextResponse.json({ session, serverNow: now.toISOString() });
};

export const DELETE = async (_req: Request, context: RouteContext) => {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid session ID." }, { status: 400 });
  }

  const [existing] = await db
    .select({ id: studySessions.id, status: studySessions.status })
    .from(studySessions)
    .where(eq(studySessions.id, id))
    .limit(1);

  if (!existing) {
    return NextResponse.json({ error: "Session not found." }, { status: 404 });
  }
  if (existing.status === "running" || existing.status === "paused") {
    return NextResponse.json(
      { error: "Stop or cancel the active session before deleting it." },
      { status: 409 },
    );
  }

  await db.delete(studySessions).where(eq(studySessions.id, id));
  return NextResponse.json({ deletedId: existing.id });
};
