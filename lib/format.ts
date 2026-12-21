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
