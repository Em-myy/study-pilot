import type { ActivityStatus, ActivityType, Priority } from "../format";

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;
const MIN_SLICE_MINUTES = 15;

export interface TimeInterval {
  start: Date;
  end: Date;
}

export interface SchedulableActivity {
  id: string;
  courseId: string | null;
  moduleId: string | null;
  title: string;
  activityType: ActivityType;
  remainingMinutes: number;
  priority: Priority;
  deadline: Date | null;
  postponedCount: number;
  orderIndex?: number;
}

export interface ExistingScheduledItem {
  id: string;
  courseId: string | null;
  moduleId: string | null;
  title: string;
  activityType: ActivityType;
  scheduledStart: Date;
  scheduledEnd: Date;
  priority: Priority;
  deadline: Date | null;
  postponedCount: number;
  status: ActivityStatus;
  orderIndex?: number;
}

export interface PlannedBlock {
  sourceId: string;
  courseId: string | null;
  moduleId: string | null;
  title: string;
  activityType: ActivityType;
  scheduledStart: Date;
  scheduledEnd: Date;
  priority: Priority;
  status: ActivityStatus;
}

export interface DeferredItem {
  id: string;
  moduleId: string | null;
  title: string;
  remainingMinutes: number;
  priority: Priority;
}

export interface GenerateDailyScheduleInput {
  windowStart: Date;
  windowEnd: Date;
  dailyTargetMinutes: number;
  focusBlockMinutes: number;
  defaultBreakMinutes: number;
  activities: SchedulableActivity[];
  blockedIntervals?: TimeInterval[];
  now?: Date;
}

export interface ScheduleResult {
  activities: PlannedBlock[];
  breaks: PlannedBlock[];
  deferred: SchedulableActivity[];
  totalScheduledMinutes: number;
}

export interface BreakRequestInput {
  start: Date;
  end: Date;
  reason?: string;
}

export interface RecalculateForBreakInput {
  currentSchedule: ExistingScheduledItem[];
  breakRequest: BreakRequestInput;
  existingBreaks: TimeInterval[];
  windowStart: Date;
  windowEnd: Date;
  dailyTargetMinutes: number;
  focusBlockMinutes: number;
  defaultBreakMinutes: number;
  now?: Date;
}

export interface RecalculateForBreakResult {
  preserved: ExistingScheduledItem[];
  proposed: PlannedBlock[];
  breaks: PlannedBlock[];
  deferred: DeferredItem[];
  previousTotalMinutes: number;
  revisedTotalMinutes: number;
}

interface PackableSource {
  id: string;
  courseId: string | null;
  moduleId: string | null;
  title: string;
  activityType: ActivityType;
  priority: Priority;
}

interface PriorityScoringInput {
  priority: Priority;
  postponedCount: number;
  deadline: Date | null;
}

const PRIORITY_WEIGHT: Record<Priority, number> = {
  critical: 400,
  high: 300,
  medium: 200,
  low: 100,
};

const durationMs = (start: Date, end: Date): number => {
  return Math.max(0, end.getTime() - start.getTime());
};

const intervalsOverlap = (a: TimeInterval, b: TimeInterval): boolean => {
  return (
    a.start.getTime() < b.end.getTime() && a.end.getTime() > b.start.getTime()
  );
};

const mergeIntervals = (intervals: TimeInterval[]): TimeInterval[] => {
  const valid = intervals
    .filter((i) => i.end.getTime() > i.start.getTime())
    .sort((a, b) => a.start.getTime() - b.start.getTime());

  if (valid.length === 0) return [];

  const merged: TimeInterval[] = [
    { start: new Date(valid[0].start), end: new Date(valid[0].end) },
  ];

  for (let i = 1; i < valid.length; i += 1) {
    const current = valid[i];
    const last = merged[merged.length - 1];
    if (current.start.getTime() <= last.end.getTime()) {
      if (current.end.getTime() > last.end.getTime()) {
        last.end = new Date(current.end);
      }
    } else {
      merged.push({
        start: new Date(current.start),
        end: new Date(current.end),
      });
    }
  }

  return merged;
};

const subtractIntervals = (
  rangeStart: Date,
  rangeEnd: Date,
  blocked: TimeInterval[],
): TimeInterval[] => {
  const startMs = rangeStart.getTime();
  const endMs = rangeEnd.getTime();
  if (endMs <= startMs) return [];

  const mergedBlocked = mergeIntervals(blocked);
  const free: TimeInterval[] = [];
  let cursor = startMs;

  for (const block of mergedBlocked) {
    const bStart = Math.max(startMs, block.start.getTime());
    const bEnd = Math.min(endMs, block.end.getTime());
    if (bEnd <= bStart) continue;

    if (bStart > cursor) {
      free.push({ start: new Date(cursor), end: new Date(bStart) });
    }
    if (bEnd > cursor) {
      cursor = bEnd;
    }
  }

  if (cursor < endMs) {
    free.push({ start: new Date(cursor), end: new Date(endMs) });
  }

  return free;
};

const computePriorityScore = (
  item: PriorityScoringInput,
  referenceDate: Date,
): number => {
  let score = PRIORITY_WEIGHT[item.priority] ?? PRIORITY_WEIGHT.medium;
  score += Math.min(200, Math.max(0, item.postponedCount) * 40);

  if (item.deadline) {
    const daysLeft =
      (item.deadline.getTime() - referenceDate.getTime()) / MS_PER_DAY;
    if (daysLeft <= 0) score += 250;
    else if (daysLeft <= 2) score += 180;
    else if (daysLeft <= 7) score += 90;
    else if (daysLeft <= 14) score += 30;
  }

  return score;
};

const packQueueIntoSlots = <T extends PackableSource>(params: {
  freeSlots: TimeInterval[];
  initialQueue: Array<{ source: T; remainingMs: number }>;
  focusBlockMinutes: number;
  defaultBreakMinutes: number;
  budgetMs?: number;
}): {
  proposed: PlannedBlock[];
  autoBreaks: PlannedBlock[];
  remaining: Array<{ source: T; remainingMs: number }>;
} => {
  const focusMs =
    Math.max(MIN_SLICE_MINUTES, Math.floor(params.focusBlockMinutes || 50)) *
    MS_PER_MINUTE;
  const autoBreakMs =
    Math.max(0, Math.floor(params.defaultBreakMinutes || 0)) * MS_PER_MINUTE;
  const minSliceMs = MIN_SLICE_MINUTES * MS_PER_MINUTE;

  const queue = params.initialQueue.filter((entry) => entry.remainingMs > 0);
  const proposed: PlannedBlock[] = [];
  const autoBreaks: PlannedBlock[] = [];

  let budgetRemainingMs =
    params.budgetMs === undefined
      ? Number.POSITIVE_INFINITY
      : Math.max(0, params.budgetMs);
  let budgetExhausted = false;

  for (const slot of params.freeSlots) {
    let cursor = slot.start.getTime();
    const slotEnd = slot.end.getTime();

    while (queue.length > 0 && slotEnd - cursor > 0) {
      const current = queue[0];
      if (current.remainingMs < 30_000) {
        queue.shift();
        continue;
      }

      if (budgetRemainingMs < 30_000) {
        budgetExhausted = true;
        break;
      }

      const targetMs = Math.min(current.remainingMs, focusMs);
      const desiredMs = Math.min(targetMs, budgetRemainingMs);

      // Stop if the remaining daily target budget would only allow a tiny stub
      if (desiredMs < current.remainingMs && desiredMs < minSliceMs) {
        budgetExhausted = true;
        break;
      }

      const chunkMs = Math.min(slotEnd - cursor, desiredMs);

      // Move to the next slot if this gap is too narrow to be worth splitting
      if (chunkMs < current.remainingMs && chunkMs < minSliceMs) {
        break;
      }

      proposed.push({
        sourceId: current.source.id,
        courseId: current.source.courseId,
        moduleId: current.source.moduleId,
        title: current.source.title,
        activityType: current.source.activityType,
        scheduledStart: new Date(cursor),
        scheduledEnd: new Date(cursor + chunkMs),
        priority: current.source.priority,
        status: "pending",
      });

      cursor += chunkMs;
      current.remainingMs -= chunkMs;
      budgetRemainingMs -= chunkMs;

      if (current.remainingMs < 30_000) {
        queue.shift();
      }

      // Insert a short auto-break only if another study block follows within slot & budget
      if (
        autoBreakMs > 0 &&
        queue.length > 0 &&
        budgetRemainingMs >= Math.min(queue[0].remainingMs, minSliceMs) &&
        slotEnd - cursor >= autoBreakMs + minSliceMs
      ) {
        autoBreaks.push({
          sourceId: `break-auto-${cursor}`,
          courseId: null,
          moduleId: null,
          title: "Short Break",
          activityType: "break",
          scheduledStart: new Date(cursor),
          scheduledEnd: new Date(cursor + autoBreakMs),
          priority: "low",
          status: "pending",
        });
        cursor += autoBreakMs;
      }
    }

    if (queue.length === 0 || budgetExhausted) break;
  }

  return {
    proposed,
    autoBreaks,
    remaining: queue.filter((entry) => entry.remainingMs >= 30_000),
  };
};

/**
 * Phase 3: Allocates prioritized unfinished activities into free time slots
 * inside [max(windowStart, now), windowEnd], capped by dailyTargetMinutes.
 */
export const generateDailySchedule = (
  input: GenerateDailyScheduleInput,
): ScheduleResult => {
  const {
    windowStart,
    windowEnd,
    dailyTargetMinutes,
    focusBlockMinutes,
    defaultBreakMinutes,
    activities,
    blockedIntervals = [],
    now,
  } = input;

  const eligible = activities.filter((a) => a.remainingMinutes > 0);
  const winStartMs = windowStart.getTime();
  const winEndMs = windowEnd.getTime();
  const anchorMs = Math.max(winStartMs, now ? now.getTime() : winStartMs);

  const sorted = [...eligible].sort((a, b) => {
    const scoreDiff =
      computePriorityScore(b, windowStart) -
      computePriorityScore(a, windowStart);
    if (scoreDiff !== 0) return scoreDiff;

    const aDeadline = a.deadline?.getTime() ?? Number.POSITIVE_INFINITY;
    const bDeadline = b.deadline?.getTime() ?? Number.POSITIVE_INFINITY;
    if (aDeadline !== bDeadline) return aDeadline - bDeadline;

    const orderDiff =
      (a.orderIndex ?? Number.MAX_SAFE_INTEGER) -
      (b.orderIndex ?? Number.MAX_SAFE_INTEGER);
    if (orderDiff !== 0) return orderDiff;

    return a.title.localeCompare(b.title);
  });

  if (anchorMs >= winEndMs) {
    return {
      activities: [],
      breaks: [],
      deferred: sorted,
      totalScheduledMinutes: 0,
    };
  }

  const freeSlots = subtractIntervals(
    new Date(anchorMs),
    windowEnd,
    blockedIntervals,
  );

  const { proposed, autoBreaks, remaining } = packQueueIntoSlots({
    freeSlots,
    initialQueue: sorted.map((source) => ({
      source,
      remainingMs: source.remainingMinutes * MS_PER_MINUTE,
    })),
    focusBlockMinutes,
    defaultBreakMinutes,
    budgetMs: Math.max(0, Math.floor(dailyTargetMinutes)) * MS_PER_MINUTE,
  });

  const deferred: SchedulableActivity[] = remaining.map((entry) => ({
    ...entry.source,
    remainingMinutes: Math.max(
      1,
      Math.round(entry.remainingMs / MS_PER_MINUTE),
    ),
  }));

  const totalScheduledMinutes = Math.round(
    proposed.reduce(
      (sum, block) =>
        sum + durationMs(block.scheduledStart, block.scheduledEnd),
      0,
    ) / MS_PER_MINUTE,
  );

  return {
    activities: proposed,
    breaks: autoBreaks,
    deferred,
    totalScheduledMinutes,
  };
};

/**
 * Phase 4: Preserves locked/non-overlapping blocks and repacks affected pending
 * blocks around a requested break without pushing past windowEnd.
 */
export const recalculateForBreak = (
  input: RecalculateForBreakInput,
): RecalculateForBreakResult => {
  const {
    currentSchedule,
    breakRequest,
    existingBreaks,
    windowStart,
    windowEnd,
    focusBlockMinutes,
    defaultBreakMinutes,
    now,
  } = input;

  const winStartMs = windowStart.getTime();
  const winEndMs = windowEnd.getTime();
  const anchorMs = Math.max(winStartMs, now ? now.getTime() : winStartMs);

  const reqStartMs = Math.max(winStartMs, breakRequest.start.getTime());
  const reqEndMs = Math.min(winEndMs, breakRequest.end.getTime());

  const breaks: PlannedBlock[] = [];
  const blocked: TimeInterval[] = existingBreaks.map((b) => ({
    start: new Date(b.start),
    end: new Date(b.end),
  }));

  let requestedBreakInterval: TimeInterval | null = null;
  if (reqEndMs > reqStartMs) {
    requestedBreakInterval = {
      start: new Date(reqStartMs),
      end: new Date(reqEndMs),
    };
    blocked.push(requestedBreakInterval);
    breaks.push({
      sourceId: `break-req-${reqStartMs}`,
      courseId: null,
      moduleId: null,
      title: breakRequest.reason?.trim()
        ? `Break: ${breakRequest.reason.trim()}`
        : "Scheduled Break",
      activityType: "break",
      scheduledStart: new Date(reqStartMs),
      scheduledEnd: new Date(reqEndMs),
      priority: "medium",
      status: "pending",
    });
  }

  const allBreakIntervals = mergeIntervals(blocked);
  const preserved: ExistingScheduledItem[] = [];
  const toReschedule: ExistingScheduledItem[] = [];

  for (const item of currentSchedule) {
    if (item.status !== "pending") {
      preserved.push(item);
      if (item.status !== "skipped" && item.status !== "postponed") {
        blocked.push({
          start: new Date(item.scheduledStart),
          end: new Date(item.scheduledEnd),
        });
      }
      continue;
    }

    const itemInterval: TimeInterval = {
      start: item.scheduledStart,
      end: item.scheduledEnd,
    };

    const overlapsAnyBreak = allBreakIntervals.some((b) =>
      intervalsOverlap(itemInterval, b),
    );
    const endsAfterRequestedBreakStart =
      requestedBreakInterval !== null &&
      item.scheduledEnd.getTime() > requestedBreakInterval.start.getTime();
    const isPastPending = item.scheduledEnd.getTime() <= anchorMs;

    if (overlapsAnyBreak || (endsAfterRequestedBreakStart && !isPastPending)) {
      toReschedule.push(item);
    } else {
      preserved.push(item);
      blocked.push({
        start: new Date(item.scheduledStart),
        end: new Date(item.scheduledEnd),
      });
    }
  }

  const sortedQueue = [...toReschedule].sort((a, b) => {
    const scoreDiff =
      computePriorityScore(b, windowStart) -
      computePriorityScore(a, windowStart);
    if (scoreDiff !== 0) return scoreDiff;

    const orderDiff =
      (a.orderIndex ?? Number.MAX_SAFE_INTEGER) -
      (b.orderIndex ?? Number.MAX_SAFE_INTEGER);
    if (orderDiff !== 0) return orderDiff;

    const startDiff = a.scheduledStart.getTime() - b.scheduledStart.getTime();
    if (startDiff !== 0) return startDiff;
    return a.title.localeCompare(b.title);
  });

  const earliestAffectedMs = toReschedule.reduce(
    (min, item) => Math.min(min, item.scheduledStart.getTime()),
    requestedBreakInterval ? requestedBreakInterval.start.getTime() : winEndMs,
  );

  const rescheduleFloorMs = Math.min(
    winEndMs,
    Math.max(winStartMs, anchorMs, earliestAffectedMs),
  );

  const freeSlots = subtractIntervals(
    new Date(rescheduleFloorMs),
    windowEnd,
    blocked,
  );

  const { proposed, autoBreaks, remaining } = packQueueIntoSlots({
    freeSlots,
    initialQueue: sortedQueue.map((source) => ({
      source,
      remainingMs: durationMs(source.scheduledStart, source.scheduledEnd),
    })),
    focusBlockMinutes,
    defaultBreakMinutes,
  });

  breaks.push(...autoBreaks);
  breaks.sort(
    (a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime(),
  );

  const deferred: DeferredItem[] = remaining.map((entry) => ({
    id: entry.source.id,
    moduleId: entry.source.moduleId,
    title: entry.source.title,
    remainingMinutes: Math.max(
      1,
      Math.round(entry.remainingMs / MS_PER_MINUTE),
    ),
    priority: entry.source.priority,
  }));

  const previousTotalMinutes = Math.round(
    currentSchedule
      .filter((i) => i.status !== "skipped" && i.status !== "postponed")
      .reduce(
        (sum, i) => sum + durationMs(i.scheduledStart, i.scheduledEnd),
        0,
      ) / MS_PER_MINUTE,
  );

  const revisedTotalMinutes = Math.round(
    (preserved
      .filter((i) => i.status !== "skipped" && i.status !== "postponed")
      .reduce(
        (sum, i) => sum + durationMs(i.scheduledStart, i.scheduledEnd),
        0,
      ) +
      proposed.reduce(
        (sum, b) => sum + durationMs(b.scheduledStart, b.scheduledEnd),
        0,
      )) /
      MS_PER_MINUTE,
  );

  return {
    preserved,
    proposed,
    breaks,
    deferred,
    previousTotalMinutes,
    revisedTotalMinutes,
  };
};
