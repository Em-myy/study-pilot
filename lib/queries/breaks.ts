import { and, asc, desc, eq, gt, inArray, lte, ne } from "drizzle-orm";
import { db } from "@/db";
import {
  breakRequests,
  courseModules,
  courses,
  dailyPlans,
  scheduledActivities,
  scheduleRevisions,
  type ScheduleSnapshotItem,
} from "@/db/schema";
import type {
  ActivityStatus,
  ActivityType,
  BreakStatus,
  Priority,
} from "../format";
import {
  type ExistingScheduledItem,
  type PlannedBlock,
  recalculateForBreak,
  type TimeInterval,
} from "../domain/scheduler";
import { enqueueNotification } from "./notifications";
import { getAppSettings } from "./settings";
import {
  combineDateAndTime,
  deadlineToUtcEndOfDay,
  formatTimeInZone,
} from "../timezone";

export interface BreakRequestDTO {
  id: string;
  dailyPlanId: string;
  planDate: string;
  startTimeIso: string;
  endTimeIso: string;
  startTime: string; // HH:mm in plan timezone
  endTime: string; // HH:mm in plan timezone
  durationMinutes: number;
  reason: string | null;
  status: BreakStatus;
  createdAt: string;
}

export interface PreviewBlockDTO {
  sourceId: string;
  courseId: string | null;
  moduleId: string | null;
  title: string;
  activityType: ActivityType;
  scheduledStart: string;
  scheduledEnd: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  priority: Priority;
  status: ActivityStatus;
}

export interface DeferredBreakItemDTO {
  id: string;
  moduleId: string | null;
  title: string;
  remainingMinutes: number;
  priority: Priority;
  fullyDeferred: boolean;
}

export interface BreakPreviewResult {
  dailyPlanId: string;
  planDate: string;
  timezone: string;
  windowStart: string;
  windowEnd: string;
  requestedBreak: {
    startTime: string;
    endTime: string;
    startIso: string;
    endIso: string;
    reason: string | null;
    durationMinutes: number;
  };
  preserved: PreviewBlockDTO[];
  proposed: PreviewBlockDTO[];
  breaks: PreviewBlockDTO[];
  deferred: DeferredBreakItemDTO[];
  conflictingCount: number;
  previousTotalMinutes: number;
  revisedTotalMinutes: number;
}

export interface RevisionDTO {
  id: string;
  dailyPlanId: string;
  revisionNumber: number;
  changeReason: string;
  previousSchedule: ScheduleSnapshotItem[];
  revisedSchedule: ScheduleSnapshotItem[];
  createdAt: string;
}

export interface BreaksPageData {
  timezone: string;
  selectedDate: string;
  plan: {
    id: string;
    planDate: string;
    availableStartTime: string;
    availableEndTime: string;
    targetDuration: number;
    timezone: string;
    activityCount: number;
  } | null;
  breaks: BreakRequestDTO[];
  revisions: RevisionDTO[];
}

export interface ReconcileBreaksSummary {
  startedBreaks: number;
  completedBreaks: number;
  startedActivities: number;
  completedActivities: number;
}

const CATCHUP_ALERT_WINDOW_MS = 15 * 60_000;

export const reconcileBreakStatuses = async (options?: {
  dailyPlanId?: string;
  now?: Date;
}): Promise<ReconcileBreaksSummary> => {
  const now = options?.now ?? new Date();
  const recentCutoffMs = now.getTime() - CATCHUP_ALERT_WINDOW_MS;
  const planId = options?.dailyPlanId;

  const [
    startedBreakRows,
    completedBreakRows,
    startedActivityRows,
    completedActivityRows,
  ] = await Promise.all([
    db
      .update(breakRequests)
      .set({ status: "active" })
      .where(
        and(
          planId ? eq(breakRequests.dailyPlanId, planId) : undefined,
          inArray(breakRequests.status, ["pending", "approved"]),
          lte(breakRequests.startTime, now),
          gt(breakRequests.endTime, now),
        ),
      )
      .returning({
        id: breakRequests.id,
        dailyPlanId: breakRequests.dailyPlanId,
        startTime: breakRequests.startTime,
        endTime: breakRequests.endTime,
        reason: breakRequests.reason,
      }),
    db
      .update(breakRequests)
      .set({ status: "completed" })
      .where(
        and(
          planId ? eq(breakRequests.dailyPlanId, planId) : undefined,
          inArray(breakRequests.status, ["pending", "approved", "active"]),
          lte(breakRequests.endTime, now),
        ),
      )
      .returning({
        id: breakRequests.id,
        dailyPlanId: breakRequests.dailyPlanId,
        startTime: breakRequests.startTime,
        endTime: breakRequests.endTime,
        reason: breakRequests.reason,
      }),
    db
      .update(scheduledActivities)
      .set({ status: "in_progress" })
      .where(
        and(
          planId ? eq(scheduledActivities.dailyPlanId, planId) : undefined,
          eq(scheduledActivities.activityType, "break"),
          eq(scheduledActivities.status, "pending"),
          lte(scheduledActivities.scheduledStart, now),
          gt(scheduledActivities.scheduledEnd, now),
        ),
      )
      .returning({
        id: scheduledActivities.id,
        dailyPlanId: scheduledActivities.dailyPlanId,
        scheduledStart: scheduledActivities.scheduledStart,
        scheduledEnd: scheduledActivities.scheduledEnd,
        title: scheduledActivities.title,
      }),
    db
      .update(scheduledActivities)
      .set({ status: "completed" })
      .where(
        and(
          planId ? eq(scheduledActivities.dailyPlanId, planId) : undefined,
          eq(scheduledActivities.activityType, "break"),
          inArray(scheduledActivities.status, ["pending", "in_progress"]),
          lte(scheduledActivities.scheduledEnd, now),
        ),
      )
      .returning({
        id: scheduledActivities.id,
        dailyPlanId: scheduledActivities.dailyPlanId,
        scheduledStart: scheduledActivities.scheduledStart,
        scheduledEnd: scheduledActivities.scheduledEnd,
        title: scheduledActivities.title,
      }),
  ]);

  const affectedPlanIds = Array.from(
    new Set([
      ...startedBreakRows.map((r) => r.dailyPlanId),
      ...completedBreakRows.map((r) => r.dailyPlanId),
      ...startedActivityRows.map((r) => r.dailyPlanId),
      ...completedActivityRows.map((r) => r.dailyPlanId),
    ]),
  );

  if (affectedPlanIds.length > 0) {
    const planRows = await db
      .select({ id: dailyPlans.id, timezone: dailyPlans.timezone })
      .from(dailyPlans)
      .where(inArray(dailyPlans.id, affectedPlanIds));
    const tzMap = new Map(planRows.map((p) => [p.id, p.timezone]));

    for (const row of startedBreakRows) {
      const startMs = row.startTime.getTime();
      if (startMs < recentCutoffMs) continue;
      const tz = tzMap.get(row.dailyPlanId) ?? "UTC";
      const label = row.reason ? `"${row.reason}"` : "Scheduled break";
      await enqueueNotification({
        type: "custom",
        title: "Break started",
        body: `${label} runs until ${formatTimeInZone(row.endTime, tz)}.`,
        targetUrl: "/breaks",
        scheduledFor: row.startTime,
        dedupeKey: `plan:${row.dailyPlanId}:break-start:${startMs}`,
      });
    }

    for (const row of completedBreakRows) {
      const endMs = row.endTime.getTime();
      if (endMs < recentCutoffMs) continue;
      const tz = tzMap.get(row.dailyPlanId) ?? "UTC";
      const label = row.reason ? `"${row.reason}"` : "Scheduled break";
      await enqueueNotification({
        type: "break_ending",
        title: "Break is over",
        body: `${label} ended at ${formatTimeInZone(row.endTime, tz)}. Ready to get back on track?`,
        targetUrl: "/tracker",
        scheduledFor: row.endTime,
        dedupeKey: `plan:${row.dailyPlanId}:break-end:${endMs}`,
      });
    }

    for (const row of startedActivityRows) {
      const startMs = row.scheduledStart.getTime();
      if (startMs < recentCutoffMs) continue;
      const tz = tzMap.get(row.dailyPlanId) ?? "UTC";
      await enqueueNotification({
        type: "custom",
        title: "Break started",
        body: `"${row.title}" runs until ${formatTimeInZone(row.scheduledEnd, tz)}.`,
        targetUrl: "/breaks",
        scheduledFor: row.scheduledStart,
        dedupeKey: `plan:${row.dailyPlanId}:break-start:${startMs}`,
      });
    }

    for (const row of completedActivityRows) {
      const endMs = row.scheduledEnd.getTime();
      if (endMs < recentCutoffMs) continue;
      const tz = tzMap.get(row.dailyPlanId) ?? "UTC";
      await enqueueNotification({
        type: "break_ending",
        title: "Break is over",
        body: `"${row.title}" ended at ${formatTimeInZone(row.scheduledEnd, tz)}. Ready to get back on track?`,
        targetUrl: "/tracker",
        scheduledFor: row.scheduledEnd,
        dedupeKey: `plan:${row.dailyPlanId}:break-end:${endMs}`,
      });
    }
  }

  return {
    startedBreaks: startedBreakRows.length,
    completedBreaks: completedBreakRows.length,
    startedActivities: startedActivityRows.length,
    completedActivities: completedActivityRows.length,
  };
};

export const roundUpToMinute = (date: Date): Date => {
  const ms = 60_000;
  return new Date(Math.ceil(date.getTime() / ms) * ms);
};

export const serializeBreakRow = (
  row: typeof breakRequests.$inferSelect,
  planDate: string,
  timeZone: string,
): BreakRequestDTO => {
  return {
    id: row.id,
    dailyPlanId: row.dailyPlanId,
    planDate,
    startTimeIso: row.startTime.toISOString(),
    endTimeIso: row.endTime.toISOString(),
    startTime: formatTimeInZone(row.startTime, timeZone),
    endTime: formatTimeInZone(row.endTime, timeZone),
    durationMinutes: Math.max(
      0,
      Math.round((row.endTime.getTime() - row.startTime.getTime()) / 60_000),
    ),
    reason: row.reason,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
};

const durationMinutes = (start: Date, end: Date): number => {
  return Math.max(0, Math.round((end.getTime() - start.getTime()) / 60_000));
};

const toPreviewBlockFromExisting = (
  item: ExistingScheduledItem,
  timeZone: string,
): PreviewBlockDTO => {
  return {
    sourceId: item.id,
    courseId: item.courseId,
    moduleId: item.moduleId,
    title: item.title,
    activityType: item.activityType,
    scheduledStart: item.scheduledStart.toISOString(),
    scheduledEnd: item.scheduledEnd.toISOString(),
    startTime: formatTimeInZone(item.scheduledStart, timeZone),
    endTime: formatTimeInZone(item.scheduledEnd, timeZone),
    durationMinutes: durationMinutes(item.scheduledStart, item.scheduledEnd),
    priority: item.priority,
    status: item.status,
  };
};

const toPreviewBlockFromPlanned = (
  block: PlannedBlock,
  timeZone: string,
): PreviewBlockDTO => {
  return {
    sourceId: block.sourceId,
    courseId: block.courseId,
    moduleId: block.moduleId,
    title: block.title,
    activityType: block.activityType,
    scheduledStart: block.scheduledStart.toISOString(),
    scheduledEnd: block.scheduledEnd.toISOString(),
    startTime: formatTimeInZone(block.scheduledStart, timeZone),
    endTime: formatTimeInZone(block.scheduledEnd, timeZone),
    durationMinutes: durationMinutes(block.scheduledStart, block.scheduledEnd),
    priority: block.priority,
    status: block.status,
  };
};

type TxOrDb = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export const computeBreakReschedule = async (
  client: TxOrDb,
  params: {
    planDate: string;
    startTime: string;
    endTime: string;
    reason: string | null;
    breakRequestId?: string | null;
    now?: Date;
  },
): Promise<
  | { error: string; status: 400 | 404 }
  | {
      preview: BreakPreviewResult;
      plan: typeof dailyPlans.$inferSelect;
      existingActivities: Array<typeof scheduledActivities.$inferSelect>;
      keptBreakActivityIds: Set<string>;
      preservedStudyIds: Set<string>;
      postponedRowIds: Set<string>;
      fullyDeferredRows: Array<typeof scheduledActivities.$inferSelect>;
      rawBreakStart: Date;
      rawBreakEnd: Date;
      proposedBlocks: PlannedBlock[];
      breakBlocks: PlannedBlock[];
    }
> => {
  const [plan] = await client
    .select()
    .from(dailyPlans)
    .where(eq(dailyPlans.planDate, params.planDate))
    .limit(1);

  if (!plan) {
    return {
      error: `No daily plan exists for ${params.planDate}. Generate one in Planner first.`,
      status: 404,
    };
  }

  const timeZone = plan.timezone;
  const windowStart = combineDateAndTime(
    plan.planDate,
    plan.availableStartTime,
    timeZone,
  );
  const windowEnd = combineDateAndTime(
    plan.planDate,
    plan.availableEndTime,
    timeZone,
  );
  const rawBreakStart = combineDateAndTime(
    plan.planDate,
    params.startTime,
    timeZone,
  );
  const rawBreakEnd = combineDateAndTime(
    plan.planDate,
    params.endTime,
    timeZone,
  );

  if (rawBreakEnd <= rawBreakStart) {
    return { error: "Break end time must be after start time.", status: 400 };
  }
  if (rawBreakEnd <= windowStart || rawBreakStart >= windowEnd) {
    return {
      error: `Break must overlap your study window (${plan.availableStartTime.slice(0, 5)}–${plan.availableEndTime.slice(0, 5)}).`,
      status: 400,
    };
  }

  const [settings, existingActivities, otherApprovedBreaks] = await Promise.all(
    [
      getAppSettings(),
      client
        .select()
        .from(scheduledActivities)
        .where(eq(scheduledActivities.dailyPlanId, plan.id))
        .orderBy(asc(scheduledActivities.scheduledStart)),
      client
        .select()
        .from(breakRequests)
        .where(
          and(
            eq(breakRequests.dailyPlanId, plan.id),
            inArray(breakRequests.status, ["approved", "active"]),
            params.breakRequestId
              ? ne(breakRequests.id, params.breakRequestId)
              : undefined,
          ),
        ),
    ],
  );

  const courseIds = Array.from(
    new Set(
      existingActivities
        .map((a) => a.courseId)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const courseRows =
    courseIds.length > 0
      ? await client
          .select({ id: courses.id, deadline: courses.deadline })
          .from(courses)
          .where(inArray(courses.id, courseIds))
      : [];
  const moduleIds = Array.from(
    new Set(
      existingActivities
        .map((a) => a.moduleId)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  const moduleRows =
    moduleIds.length > 0
      ? await client
          .select({
            id: courseModules.id,
            orderIndex: courseModules.orderIndex,
          })
          .from(courseModules)
          .where(inArray(courseModules.id, moduleIds))
      : [];

  const moduleOrderMap = new Map(moduleRows.map((m) => [m.id, m.orderIndex]));

  const deadlineMap = new Map(
    courseRows.map((c) => [c.id, deadlineToUtcEndOfDay(c.deadline, timeZone)]),
  );

  // Keep manually postponed rows untouched so they don't re-enter today's slots
  const postponedRows = existingActivities.filter(
    (a) => a.status === "postponed",
  );
  const postponedRowIds = new Set(postponedRows.map((a) => a.id));

  // Protect existing approved breaks (except the one currently being edited)
  const keptApprovedKeys = new Set(
    otherApprovedBreaks.map(
      (b) => `${b.startTime.toISOString()}_${b.endTime.toISOString()}`,
    ),
  );
  const anchorNow = roundUpToMinute(params.now ?? new Date());
  const anchorStart = anchorNow > windowStart ? anchorNow : windowStart;

  const keptBreakActivityIds = new Set<string>();
  const keptBreakIntervals: TimeInterval[] = otherApprovedBreaks.map((b) => ({
    start: b.startTime,
    end: b.endTime,
  }));

  for (const row of existingActivities) {
    if (row.activityType !== "break") continue;
    const key = `${row.scheduledStart.toISOString()}_${row.scheduledEnd.toISOString()}`;
    const isLocked = row.status !== "pending";
    const isEarlier =
      row.scheduledEnd <= rawBreakStart && row.scheduledEnd <= anchorStart;
    if (isLocked || keptApprovedKeys.has(key) || isEarlier) {
      keptBreakActivityIds.add(row.id);
      if (row.status !== "skipped" && row.status !== "postponed") {
        keptBreakIntervals.push({
          start: row.scheduledStart,
          end: row.scheduledEnd,
        });
      }
    }
  }

  const schedulableCurrent: ExistingScheduledItem[] = existingActivities
    .filter((a) => a.status !== "postponed" && a.activityType !== "break")
    .map((a) => ({
      id: a.id,
      courseId: a.courseId,
      moduleId: a.moduleId,
      title: a.title,
      activityType: a.activityType,
      scheduledStart: a.scheduledStart,
      scheduledEnd: a.scheduledEnd,
      priority: a.priority,
      deadline: a.courseId ? (deadlineMap.get(a.courseId) ?? null) : null,
      postponedCount: a.postponedCount,
      status: a.status,
      orderIndex: a.moduleId
        ? (moduleOrderMap.get(a.moduleId) ?? undefined)
        : undefined,
    }));

  const res = recalculateForBreak({
    currentSchedule: schedulableCurrent,
    breakRequest: {
      start: rawBreakStart,
      end: rawBreakEnd,
      reason: params.reason ?? undefined,
    },
    existingBreaks: keptBreakIntervals,
    windowStart,
    windowEnd,
    dailyTargetMinutes: plan.targetDuration,
    focusBlockMinutes: settings.focusBlockDuration,
    defaultBreakMinutes: settings.defaultBreakDuration,
    now: anchorNow,
  });

  const preservedStudyIds = new Set(res.preserved.map((item) => item.id));
  const proposedSourceIds = new Set(res.proposed.map((item) => item.sourceId));

  const activityById = new Map(existingActivities.map((a) => [a.id, a]));
  const deferredItems: DeferredBreakItemDTO[] = res.deferred.map((d) => ({
    id: d.id,
    moduleId: d.moduleId,
    title: d.title,
    remainingMinutes: d.remainingMinutes,
    priority: d.priority,
    fullyDeferred: !proposedSourceIds.has(d.id),
  }));

  const fullyDeferredRows = deferredItems
    .filter((d) => d.fullyDeferred)
    .map((d) => activityById.get(d.id))
    .filter((row): row is typeof scheduledActivities.$inferSelect =>
      Boolean(row),
    );

  const conflictingCount = schedulableCurrent.filter(
    (item) => !preservedStudyIds.has(item.id),
  ).length;

  return {
    preview: {
      dailyPlanId: plan.id,
      planDate: plan.planDate,
      timezone: timeZone,
      windowStart: formatTimeInZone(windowStart, timeZone),
      windowEnd: formatTimeInZone(windowEnd, timeZone),
      requestedBreak: {
        startTime: params.startTime.slice(0, 5),
        endTime: params.endTime.slice(0, 5),
        startIso: rawBreakStart.toISOString(),
        endIso: rawBreakEnd.toISOString(),
        reason: params.reason,
        durationMinutes: durationMinutes(rawBreakStart, rawBreakEnd),
      },
      preserved: res.preserved.map((item) =>
        toPreviewBlockFromExisting(item, timeZone),
      ),
      proposed: res.proposed.map((block) =>
        toPreviewBlockFromPlanned(block, timeZone),
      ),
      breaks: res.breaks.map((block) =>
        toPreviewBlockFromPlanned(block, timeZone),
      ),
      deferred: deferredItems,
      conflictingCount,
      previousTotalMinutes: res.previousTotalMinutes,
      revisedTotalMinutes: res.revisedTotalMinutes,
    },
    plan,
    existingActivities,
    keptBreakActivityIds,
    preservedStudyIds,
    postponedRowIds,
    fullyDeferredRows,
    rawBreakStart,
    rawBreakEnd,
    proposedBlocks: res.proposed,
    breakBlocks: res.breaks,
  };
};

export const getBreaksPageData = async (
  selectedDate: string,
): Promise<BreaksPageData> => {
  // Keep break statuses aligned with the clock even when no cron ran recently
  await reconcileBreakStatuses();

  const settings = await getAppSettings();

  const [plan] = await db
    .select()
    .from(dailyPlans)
    .where(eq(dailyPlans.planDate, selectedDate))
    .limit(1);

  const [allBreaks, planActivityRows, revisionRows] = await Promise.all([
    db
      .select({
        brk: breakRequests,
        planDate: dailyPlans.planDate,
        timezone: dailyPlans.timezone,
      })
      .from(breakRequests)
      .innerJoin(dailyPlans, eq(breakRequests.dailyPlanId, dailyPlans.id))
      .orderBy(desc(breakRequests.startTime))
      .limit(40),
    plan
      ? db
          .select({ id: scheduledActivities.id })
          .from(scheduledActivities)
          .where(eq(scheduledActivities.dailyPlanId, plan.id))
      : Promise.resolve([]),
    plan
      ? db
          .select()
          .from(scheduleRevisions)
          .where(eq(scheduleRevisions.dailyPlanId, plan.id))
          .orderBy(desc(scheduleRevisions.revisionNumber))
      : Promise.resolve([]),
  ]);

  return {
    timezone: plan?.timezone ?? settings.timezone,
    selectedDate,
    plan: plan
      ? {
          id: plan.id,
          planDate: plan.planDate,
          availableStartTime: plan.availableStartTime,
          availableEndTime: plan.availableEndTime,
          targetDuration: plan.targetDuration,
          timezone: plan.timezone,
          activityCount: planActivityRows.length,
        }
      : null,
    breaks: allBreaks.map((row) =>
      serializeBreakRow(row.brk, row.planDate, row.timezone),
    ),
    revisions: revisionRows.map((r) => ({
      id: r.id,
      dailyPlanId: r.dailyPlanId,
      revisionNumber: r.revisionNumber,
      changeReason: r.changeReason,
      previousSchedule: r.previousSchedule,
      revisedSchedule: r.revisedSchedule,
      createdAt: r.createdAt.toISOString(),
    })),
  };
};
