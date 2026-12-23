import { and, asc, desc, eq, gte, ne } from "drizzle-orm";
import { db } from "@/db";
import { courses, learningGoals, studySessions } from "@/db/schema";
import {
  computeGoalProgress,
  getGoalWindow,
  type GoalProgressResult,
} from "../domain/analytics-math";
import {
  formatGoalDisplayName,
  type GoalStatus,
  type GoalType,
} from "../format";
import { getAppSettings } from "./settings";
import { getTodayInTimeZone } from "../timezone";

export interface GoalDTO {
  id: string;
  courseId: string | null;
  courseName: string | null;
  displayName: string;
  goalType: GoalType;
  targetDuration: number;
  startDate: string | null;
  endDate: string | null;
  status: GoalStatus;
  createdAt: string;
  progress: GoalProgressResult;
}

export interface GoalsPageData {
  timezone: string;
  todayDate: string;
  goals: GoalDTO[];
  courses: Array<{ id: string; name: string }>;
}

const dateKeyToUtcStartWithBuffer = (dateKey: string, bufferDays = 1): Date => {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - bufferDays, 0, 0, 0));
};

export const getGoalsWithProgress = async (options?: {
  includeCancelled?: boolean;
  activeOnly?: boolean;
}): Promise<{ timezone: string; todayDate: string; goals: GoalDTO[] }> => {
  const settings = await getAppSettings();
  const timeZone = settings.timezone;
  const todayDate = getTodayInTimeZone(timeZone);

  const baseQuery = db
    .select({
      goal: {
        id: learningGoals.id,
        courseId: learningGoals.courseId,
        goalType: learningGoals.goalType,
        targetDuration: learningGoals.targetDuration,
        startDate: learningGoals.startDate,
        endDate: learningGoals.endDate,
        status: learningGoals.status,
        createdAt: learningGoals.createdAt,
      },
      courseName: courses.name,
    })
    .from(learningGoals)
    .leftJoin(courses, eq(learningGoals.courseId, courses.id));

  const goalRows = options?.activeOnly
    ? await baseQuery
        .where(eq(learningGoals.status, "active"))
        .orderBy(desc(learningGoals.createdAt))
    : options?.includeCancelled
      ? await baseQuery.orderBy(desc(learningGoals.createdAt))
      : await baseQuery
          .where(ne(learningGoals.status, "cancelled"))
          .orderBy(desc(learningGoals.createdAt));

  if (goalRows.length === 0) {
    return { timezone: timeZone, todayDate, goals: [] };
  }

  let minStartDate = todayDate;
  for (const row of goalRows) {
    const win = getGoalWindow(row.goal, todayDate, timeZone);
    if (win.startDate < minStartDate) minStartDate = win.startDate;
  }

  const sessionRows = await db
    .select({
      courseId: studySessions.courseId,
      startedAt: studySessions.startedAt,
      durationSeconds: studySessions.durationSeconds,
    })
    .from(studySessions)
    .where(
      and(
        eq(studySessions.status, "completed"),
        gte(studySessions.startedAt, dateKeyToUtcStartWithBuffer(minStartDate)),
      ),
    );

  const goals: GoalDTO[] = goalRows.map(({ goal, courseName }) => ({
    id: goal.id,
    courseId: goal.courseId,
    courseName: courseName ?? null,
    displayName: formatGoalDisplayName(goal.goalType, courseName ?? null),
    goalType: goal.goalType,
    targetDuration: goal.targetDuration,
    startDate: goal.startDate,
    endDate: goal.endDate,
    status: goal.status,
    createdAt: goal.createdAt.toISOString(),
    progress: computeGoalProgress(goal, sessionRows, todayDate, timeZone),
  }));

  return { timezone: timeZone, todayDate, goals };
};

export const getGoalsPageData = async (): Promise<GoalsPageData> => {
  const [goalData, courseRows] = await Promise.all([
    getGoalsWithProgress({ includeCancelled: true }),
    db
      .select({ id: courses.id, name: courses.name })
      .from(courses)
      .where(ne(courses.status, "archived"))
      .orderBy(asc(courses.name)),
  ]);

  return {
    ...goalData,
    courses: courseRows,
  };
};
