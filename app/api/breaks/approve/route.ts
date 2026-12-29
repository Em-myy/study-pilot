import { eq, inArray, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  breakRequests,
  courseModules,
  dailyPlans,
  scheduledActivities,
  scheduleRevisions,
} from "@/db/schema";
import { breakRescheduleSchema, zodErrorMessage } from "@/lib/validators";
import {
  computeBreakReschedule,
  serializeBreakRow,
} from "@/lib/queries/breaks";
import { toSnapshotItem } from "@/lib/queries/planner";
import { syncPlanNotifications } from "@/lib/queries/notifications";

export const POST = async (req: Request) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = breakRescheduleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: zodErrorMessage(parsed.error) },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const now = new Date();

  const outcome = await db.transaction(async (tx) => {
    const computed = await computeBreakReschedule(tx, {
      planDate: input.planDate,
      startTime: input.startTime,
      endTime: input.endTime,
      reason: input.reason ?? null,
      breakRequestId: input.breakRequestId ?? null,
      now,
    });

    if ("error" in computed) {
      return computed;
    }

    const {
      preview,
      plan,
      existingActivities,
      keptBreakActivityIds,
      preservedStudyIds,
      postponedRowIds,
      fullyDeferredRows,
      rawBreakStart,
      rawBreakEnd,
      proposedBlocks,
      breakBlocks,
    } = computed;

    const fullyDeferredIds = new Set(fullyDeferredRows.map((r) => r.id));

    const initialBreakStatus =
      rawBreakEnd <= now
        ? ("completed" as const)
        : rawBreakStart <= now
          ? ("active" as const)
          : ("approved" as const);

    // Upsert/update the break request record with clock-accurate status
    let savedBreak: typeof breakRequests.$inferSelect;
    if (input.breakRequestId) {
      const [updated] = await tx
        .update(breakRequests)
        .set({
          startTime: rawBreakStart,
          endTime: rawBreakEnd,
          reason: input.reason || null,
          status: initialBreakStatus,
        })
        .where(eq(breakRequests.id, input.breakRequestId))
        .returning();
      if (!updated) {
        return {
          error: "Break request to update was not found.",
          status: 404 as const,
        };
      }
      savedBreak = updated;
    } else {
      const [insertedBreak] = await tx
        .insert(breakRequests)
        .values({
          dailyPlanId: plan.id,
          startTime: rawBreakStart,
          endTime: rawBreakEnd,
          reason: input.reason || null,
          status: initialBreakStatus,
        })
        .returning();
      savedBreak = insertedBreak;
    }

    // Preserve locked/earlier study blocks, kept breaks, manually postponed rows, and fully deferred rows
    const idsToDelete = existingActivities
      .filter((row) => {
        if (postponedRowIds.has(row.id)) return false;
        if (preservedStudyIds.has(row.id)) return false;
        if (keptBreakActivityIds.has(row.id)) return false;
        if (fullyDeferredIds.has(row.id)) return false;
        return true;
      })
      .map((row) => row.id);

    if (idsToDelete.length > 0) {
      await tx
        .delete(scheduledActivities)
        .where(inArray(scheduledActivities.id, idsToDelete));
    }

    // Mark fully deferred blocks as postponed & boost priority via postponedCount
    if (fullyDeferredRows.length > 0) {
      await tx
        .update(scheduledActivities)
        .set({
          status: "postponed",
          postponedCount: sql`${scheduledActivities.postponedCount} + 1`,
        })
        .where(inArray(scheduledActivities.id, Array.from(fullyDeferredIds)));

      const deferredModuleIds = Array.from(
        new Set(
          fullyDeferredRows
            .map((r) => r.moduleId)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      if (deferredModuleIds.length > 0) {
        await tx
          .update(courseModules)
          .set({
            postponedCount: sql`${courseModules.postponedCount} + 1`,
          })
          .where(inArray(courseModules.id, deferredModuleIds));
      }
    }

    // Insert recalculated study blocks + requested/auto break blocks
    const rowsToInsert = [...proposedBlocks, ...breakBlocks]
      .sort((a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime())
      .map((block) => ({
        dailyPlanId: plan.id,
        courseId: block.courseId,
        moduleId: block.moduleId,
        title: block.title,
        activityType: block.activityType,
        scheduledStart: block.scheduledStart,
        scheduledEnd: block.scheduledEnd,
        priority: block.priority,
        postponedCount: 0,
        status:
          block.activityType === "break"
            ? block.scheduledEnd <= now
              ? ("completed" as const)
              : block.scheduledStart <= now
                ? ("in_progress" as const)
                : ("pending" as const)
            : ("pending" as const),
      }));

    if (rowsToInsert.length > 0) {
      await tx.insert(scheduledActivities).values(rowsToInsert);
    }

    // Re-read final rows to store exact snapshot in schedule_revisions
    const revisedRows = await tx
      .select()
      .from(scheduledActivities)
      .where(eq(scheduledActivities.dailyPlanId, plan.id));
    revisedRows.sort(
      (a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime(),
    );

    const [{ maxRev }] = await tx
      .select({
        maxRev: sql<number>`coalesce(max(${scheduleRevisions.revisionNumber}), 0)::int`,
      })
      .from(scheduleRevisions)
      .where(eq(scheduleRevisions.dailyPlanId, plan.id));

    const revisionNumber = Number(maxRev) + 1;
    const reasonLabel = input.reason?.trim()
      ? `Break ${preview.requestedBreak.startTime}–${preview.requestedBreak.endTime} (${input.reason.trim()})`
      : `Break ${preview.requestedBreak.startTime}–${preview.requestedBreak.endTime}`;
    const deferredSuffix =
      preview.deferred.length > 0
        ? ` · ${preview.deferred.length} deferred`
        : "";

    await tx.insert(scheduleRevisions).values({
      dailyPlanId: plan.id,
      revisionNumber,
      changeReason: `${input.breakRequestId ? "Updated" : "Added"} ${reasonLabel}${deferredSuffix}`,
      previousSchedule: existingActivities.map(toSnapshotItem),
      revisedSchedule: revisedRows.map(toSnapshotItem),
    });

    await tx
      .update(dailyPlans)
      .set({ status: "active" })
      .where(eq(dailyPlans.id, plan.id));

    return {
      status: 200 as const,
      dailyPlanId: plan.id,
      revisionNumber,
      breakRequest: serializeBreakRow(savedBreak, plan.planDate, plan.timezone),
      deferred: preview.deferred,
      revisedTotalMinutes: preview.revisedTotalMinutes,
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
    console.error("Failed to sync break notifications:", err);
  }

  return NextResponse.json(outcome);
};
