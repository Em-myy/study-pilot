import type { ActivityStatus, ActivityType, GoalType } from "./format";

export type AnalyticsRange = "daily" | "weekly" | "monthly";
export type StudyActivityType = Exclude<ActivityType, "break">;

export interface DateRangeBounds {
  range: AnalyticsRange;
  anchorDate: string;
  startDate: string;
  endDate: string;
  label: string;
}

export interface AnalyticsActivityInput {
  planDate: string; // YYYY-MM-DD
  courseId: string | null;
  courseName: string | null;
  activityType: ActivityType;
  scheduledStart: Date;
  scheduledEnd: Date;
  status: ActivityStatus;
}

export interface AnalyticsSessionInput {
  courseId: string | null;
  courseName: string | null;
  activityType: StudyActivityType;
  startedAt: Date;
  endedAt: Date | null;
  durationSeconds: number;
  status: "running" | "paused" | "completed" | "cancelled";
}

export interface ChartBucket {
  key: string;
  label: string;
  sublabel: string;
  plannedMinutes: number;
  actualMinutes: number;
}

export interface CourseBreakdownItem {
  courseId: string | null;
  name: string;
  plannedMinutes: number;
  actualMinutes: number;
  sessionCount: number;
  sharePercent: number;
}

export interface ActivityBreakdownItem {
  activityType: StudyActivityType;
  plannedMinutes: number;
  actualMinutes: number;
  sessionCount: number;
}

export interface AnalyticsSummary {
  bounds: DateRangeBounds;
  totals: {
    plannedMinutes: number;
    actualMinutes: number;
    adherencePercent: number;
    plannedActivities: number;
    completedActivities: number;
    completionPercent: number;
    sessionCount: number;
    currentStreak: number;
    longestStreak: number;
  };
  buckets: ChartBucket[];
  courseBreakdown: CourseBreakdownItem[];
  activityBreakdown: ActivityBreakdownItem[];
}

export interface GoalWindowInput {
  goalType: GoalType;
  startDate: string | null;
  endDate: string | null;
  createdAt: Date;
  courseId: string | null;
  targetDuration: number;
}

export interface GoalProgressResult {
  windowStart: string;
  windowEnd: string | null;
  actualMinutes: number;
  remainingMinutes: number;
  progressPercent: number;
  sessionCount: number;
  isMet: boolean;
}

export const dateToLocalDateKey = (date: Date, timeZone: string): string => {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
};

export const getLocalHour = (date: Date, timeZone: string): number => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const hourStr = parts.find((p) => p.type === "hour")?.value ?? "0";
  return Number(hourStr) % 24;
};

export const addDaysToDateKey = (
  dateKey: string,
  deltaDays: number,
): string => {
  const [y, m, d] = dateKey.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return utc.toISOString().slice(0, 10);
};

export const addMonthsToDateKey = (
  dateKey: string,
  deltaMonths: number,
): string => {
  const [y, m] = dateKey.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  return utc.toISOString().slice(0, 10);
};

export const buildDateKeys = (startDate: string, endDate: string): string[] => {
  const keys: string[] = [];
  let cursor = startDate;
  let guard = 0;
  while (cursor <= endDate && guard < 400) {
    keys.push(cursor);
    cursor = addDaysToDateKey(cursor, 1);
    guard += 1;
  }
  return keys;
};

const shortMonthDay = (dateKey: string): string => {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
};

const shortWeekday = (dateKey: string): string => {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
};

export const getRangeBounds = (
  range: AnalyticsRange,
  anchorDate: string,
): DateRangeBounds => {
  const [y, m, d] = anchorDate.split("-").map(Number);

  if (range === "daily") {
    return {
      range,
      anchorDate,
      startDate: anchorDate,
      endDate: anchorDate,
      label: new Intl.DateTimeFormat("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(Date.UTC(y, m - 1, d))),
    };
  }

  if (range === "weekly") {
    const dayOfWeek = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
    const mondayOffset = (dayOfWeek + 6) % 7;
    const startDate = addDaysToDateKey(anchorDate, -mondayOffset);
    const endDate = addDaysToDateKey(startDate, 6);
    return {
      range,
      anchorDate,
      startDate,
      endDate,
      label: `${shortMonthDay(startDate)} – ${shortMonthDay(endDate)}, ${endDate.slice(0, 4)}`,
    };
  }

  const startDate = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const endDate = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  return {
    range,
    anchorDate,
    startDate,
    endDate,
    label: new Intl.DateTimeFormat("en-US", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(y, m - 1, 1))),
  };
};

export const shiftAnchorDate = (
  range: AnalyticsRange,
  anchorDate: string,
  direction: -1 | 1,
): string => {
  if (range === "daily") return addDaysToDateKey(anchorDate, direction);
  if (range === "weekly") return addDaysToDateKey(anchorDate, direction * 7);
  return addMonthsToDateKey(anchorDate, direction);
};

export const computeStreaks = (
  completedDateKeys: Set<string>,
  todayDate: string,
): { currentStreak: number; longestStreak: number } => {
  if (completedDateKeys.size === 0) {
    return { currentStreak: 0, longestStreak: 0 };
  }

  let currentStreak = 0;
  let cursor = completedDateKeys.has(todayDate)
    ? todayDate
    : addDaysToDateKey(todayDate, -1);

  while (completedDateKeys.has(cursor)) {
    currentStreak += 1;
    cursor = addDaysToDateKey(cursor, -1);
  }

  const sorted = Array.from(completedDateKeys).sort();
  let longestStreak = 1;
  let run = 1;
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] === addDaysToDateKey(sorted[i - 1], 1)) {
      run += 1;
      if (run > longestStreak) longestStreak = run;
    } else {
      run = 1;
    }
  }

  return { currentStreak, longestStreak };
};

const distributeIntervalToHours = (
  start: Date,
  end: Date,
  timeZone: string,
  target: Map<number, number>,
  totalOverrideSeconds?: number,
) => {
  const startMs = start.getTime();
  const endMs = end.getTime();
  const wallSeconds = Math.max(0, (endMs - startMs) / 1000);

  if (
    totalOverrideSeconds !== undefined &&
    (wallSeconds <= 0 || totalOverrideSeconds / wallSeconds < 0.9)
  ) {
    const h = getLocalHour(start, timeZone);
    target.set(h, (target.get(h) ?? 0) + totalOverrideSeconds / 60);
    return;
  }

  let cursorMs = startMs;
  const maxMs = Math.max(startMs, endMs);
  while (cursorMs < maxMs) {
    const nextHourBoundary = Math.ceil((cursorMs + 1) / 3_600_000) * 3_600_000;
    const sliceEnd = Math.min(maxMs, nextHourBoundary);
    const sliceMinutes = (sliceEnd - cursorMs) / 60_000;
    const hour = getLocalHour(new Date(cursorMs), timeZone);
    target.set(hour, (target.get(hour) ?? 0) + sliceMinutes);
    cursorMs = sliceEnd;
  }
};

export const computeAnalyticsSummary = (params: {
  range: AnalyticsRange;
  anchorDate: string;
  todayDate: string;
  timeZone: string;
  activities: AnalyticsActivityInput[];
  sessions: AnalyticsSessionInput[];
}): AnalyticsSummary => {
  const { range, anchorDate, todayDate, timeZone, activities, sessions } =
    params;
  const bounds = getRangeBounds(range, anchorDate);

  const relevantActivities = activities.filter(
    (a) =>
      a.activityType !== "break" &&
      a.status !== "postponed" &&
      a.planDate >= bounds.startDate &&
      a.planDate <= bounds.endDate,
  );

  const streakDateKeys = new Set<string>();
  const completedInRange: Array<AnalyticsSessionInput & { dateKey: string }> =
    [];

  for (const s of sessions) {
    if (s.status !== "completed" || s.durationSeconds <= 0) continue;
    const dateKey = dateToLocalDateKey(s.startedAt, timeZone);
    if (s.durationSeconds >= 60) {
      streakDateKeys.add(dateKey);
    }
    if (dateKey >= bounds.startDate && dateKey <= bounds.endDate) {
      completedInRange.push({ ...s, dateKey });
    }
  }

  const { currentStreak, longestStreak } = computeStreaks(
    streakDateKeys,
    todayDate,
  );

  let plannedTotalMinsRaw = 0;
  let completedActivities = 0;
  const courseMap = new Map<
    string,
    {
      courseId: string | null;
      name: string;
      plannedRaw: number;
      actualRaw: number;
      sessionCount: number;
    }
  >();
  const activityTypeMap = new Map<
    StudyActivityType,
    { plannedRaw: number; actualRaw: number; sessionCount: number }
  >();

  const dailyPlannedHours = new Map<number, number>();
  const dailyActualHours = new Map<number, number>();
  const bucketPlannedByDate = new Map<string, number>();
  const bucketActualByDate = new Map<string, number>();

  for (const act of relevantActivities) {
    const mins = Math.max(
      0,
      (act.scheduledEnd.getTime() - act.scheduledStart.getTime()) / 60_000,
    );
    plannedTotalMinsRaw += mins;
    if (act.status === "completed") completedActivities += 1;

    const courseKey = act.courseId ?? "__unassigned__";
    const existingCourse = courseMap.get(courseKey) ?? {
      courseId: act.courseId,
      name: act.courseName ?? "General / Unassigned",
      plannedRaw: 0,
      actualRaw: 0,
      sessionCount: 0,
    };
    existingCourse.plannedRaw += mins;
    courseMap.set(courseKey, existingCourse);

    const typeKey = act.activityType as StudyActivityType;
    const existingType = activityTypeMap.get(typeKey) ?? {
      plannedRaw: 0,
      actualRaw: 0,
      sessionCount: 0,
    };
    existingType.plannedRaw += mins;
    activityTypeMap.set(typeKey, existingType);

    if (range === "daily") {
      distributeIntervalToHours(
        act.scheduledStart,
        act.scheduledEnd,
        timeZone,
        dailyPlannedHours,
      );
    } else {
      bucketPlannedByDate.set(
        act.planDate,
        (bucketPlannedByDate.get(act.planDate) ?? 0) + mins,
      );
    }
  }

  let actualTotalSeconds = 0;
  for (const s of completedInRange) {
    actualTotalSeconds += s.durationSeconds;
    const mins = s.durationSeconds / 60;

    const courseKey = s.courseId ?? "__unassigned__";
    const existingCourse = courseMap.get(courseKey) ?? {
      courseId: s.courseId,
      name: s.courseName ?? "General / Unassigned",
      plannedRaw: 0,
      actualRaw: 0,
      sessionCount: 0,
    };
    existingCourse.actualRaw += mins;
    existingCourse.sessionCount += 1;
    courseMap.set(courseKey, existingCourse);

    const existingType = activityTypeMap.get(s.activityType) ?? {
      plannedRaw: 0,
      actualRaw: 0,
      sessionCount: 0,
    };
    existingType.actualRaw += mins;
    existingType.sessionCount += 1;
    activityTypeMap.set(s.activityType, existingType);

    if (range === "daily") {
      distributeIntervalToHours(
        s.startedAt,
        s.endedAt ?? new Date(s.startedAt.getTime() + s.durationSeconds * 1000),
        timeZone,
        dailyActualHours,
        s.durationSeconds,
      );
    } else {
      bucketActualByDate.set(
        s.dateKey,
        (bucketActualByDate.get(s.dateKey) ?? 0) + mins,
      );
    }
  }

  const plannedMinutes = Math.round(plannedTotalMinsRaw);
  const actualMinutes = Math.round(actualTotalSeconds / 60);
  const adherencePercent =
    plannedMinutes > 0 ? Math.round((actualMinutes / plannedMinutes) * 100) : 0;
  const completionPercent =
    relevantActivities.length > 0
      ? Math.round((completedActivities / relevantActivities.length) * 100)
      : 0;

  let buckets: ChartBucket[] = [];
  if (range === "daily") {
    const activeHours = [
      ...Array.from(dailyPlannedHours.keys()),
      ...Array.from(dailyActualHours.keys()),
    ];
    const startHour = activeHours.length > 0 ? Math.min(8, ...activeHours) : 8;
    const endHour = activeHours.length > 0 ? Math.max(20, ...activeHours) : 20;
    for (let h = startHour; h <= endHour; h += 1) {
      const label = `${String(h).padStart(2, "0")}:00`;
      buckets.push({
        key: label,
        label,
        sublabel: bounds.label,
        plannedMinutes: Math.round(dailyPlannedHours.get(h) ?? 0),
        actualMinutes: Math.round(dailyActualHours.get(h) ?? 0),
      });
    }
  } else {
    const dateKeys = buildDateKeys(bounds.startDate, bounds.endDate);
    buckets = dateKeys.map((dk) => ({
      key: dk,
      label:
        range === "weekly" ? shortWeekday(dk) : String(Number(dk.slice(8, 10))),
      sublabel: shortMonthDay(dk),
      plannedMinutes: Math.round(bucketPlannedByDate.get(dk) ?? 0),
      actualMinutes: Math.round(bucketActualByDate.get(dk) ?? 0),
    }));
  }

  const courseBreakdown: CourseBreakdownItem[] = Array.from(courseMap.values())
    .map((item) => {
      const actual = Math.round(item.actualRaw);
      const planned = Math.round(item.plannedRaw);
      return {
        courseId: item.courseId,
        name: item.name,
        plannedMinutes: planned,
        actualMinutes: actual,
        sessionCount: item.sessionCount,
        sharePercent:
          actualMinutes > 0 ? Math.round((actual / actualMinutes) * 100) : 0,
      };
    })
    .filter((item) => item.actualMinutes > 0 || item.plannedMinutes > 0)
    .sort(
      (a, b) =>
        b.actualMinutes - a.actualMinutes ||
        b.plannedMinutes - a.plannedMinutes,
    );

  const activityBreakdown: ActivityBreakdownItem[] = Array.from(
    activityTypeMap.entries(),
  )
    .map(([activityType, stats]) => ({
      activityType,
      plannedMinutes: Math.round(stats.plannedRaw),
      actualMinutes: Math.round(stats.actualRaw),
      sessionCount: stats.sessionCount,
    }))
    .filter((item) => item.actualMinutes > 0 || item.plannedMinutes > 0)
    .sort(
      (a, b) =>
        b.actualMinutes - a.actualMinutes ||
        b.plannedMinutes - a.plannedMinutes,
    );

  return {
    bounds,
    totals: {
      plannedMinutes,
      actualMinutes,
      adherencePercent,
      plannedActivities: relevantActivities.length,
      completedActivities,
      completionPercent,
      sessionCount: completedInRange.length,
      currentStreak,
      longestStreak,
    },
    buckets,
    courseBreakdown,
    activityBreakdown,
  };
};

export const getGoalWindow = (
  goal: Pick<
    GoalWindowInput,
    "goalType" | "startDate" | "endDate" | "createdAt"
  >,
  todayDate: string,
  timeZone: string,
): { startDate: string; endDate: string | null } => {
  if (goal.goalType === "daily") {
    const day = goal.startDate ?? todayDate;
    return {
      startDate: day,
      endDate: goal.endDate ?? day,
    };
  }
  if (goal.goalType === "weekly") {
    if (goal.startDate && goal.endDate) {
      return { startDate: goal.startDate, endDate: goal.endDate };
    }
    const anchor = goal.startDate ?? todayDate;
    const b = getRangeBounds("weekly", anchor);
    return { startDate: b.startDate, endDate: goal.endDate ?? b.endDate };
  }
  return {
    startDate: goal.startDate ?? dateToLocalDateKey(goal.createdAt, timeZone),
    endDate: goal.endDate ?? null,
  };
};

export const computeGoalProgress = (
  goal: GoalWindowInput,
  completedSessions: Array<{
    courseId: string | null;
    startedAt: Date;
    durationSeconds: number;
  }>,
  todayDate: string,
  timeZone: string,
): GoalProgressResult => {
  const window = getGoalWindow(goal, todayDate, timeZone);

  let totalSeconds = 0;
  let sessionCount = 0;
  for (const s of completedSessions) {
    if (s.durationSeconds <= 0) continue;
    if (goal.courseId && s.courseId !== goal.courseId) continue;
    const dk = dateToLocalDateKey(s.startedAt, timeZone);
    if (dk < window.startDate) continue;
    if (window.endDate && dk > window.endDate) continue;
    totalSeconds += s.durationSeconds;
    sessionCount += 1;
  }

  const actualMinutes = Math.round(totalSeconds / 60);
  const remainingMinutes = Math.max(0, goal.targetDuration - actualMinutes);
  const progressPercent =
    goal.targetDuration > 0
      ? Math.min(100, Math.round((actualMinutes / goal.targetDuration) * 100))
      : 0;

  return {
    windowStart: window.startDate,
    windowEnd: window.endDate,
    actualMinutes,
    remainingMinutes,
    progressPercent,
    sessionCount,
    isMet: actualMinutes >= goal.targetDuration,
  };
};
