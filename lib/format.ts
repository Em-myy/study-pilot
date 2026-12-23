export type Priority = "low" | "medium" | "high" | "critical";
export type CourseStatus = "active" | "paused" | "completed" | "archived";
export type ModuleStatus = "not_started" | "in_progress" | "completed";

export const formatMinutes = (totalMinutes: number): string => {
  const safe = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
};

export const formatTimeShort = (pgTime: string): string => {
  return pgTime.slice(0, 5); // "09:00:00" -> "09:00"
};

export const PRIORITY_STYLES: Record<
  Priority,
  { label: string; className: string }
> = {
  low: {
    label: "Low",
    className: "bg-slate-100 text-slate-700 hover:bg-slate-100",
  },
  medium: {
    label: "Medium",
    className: "bg-blue-100 text-blue-700 hover:bg-blue-100",
  },
  high: {
    label: "High",
    className: "bg-amber-100 text-amber-800 hover:bg-amber-100",
  },
  critical: {
    label: "Critical",
    className: "bg-red-100 text-red-700 hover:bg-red-100",
  },
};

export const COURSE_STATUS_LABELS: Record<CourseStatus, string> = {
  active: "Active",
  paused: "Paused",
  completed: "Completed",
  archived: "Archived",
};

export const MODULE_STATUS_LABELS: Record<ModuleStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  completed: "Completed",
};

export type ActivityType =
  | "online_course"
  | "reading"
  | "documentation"
  | "research_paper"
  | "practical_exercise"
  | "project"
  | "break";

export type ActivityStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "skipped"
  | "postponed";

export const ACTIVITY_TYPE_LABELS: Record<ActivityType, string> = {
  online_course: "Online Course",
  reading: "Reading",
  documentation: "Documentation",
  research_paper: "Research Paper",
  practical_exercise: "Practice",
  project: "Project",
  break: "Break",
};

export const ACTIVITY_STATUS_STYLES: Record<
  ActivityStatus,
  { label: string; className: string }
> = {
  pending: {
    label: "Pending",
    className: "bg-slate-100 text-slate-700 hover:bg-slate-100",
  },
  in_progress: {
    label: "In Progress",
    className: "bg-blue-100 text-blue-700 hover:bg-blue-100",
  },
  completed: {
    label: "Completed",
    className: "bg-emerald-100 text-emerald-700 hover:bg-emerald-100",
  },
  skipped: {
    label: "Skipped",
    className: "bg-zinc-200 text-zinc-700 hover:bg-zinc-200",
  },
  postponed: {
    label: "Postponed",
    className: "bg-amber-100 text-amber-800 hover:bg-amber-100",
  },
};

export type SessionStatus = "running" | "paused" | "completed" | "cancelled";

export type BreakStatus =
  | "pending"
  | "approved"
  | "active"
  | "completed"
  | "cancelled";

export const STUDY_ACTIVITY_OPTIONS: Array<{
  value: Exclude<ActivityType, "break">;
  label: string;
}> = [
  { value: "online_course", label: "Online Course" },
  { value: "reading", label: "Reading" },
  { value: "documentation", label: "Documentation" },
  { value: "research_paper", label: "Research Paper" },
  { value: "practical_exercise", label: "Practice" },
  { value: "project", label: "Project" },
];

export const formatClockSeconds = (totalSeconds: number): string => {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return [hours, mins, secs].map((n) => String(n).padStart(2, "0")).join(":");
};

export const SESSION_STATUS_STYLES: Record<
  SessionStatus,
  { label: string; className: string }
> = {
  running: {
    label: "Running",
    className: "bg-emerald-100 text-emerald-700 hover:bg-emerald-100",
  },
  paused: {
    label: "Paused",
    className: "bg-amber-100 text-amber-800 hover:bg-amber-100",
  },
  completed: {
    label: "Completed",
    className: "bg-blue-100 text-blue-700 hover:bg-blue-100",
  },
  cancelled: {
    label: "Cancelled",
    className: "bg-zinc-200 text-zinc-700 hover:bg-zinc-200",
  },
};

export const BREAK_STATUS_STYLES: Record<
  BreakStatus,
  { label: string; className: string }
> = {
  pending: {
    label: "Pending",
    className: "bg-amber-100 text-amber-800 hover:bg-amber-100",
  },
  approved: {
    label: "Approved",
    className: "bg-emerald-100 text-emerald-700 hover:bg-emerald-100",
  },
  active: {
    label: "Active",
    className: "bg-blue-100 text-blue-700 hover:bg-blue-100",
  },
  completed: {
    label: "Completed",
    className: "bg-slate-100 text-slate-700 hover:bg-slate-100",
  },
  cancelled: {
    label: "Cancelled",
    className: "bg-zinc-200 text-zinc-700 hover:bg-zinc-200",
  },
};

export type GoalType = "daily" | "weekly" | "course_milestone";
export type GoalStatus = "active" | "achieved" | "missed" | "cancelled";

export const GOAL_TYPE_LABELS: Record<GoalType, string> = {
  daily: "Daily",
  weekly: "Weekly",
  course_milestone: "Course Milestone",
};

export const GOAL_STATUS_STYLES: Record<
  GoalStatus,
  { label: string; className: string }
> = {
  active: {
    label: "Active",
    className: "bg-emerald-100 text-emerald-700 hover:bg-emerald-100",
  },
  achieved: {
    label: "Achieved",
    className: "bg-blue-100 text-blue-700 hover:bg-blue-100",
  },
  missed: {
    label: "Missed",
    className: "bg-rose-100 text-rose-700 hover:bg-rose-100",
  },
  cancelled: {
    label: "Cancelled",
    className: "bg-zinc-200 text-zinc-700 hover:bg-zinc-200",
  },
};

export function formatGoalDisplayName(
  goalType: GoalType,
  courseName: string | null,
): string {
  const base = GOAL_TYPE_LABELS[goalType];
  if (courseName) {
    return `${base} · ${courseName}`;
  }
  return goalType === "course_milestone"
    ? "Course Milestone"
    : `${base} Study Goal`;
}

export const CHART_COLORS = [
  "#2563eb",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
  "#64748b",
] as const;
