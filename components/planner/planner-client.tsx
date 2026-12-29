"use client";

import { api, getApiErrorMessage } from "@/lib/api";
import {
  ACTIVITY_STATUS_STYLES,
  ACTIVITY_TYPE_LABELS,
  ActivityStatus,
  ActivityType,
  formatMinutes,
  formatTimeShort,
  Priority,
  PRIORITY_STYLES,
} from "@/lib/format";

import {
  formatDisplayDate,
  getTodayInTimeZone,
  getWeekDates,
  shiftDateString,
} from "@/lib/timezone";
import { useMemo, useState } from "react";
import { Button } from "../ui/button";
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coffee,
  FastForward,
  Pencil,
  Plus,
  RefreshCw,
  SkipForward,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Input } from "../ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../ui/card";
import { Progress } from "../ui/progress";
import Link from "next/link";
import { Badge } from "../ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { Label } from "../ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { AlertModal, ConfirmDialog } from "../layout/confirm-dialog";
import {
  PlannerActivityDTO,
  PlannerDataPayload,
  PlannerPlanDTO,
} from "@/lib/queries/planner";

interface DeferredItem {
  id: string;
  courseId: string | null;
  moduleId: string | null;
  courseName: string | null;
  title: string;
  activityType: ActivityType;
  remainingMinutes: number;
  priority: Priority;
}

interface DeferredBannerState {
  planDate: string;
  revisionNumber: number;
  items: DeferredItem[];
  usedCourseIds: string[];
  usedStart: string;
  usedEnd: string;
  usedTarget: number;
  usedFocus: number;
  usedBreak: number;
}

interface PlannerClientProps {
  initialData: PlannerDataPayload;
  initialDate: string;
  initialView: "day" | "week";
}

const timeToMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
};

const minutesToTime = (totalMinutes: number): string => {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = String(Math.floor(clamped / 60)).padStart(2, "0");
  const m = String(clamped % 60).padStart(2, "0");
  return `${h}:${m}`;
};

const getUniqueCourseIds = (items: DeferredItem[]): string[] =>
  Array.from(
    new Set(
      items
        .map((item) => item.courseId)
        .filter((id): id is string => Boolean(id)),
    ),
  );

const summarizePlan = (plan: PlannerPlanDTO | undefined) => {
  const activities = plan?.activities ?? [];
  const studyItems = activities.filter((a) => a.activityType !== "break");
  const breakItems = activities.filter((a) => a.activityType === "break");
  const plannedMinutes = studyItems
    .filter((a) => a.status !== "skipped" && a.status !== "postponed")
    .reduce((sum, a) => sum + a.durationMinutes, 0);
  const completedMinutes = studyItems
    .filter((a) => a.status === "completed")
    .reduce((sum, a) => sum + a.durationMinutes, 0);
  const breakMinutes = breakItems
    .filter((a) => a.status !== "skipped")
    .reduce((sum, a) => sum + a.durationMinutes, 0);
  const postponedCount = studyItems.filter(
    (a) => a.status === "postponed",
  ).length;

  return {
    totalStudy: studyItems.length,
    completedStudy: studyItems.filter((a) => a.status === "completed").length,
    plannedMinutes,
    completedMinutes,
    breakMinutes,
    postponedCount,
  };
};

const PlannerClient = ({
  initialData,
  initialDate,
  initialView,
}: PlannerClientProps) => {
  const [data, setData] = useState<PlannerDataPayload>(initialData);
  const [selectedDate, setSelectedDate] = useState(initialDate);
  const [view, setView] = useState<"day" | "week">(initialView);
  const [loadingRange, setLoadingRange] = useState(false);

  // Overflow banner & actions
  const [deferredBanner, setDeferredBanner] =
    useState<DeferredBannerState | null>(null);
  const [overflowDate, setOverflowDate] = useState(() =>
    shiftDateString(initialDate, 1),
  );
  const [schedulingOverflow, setSchedulingOverflow] = useState(false);
  const [pendingManualDeferredId, setPendingManualDeferredId] = useState<
    string | null
  >(null);

  // Generate dialog
  const [genOpen, setGenOpen] = useState(false);
  const [genStart, setGenStart] = useState(
    formatTimeShort(initialData.settings.preferredStartTime),
  );
  const [genEnd, setGenEnd] = useState(
    formatTimeShort(initialData.settings.preferredEndTime),
  );
  const [genTarget, setGenTarget] = useState(
    String(initialData.settings.dailyTargetDuration),
  );
  const [genFocus, setGenFocus] = useState(
    String(initialData.settings.focusBlockDuration),
  );
  const [genBreak, setGenBreak] = useState(
    String(initialData.settings.defaultBreakDuration),
  );
  const [genCourseIds, setGenCourseIds] = useState<string[]>([]);
  const [genSubmitting, setGenSubmitting] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [genNotice, setGenNotice] = useState<string | null>(null);
  const [regenConfirmOpen, setRegenConfirmOpen] = useState(false);

  // Manual activity dialog
  const [actOpen, setActOpen] = useState(false);
  const [editingAct, setEditingAct] = useState<PlannerActivityDTO | null>(null);
  const [actCourseId, setActCourseId] = useState("none");
  const [actModuleId, setActModuleId] = useState("none");
  const [actTitle, setActTitle] = useState("");
  const [actType, setActType] = useState<ActivityType>("online_course");
  const [actStart, setActStart] = useState("09:00");
  const [actEnd, setActEnd] = useState("09:50");
  const [actPriority, setActPriority] = useState<Priority>("medium");
  const [actStatus, setActStatus] = useState<ActivityStatus>("pending");
  const [actSubmitting, setActSubmitting] = useState(false);
  const [actError, setActError] = useState<string | null>(null);

  // Custom confirm & alert modals
  const [activityToDelete, setActivityToDelete] =
    useState<PlannerActivityDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [activityToPostpone, setActivityToPostpone] =
    useState<PlannerActivityDTO | null>(null);
  const [postponing, setPostponing] = useState(false);
  const [busyActivityId, setBusyActivityId] = useState<string | null>(null);
  const [alertState, setAlertState] = useState<{
    title: string;
    description: string;
    tone: "error" | "info";
  } | null>(null);

  const timeZone = data.settings.timezone;
  const weekDates = useMemo(() => getWeekDates(selectedDate), [selectedDate]);
  const planMap = useMemo(
    () => new Map(data.plans.map((p) => [p.planDate, p])),
    [data.plans],
  );
  const activePlan = planMap.get(selectedDate);
  const daySummary = summarizePlan(activePlan);
  const dayTarget =
    activePlan?.targetDuration ?? data.settings.dailyTargetDuration;
  const dayProgressPct =
    dayTarget > 0
      ? Math.min(
          100,
          Math.round((daySummary.completedMinutes / dayTarget) * 100),
        )
      : 0;

  const selectableCourses = useMemo(
    () =>
      data.courses.filter(
        (c) => c.status !== "completed" && c.status !== "archived",
      ),
    [data.courses],
  );

  const deferredSummary = useMemo(() => {
    if (!deferredBanner) {
      return { totalMinutes: 0, courseIds: [] as string[] };
    }
    return {
      totalMinutes: deferredBanner.items.reduce(
        (sum, item) => sum + item.remainingMinutes,
        0,
      ),
      courseIds: getUniqueCourseIds(deferredBanner.items),
    };
  }, [deferredBanner]);

  const toggleGenCourse = (courseId: string) => {
    setGenCourseIds((prev) =>
      prev.includes(courseId)
        ? prev.filter((id) => id !== courseId)
        : [...prev, courseId],
    );
  };

  const selectedCourseObj = useMemo(
    () => data.courses.find((c) => c.id === actCourseId) ?? null,
    [data.courses, actCourseId],
  );

  const selectedActCourseLabel = useMemo(() => {
    if (actCourseId === "none") return "None / Standalone";
    return selectedCourseObj?.name ?? "None / Standalone";
  }, [actCourseId, selectedCourseObj]);

  const selectedActModuleLabel = useMemo(() => {
    if (actModuleId === "none") return "None";
    return (
      selectedCourseObj?.modules.find((m) => m.id === actModuleId)?.title ??
      "None"
    );
  }, [actModuleId, selectedCourseObj]);

  const syncUrl = (nextDate: string, nextView: "day" | "week") => {
    const url = `/planner?date=${encodeURIComponent(nextDate)}&view=${nextView}`;
    window.history.replaceState(null, "", url);
  };

  const fetchRange = async (
    anchorDate: string,
  ): Promise<PlannerDataPayload | null> => {
    const range = getWeekDates(anchorDate);
    setLoadingRange(true);
    try {
      const res = await api.get<PlannerDataPayload>("/planner", {
        params: { start: range[0], end: range[6] },
      });
      setData(res.data);
      return res.data;
    } catch (err) {
      setAlertState({
        title: "Could Not Load Planner",
        description: getApiErrorMessage(err, "Failed to load schedule data."),
        tone: "error",
      });
      return null;
    } finally {
      setLoadingRange(false);
    }
  };

  const handleDateChange = async (nextDate: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) return;
    const currentWeekStart = weekDates[0];
    const nextWeekStart = getWeekDates(nextDate)[0];
    setSelectedDate(nextDate);
    syncUrl(nextDate, view);
    if (nextWeekStart !== currentWeekStart) {
      await fetchRange(nextDate);
    }
  };

  const handleViewChange = (nextView: "day" | "week") => {
    setView(nextView);
    syncUrl(selectedDate, nextView);
  };

  const openGenerateDialog = () => {
    setGenStart(
      formatTimeShort(
        activePlan?.availableStartTime ?? data.settings.preferredStartTime,
      ),
    );
    setGenEnd(
      formatTimeShort(
        activePlan?.availableEndTime ?? data.settings.preferredEndTime,
      ),
    );
    setGenTarget(
      String(activePlan?.targetDuration ?? data.settings.dailyTargetDuration),
    );
    setGenFocus(String(data.settings.focusBlockDuration));
    setGenBreak(String(data.settings.defaultBreakDuration));

    const activeIds = selectableCourses
      .filter((c) => c.status === "active")
      .map((c) => c.id);
    setGenCourseIds(
      activeIds.length > 0 ? activeIds : selectableCourses.map((c) => c.id),
    );

    setGenError(null);
    setGenNotice(null);
    setGenOpen(true);
  };

  const submitGenerate = async (replaceExisting: boolean) => {
    if (genCourseIds.length === 0) {
      const msg = "Select at least one course to generate a schedule.";
      if (replaceExisting) {
        setRegenConfirmOpen(false);
        setAlertState({
          title: "Could Not Regenerate Schedule",
          description: msg,
          tone: "error",
        });
      } else {
        setGenError(msg);
      }
      return;
    }

    const requestSnapshot = {
      usedCourseIds: [...genCourseIds],
      usedStart: genStart,
      usedEnd: genEnd,
      usedTarget: Number(genTarget),
      usedFocus: Number(genFocus),
      usedBreak: Number(genBreak),
    };

    setGenSubmitting(true);
    setGenError(null);

    try {
      const res = await api.post<{
        revisionNumber: number;
        totalScheduledMinutes: number;
        deferred: DeferredItem[];
      }>("/planner/generate", {
        planDate: selectedDate,
        availableStartTime: requestSnapshot.usedStart,
        availableEndTime: requestSnapshot.usedEnd,
        targetDuration: requestSnapshot.usedTarget,
        focusBlockDuration: requestSnapshot.usedFocus,
        defaultBreakDuration: requestSnapshot.usedBreak,
        replaceExisting,
        courseIds: requestSnapshot.usedCourseIds,
      });

      setGenOpen(false);
      setRegenConfirmOpen(false);
      setGenNotice(null);
      await fetchRange(selectedDate);

      if (res.data.deferred.length > 0) {
        setDeferredBanner({
          planDate: selectedDate,
          revisionNumber: res.data.revisionNumber,
          items: res.data.deferred,
          ...requestSnapshot,
        });
        setOverflowDate(shiftDateString(selectedDate, 1));
      } else {
        setDeferredBanner(null);
        setAlertState({
          title: "Schedule Generated",
          description: `Planned ${formatMinutes(res.data.totalScheduledMinutes)} for ${formatDisplayDate(selectedDate)} (revision #${res.data.revisionNumber}).`,
          tone: "info",
        });
      }
    } catch (err) {
      const isConflict =
        typeof err === "object" &&
        err !== null &&
        "response" in err &&
        (err as { response?: { status?: number; data?: { code?: string } } })
          .response?.status === 409 &&
        (err as { response?: { data?: { code?: string } } }).response?.data
          ?.code === "PLAN_EXISTS";

      if (isConflict && !replaceExisting) {
        setGenOpen(false);
        setRegenConfirmOpen(true);
        return;
      }

      const message = getApiErrorMessage(err, "Could not generate schedule.");
      if (replaceExisting) {
        setRegenConfirmOpen(false);
        setAlertState({
          title: "Could Not Regenerate Schedule",
          description: message,
          tone: "error",
        });
      } else {
        setGenError(message);
      }
    } finally {
      setGenSubmitting(false);
    }
  };

  const handleExtendAndRerun = () => {
    if (!deferredBanner) return;

    const totalDeferredMinutes = deferredSummary.totalMinutes;
    const extraBreaks =
      deferredBanner.usedBreak > 0 && deferredBanner.usedFocus > 0
        ? Math.ceil(totalDeferredMinutes / deferredBanner.usedFocus) *
          deferredBanner.usedBreak
        : 0;

    const nextEnd = minutesToTime(
      timeToMinutes(deferredBanner.usedEnd) +
        totalDeferredMinutes +
        extraBreaks,
    );
    const nextTarget = Math.min(
      960,
      deferredBanner.usedTarget + totalDeferredMinutes,
    );

    const endChanged = nextEnd !== deferredBanner.usedEnd;
    const targetChanged = nextTarget !== deferredBanner.usedTarget;

    setGenStart(deferredBanner.usedStart);
    setGenEnd(nextEnd);
    setGenTarget(String(nextTarget));
    setGenFocus(String(deferredBanner.usedFocus));
    setGenBreak(String(deferredBanner.usedBreak));
    setGenCourseIds(
      deferredBanner.usedCourseIds.length > 0
        ? deferredBanner.usedCourseIds
        : selectableCourses.map((c) => c.id),
    );
    setGenError(null);
    setGenNotice(
      !endChanged && !targetChanged
        ? "Your study window and daily target are already at their limits. Schedule overflow on another day or narrow the selected courses."
        : `Extended to help fit ${formatMinutes(totalDeferredMinutes)} of overflow (until ${nextEnd}, target ${formatMinutes(nextTarget)}). Review and click Generate Plan.`,
    );
    setGenOpen(true);
  };

  const handleFocusOverflowOnly = () => {
    if (!deferredBanner || deferredSummary.courseIds.length === 0) return;

    setGenStart(deferredBanner.usedStart);
    setGenEnd(deferredBanner.usedEnd);
    setGenTarget(String(deferredBanner.usedTarget));
    setGenFocus(String(deferredBanner.usedFocus));
    setGenBreak(String(deferredBanner.usedBreak));
    setGenCourseIds(deferredSummary.courseIds);
    setGenError(null);
    setGenNotice(
      `Narrowed selection to the ${deferredSummary.courseIds.length} course(s) that didn't fit. Generating will replace pending blocks for this date.`,
    );
    setGenOpen(true);
  };

  const handleScheduleOverflow = async () => {
    if (!deferredBanner) return;

    const targetDate = overflowDate;
    const courseIds = deferredSummary.courseIds;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
      setAlertState({
        title: "Invalid Date",
        description: "Pick a valid date to schedule the remaining courses.",
        tone: "error",
      });
      return;
    }

    if (targetDate === selectedDate) {
      setAlertState({
        title: "Pick Another Day",
        description:
          "Use Extend & Re-run to fit overflow into today, or choose a different date.",
        tone: "info",
      });
      return;
    }

    if (courseIds.length === 0) {
      setAlertState({
        title: "No Linked Courses",
        description:
          "Use Fit Manually on each item to place it into a custom time slot.",
        tone: "info",
      });
      return;
    }

    const requestSnapshot = {
      usedCourseIds: courseIds,
      usedStart: formatTimeShort(data.settings.preferredStartTime),
      usedEnd: formatTimeShort(data.settings.preferredEndTime),
      usedTarget: data.settings.dailyTargetDuration,
      usedFocus: data.settings.focusBlockDuration,
      usedBreak: data.settings.defaultBreakDuration,
    };

    setSchedulingOverflow(true);
    try {
      const res = await api.post<{
        revisionNumber: number;
        totalScheduledMinutes: number;
        deferred: DeferredItem[];
      }>("/planner/generate", {
        planDate: targetDate,
        availableStartTime: requestSnapshot.usedStart,
        availableEndTime: requestSnapshot.usedEnd,
        targetDuration: requestSnapshot.usedTarget,
        focusBlockDuration: requestSnapshot.usedFocus,
        defaultBreakDuration: requestSnapshot.usedBreak,
        replaceExisting: false,
        courseIds: requestSnapshot.usedCourseIds,
      });

      setSelectedDate(targetDate);
      setView("day");
      syncUrl(targetDate, "day");
      await fetchRange(targetDate);

      if (res.data.deferred.length > 0) {
        setDeferredBanner({
          planDate: targetDate,
          revisionNumber: res.data.revisionNumber,
          items: res.data.deferred,
          ...requestSnapshot,
        });
        setOverflowDate(shiftDateString(targetDate, 1));
      } else {
        setDeferredBanner(null);
        setAlertState({
          title: "Overflow Scheduled",
          description: `Scheduled ${formatMinutes(res.data.totalScheduledMinutes)} on ${formatDisplayDate(targetDate)} for the deferred course(s) (revision #${res.data.revisionNumber}).`,
          tone: "info",
        });
      }
    } catch (err) {
      const isConflict =
        typeof err === "object" &&
        err !== null &&
        "response" in err &&
        (err as { response?: { status?: number; data?: { code?: string } } })
          .response?.status === 409 &&
        (err as { response?: { data?: { code?: string } } }).response?.data
          ?.code === "PLAN_EXISTS";

      if (isConflict) {
        const fresh = await fetchRange(targetDate);
        const existingTargetPlan = fresh?.plans.find(
          (p) => p.planDate === targetDate,
        );
        setDeferredBanner(null);
        setSelectedDate(targetDate);
        setView("day");
        syncUrl(targetDate, "day");
        setGenStart(
          formatTimeShort(
            existingTargetPlan?.availableStartTime ??
              data.settings.preferredStartTime,
          ),
        );
        setGenEnd(
          formatTimeShort(
            existingTargetPlan?.availableEndTime ??
              data.settings.preferredEndTime,
          ),
        );
        setGenTarget(
          String(
            existingTargetPlan?.targetDuration ??
              data.settings.dailyTargetDuration,
          ),
        );
        setGenFocus(String(data.settings.focusBlockDuration));
        setGenBreak(String(data.settings.defaultBreakDuration));
        setGenCourseIds(courseIds);
        setGenError(null);
        setGenNotice(
          `${formatDisplayDate(targetDate)} already has a schedule. Pre-selected the deferred course(s) below so you can review and regenerate safely.`,
        );
        setGenOpen(true);
        return;
      }

      setAlertState({
        title: "Could Not Schedule Overflow",
        description: getApiErrorMessage(
          err,
          "Failed to generate a schedule for the selected date.",
        ),
        tone: "error",
      });
    } finally {
      setSchedulingOverflow(false);
    }
  };

  const openFitManually = (item: DeferredItem) => {
    setEditingAct(null);
    setPendingManualDeferredId(item.id);
    setActCourseId(item.courseId ?? "none");
    setActModuleId(item.moduleId ?? "none");
    setActTitle(item.title);
    setActType(item.activityType);

    const last = activePlan?.activities[activePlan.activities.length - 1];
    const rawStart =
      last?.endTime ??
      formatTimeShort(
        activePlan?.availableStartTime ?? data.settings.preferredStartTime,
      );
    const startMins = Math.min(23 * 60 + 54, timeToMinutes(rawStart));
    const focusCap = Math.max(15, data.settings.focusBlockDuration || 60);
    const slotDuration = Math.max(5, Math.min(item.remainingMinutes, focusCap));
    const endMins = Math.min(23 * 60 + 59, startMins + slotDuration);

    setActStart(minutesToTime(startMins));
    setActEnd(minutesToTime(endMins));
    setActPriority(item.priority);
    setActStatus("pending");
    setActError(null);
    setActOpen(true);
  };

  const openAddActivity = () => {
    setEditingAct(null);
    setPendingManualDeferredId(null);
    setActCourseId("none");
    setActModuleId("none");
    setActTitle("");
    setActType("online_course");
    // Suggest starting right after the last scheduled block, else preferred start time
    const last = activePlan?.activities[activePlan.activities.length - 1];
    const rawStart =
      last?.endTime ??
      formatTimeShort(
        activePlan?.availableStartTime ?? data.settings.preferredStartTime,
      );
    const startMins = Math.min(23 * 60 + 54, timeToMinutes(rawStart));
    const endMins = Math.min(23 * 60 + 59, startMins + 50);

    setActStart(minutesToTime(startMins));
    setActEnd(minutesToTime(endMins));
    setActPriority("medium");
    setActStatus("pending");
    setActError(null);
    setActOpen(true);
  };

  const openEditActivity = (activity: PlannerActivityDTO) => {
    setEditingAct(activity);
    setPendingManualDeferredId(null);
    setActCourseId(activity.courseId ?? "none");
    setActModuleId(activity.moduleId ?? "none");
    setActTitle(activity.title);
    setActType(activity.activityType);
    setActStart(activity.startTime);
    setActEnd(activity.endTime);
    setActPriority(activity.priority);
    setActStatus(activity.status);
    setActError(null);
    setActOpen(true);
  };

  const submitActivity = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setActSubmitting(true);
    setActError(null);

    try {
      if (editingAct) {
        await api.patch(`/planner/activities/${editingAct.id}`, {
          title: actTitle,
          activityType: actType,
          startTime: actStart,
          endTime: actEnd,
          priority: actPriority,
          status: actStatus,
        });
      } else {
        await api.post("/planner/activities", {
          dailyPlanId: activePlan?.id,
          planDate: selectedDate,
          courseId: actCourseId === "none" ? null : actCourseId,
          moduleId: actModuleId === "none" ? null : actModuleId,
          title: actTitle,
          activityType: actType,
          startTime: actStart,
          endTime: actEnd,
          priority: actPriority,
        });

        if (pendingManualDeferredId) {
          setDeferredBanner((prev) => {
            if (!prev) return null;
            const remaining = prev.items.filter(
              (item) => item.id !== pendingManualDeferredId,
            );
            return remaining.length > 0 ? { ...prev, items: remaining } : null;
          });
          setPendingManualDeferredId(null);
        }
      }
      setActOpen(false);
      await fetchRange(selectedDate);
    } catch (err) {
      setActError(getApiErrorMessage(err, "Failed to save activity."));
    } finally {
      setActSubmitting(false);
    }
  };

  const quickUpdateStatus = async (
    activity: PlannerActivityDTO,
    nextStatus: ActivityStatus,
  ) => {
    setBusyActivityId(activity.id);
    try {
      await api.patch(`/planner/activities/${activity.id}`, {
        status: nextStatus,
      });
      await fetchRange(selectedDate);
    } catch (err) {
      setAlertState({
        title: "Could Not Update Activity",
        description: getApiErrorMessage(err, "Failed to update status."),
        tone: "error",
      });
    } finally {
      setBusyActivityId(null);
    }
  };

  const confirmPostpone = async () => {
    if (!activityToPostpone) return;
    setPostponing(true);
    try {
      await api.patch(`/planner/activities/${activityToPostpone.id}`, {
        status: "postponed",
      });
      setActivityToPostpone(null);
      await fetchRange(selectedDate);
    } catch (err) {
      setActivityToPostpone(null);
      setAlertState({
        title: "Could Not Postpone Activity",
        description: getApiErrorMessage(err, "Failed to postpone activity."),
        tone: "error",
      });
    } finally {
      setPostponing(false);
    }
  };

  const confirmDelete = async () => {
    if (!activityToDelete) return;
    setDeleting(true);
    try {
      await api.delete(`/planner/activities/${activityToDelete.id}`);
      setActivityToDelete(null);
      await fetchRange(selectedDate);
    } catch (err) {
      setActivityToDelete(null);
      setAlertState({
        title: "Could Not Delete Activity",
        description: getApiErrorMessage(err, "Failed to delete activity."),
        tone: "error",
      });
    } finally {
      setDeleting(false);
    }
  };

  const todayStr = getTodayInTimeZone(timeZone);

  return (
    <div className="space-y-6">
      {/* Header & actions */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Planner</h1>
          <p className="text-sm text-muted-foreground">
            {view === "day"
              ? `${formatDisplayDate(selectedDate, { weekday: "long", month: "long", day: "numeric", year: "numeric" })} · ${timeZone}`
              : `Week of ${formatDisplayDate(weekDates[0])} – ${formatDisplayDate(weekDates[6])} · ${timeZone}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border bg-background p-0.5">
            <Button
              size="sm"
              variant={view === "day" ? "default" : "ghost"}
              onClick={() => handleViewChange("day")}
            >
              Day
            </Button>
            <Button
              size="sm"
              variant={view === "week" ? "default" : "ghost"}
              onClick={() => handleViewChange("week")}
            >
              Week
            </Button>
          </div>

          <Button variant="outline" size="sm" onClick={openAddActivity}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add Activity
          </Button>
          <Button size="sm" onClick={openGenerateDialog}>
            <Sparkles className="mr-1.5 h-4 w-4" />
            Generate Schedule
          </Button>
        </div>
      </div>

      {/* Date navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background p-2.5">
        <div className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="icon"
            onClick={() =>
              handleDateChange(
                shiftDateString(selectedDate, view === "day" ? -1 : -7),
              )
            }
            aria-label={view === "day" ? "Previous day" : "Previous week"}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => handleDateChange(todayStr)}
          >
            Today
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() =>
              handleDateChange(
                shiftDateString(selectedDate, view === "day" ? 1 : 7),
              )
            }
            aria-label={view === "day" ? "Next day" : "Next week"}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-muted-foreground" />
          <Input
            type="date"
            value={selectedDate}
            onChange={(e) => handleDateChange(e.target.value)}
            className="h-9 w-auto"
          />
        </div>
      </div>

      {/* Actionable overflow / deferred panel */}
      {deferredBanner && deferredBanner.planDate === selectedDate && (
        <Card className="border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/20">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400" />
                <div>
                  <CardTitle className="text-sm font-semibold text-amber-900 dark:text-amber-100">
                    {deferredBanner.items.length} item(s) didn&apos;t fit (
                    {formatMinutes(deferredSummary.totalMinutes)} left over)
                  </CardTitle>
                  <CardDescription className="text-xs text-amber-800 dark:text-amber-200/90">
                    Saved safely in your backlog (revision #
                    {deferredBanner.revisionNumber}). Choose how to handle them:
                  </CardDescription>
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setDeferredBanner(null)}
              >
                Dismiss
              </Button>
            </div>
          </CardHeader>

          <CardContent className="space-y-4 pt-0">
            <ul className="space-y-2 text-xs text-amber-900 dark:text-amber-100">
              {deferredBanner.items.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-col gap-2 rounded-md border border-amber-200/80 bg-background/80 p-2.5 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900/60"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">{item.title}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {item.courseName && item.courseName !== item.title
                        ? `${item.courseName} · `
                        : ""}
                      {formatMinutes(item.remainingMinutes)} left ·{" "}
                      {PRIORITY_STYLES[item.priority].label} priority
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="shrink-0"
                    onClick={() => openFitManually(item)}
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" />
                    Fit Manually
                  </Button>
                </li>
              ))}
            </ul>

            <div className="flex flex-col gap-2 border-t border-amber-200/80 pt-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between dark:border-amber-900/60">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={schedulingOverflow}
                  onClick={handleExtendAndRerun}
                >
                  <Clock className="mr-1.5 h-3.5 w-3.5" />
                  Extend &amp; Re-run
                </Button>
                {deferredSummary.courseIds.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={schedulingOverflow}
                    onClick={handleFocusOverflowOnly}
                  >
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                    Focus Only These Today
                  </Button>
                )}
              </div>

              {deferredSummary.courseIds.length > 0 && (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <Input
                    type="date"
                    aria-label="Date to schedule deferred courses"
                    value={overflowDate}
                    onChange={(e) => setOverflowDate(e.target.value)}
                    className="h-8 w-full min-w-0 bg-background sm:w-auto"
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={schedulingOverflow}
                    onClick={handleScheduleOverflow}
                  >
                    {schedulingOverflow ? "Scheduling..." : "Schedule Overflow"}
                    <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                  </Button>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {view === "day" ? (
        <div className="space-y-5">
          {/* Day summary bar */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardContent className="py-4">
                <p className="text-xs text-muted-foreground">Study Window</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">
                  {formatTimeShort(
                    activePlan?.availableStartTime ??
                      data.settings.preferredStartTime,
                  )}{" "}
                  –{" "}
                  {formatTimeShort(
                    activePlan?.availableEndTime ??
                      data.settings.preferredEndTime,
                  )}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="py-4">
                <p className="text-xs text-muted-foreground">
                  Scheduled vs Target
                </p>
                <p className="mt-1 text-lg font-semibold tabular-nums">
                  {formatMinutes(daySummary.plannedMinutes)} /{" "}
                  {formatMinutes(dayTarget)}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="py-4">
                <p className="text-xs text-muted-foreground">
                  Completed Progress
                </p>
                <div className="mt-1 flex items-center gap-2">
                  <span className="text-lg font-semibold tabular-nums">
                    {formatMinutes(daySummary.completedMinutes)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    ({daySummary.completedStudy}/{daySummary.totalStudy} blocks)
                  </span>
                </div>
                <Progress value={dayProgressPct} className="mt-2 h-1.5" />
              </CardContent>
            </Card>

            <Card>
              <CardContent className="py-4">
                <p className="text-xs text-muted-foreground">
                  Breaks & Postponed
                </p>
                <p className="mt-1 text-lg font-semibold tabular-nums">
                  {formatMinutes(daySummary.breakMinutes)} breaks
                </p>
                <p className="text-xs text-muted-foreground">
                  {daySummary.postponedCount} postponed
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Daily agenda */}
          {loadingRange ? (
            <div className="space-y-3">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-24 animate-pulse rounded-xl bg-muted"
                />
              ))}
            </div>
          ) : !activePlan || activePlan.activities.length === 0 ? (
            <Card className="border-dashed">
              <CardContent className="py-12 text-center">
                <p className="text-sm text-muted-foreground">
                  No schedule for {formatDisplayDate(selectedDate)} yet.
                </p>
                {data.courses.length === 0 ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Add an active course in{" "}
                    <Link href="/learning" className="underline">
                      My Learning
                    </Link>{" "}
                    first, or add a manual activity below.
                  </p>
                ) : null}
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <Button variant="outline" onClick={openAddActivity}>
                    <Plus className="mr-1.5 h-4 w-4" />
                    Add Activity
                  </Button>
                  <Button onClick={openGenerateDialog}>
                    <Sparkles className="mr-1.5 h-4 w-4" />
                    Generate Schedule
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {activePlan.activities.map((activity) => {
                const isBreak = activity.activityType === "break";
                const isDone = activity.status === "completed";
                const statusBadge = ACTIVITY_STATUS_STYLES[activity.status];
                const priorityBadge = PRIORITY_STYLES[activity.priority];
                const busy = busyActivityId === activity.id;

                return (
                  <Card
                    key={activity.id}
                    className={
                      isBreak
                        ? "border-dashed bg-muted/40"
                        : activity.status === "skipped" ||
                            activity.status === "postponed"
                          ? "opacity-75"
                          : undefined
                    }
                  >
                    <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-start gap-3">
                        <div className="w-24 shrink-0 text-xs font-medium tabular-nums text-muted-foreground sm:pt-0.5">
                          <p className="text-sm font-semibold text-foreground">
                            {activity.startTime}
                          </p>
                          <p>to {activity.endTime}</p>
                          <p className="mt-0.5 inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {formatMinutes(activity.durationMinutes)}
                          </p>
                        </div>

                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            {isBreak && (
                              <Coffee className="h-4 w-4 text-muted-foreground" />
                            )}
                            <p
                              className={
                                isDone
                                  ? "font-medium line-through text-muted-foreground"
                                  : "font-medium"
                              }
                            >
                              {activity.title}
                            </p>
                          </div>

                          {activity.courseName && (
                            <p className="text-xs text-muted-foreground">
                              {activity.courseName}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <Badge variant="outline">
                              {ACTIVITY_TYPE_LABELS[activity.activityType]}
                            </Badge>
                            {!isBreak && (
                              <Badge className={priorityBadge.className}>
                                {priorityBadge.label}
                              </Badge>
                            )}
                            <Badge className={statusBadge.className}>
                              {statusBadge.label}
                            </Badge>
                            {activity.postponedCount > 0 && (
                              <Badge
                                variant="outline"
                                className="text-amber-700"
                              >
                                Postponed {activity.postponedCount}×
                              </Badge>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1 sm:shrink-0">
                        {!isBreak && (
                          <>
                            <Button
                              variant="ghost"
                              size="icon"
                              disabled={busy}
                              title={isDone ? "Mark pending" : "Mark completed"}
                              aria-label={
                                isDone ? "Mark pending" : "Mark completed"
                              }
                              onClick={() =>
                                quickUpdateStatus(
                                  activity,
                                  isDone ? "pending" : "completed",
                                )
                              }
                            >
                              <CheckCircle2
                                className={
                                  isDone
                                    ? "h-4 w-4 text-emerald-600"
                                    : "h-4 w-4"
                                }
                              />
                            </Button>

                            {activity.status !== "postponed" && (
                              <Button
                                variant="ghost"
                                size="icon"
                                disabled={busy}
                                title="Postpone"
                                aria-label="Postpone activity"
                                onClick={() => setActivityToPostpone(activity)}
                              >
                                <FastForward className="h-4 w-4 text-amber-600" />
                              </Button>
                            )}

                            {activity.status !== "skipped" && (
                              <Button
                                variant="ghost"
                                size="icon"
                                disabled={busy}
                                title="Skip"
                                aria-label="Skip activity"
                                onClick={() =>
                                  quickUpdateStatus(activity, "skipped")
                                }
                              >
                                <SkipForward className="h-4 w-4" />
                              </Button>
                            )}
                          </>
                        )}

                        <Button
                          variant="ghost"
                          size="icon"
                          title="Edit"
                          aria-label={`Edit ${activity.title}`}
                          onClick={() => openEditActivity(activity)}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Delete"
                          aria-label={`Delete ${activity.title}`}
                          onClick={() => setActivityToDelete(activity)}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Weekly calendar view */
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-7">
          {weekDates.map((dateStr) => {
            const plan = planMap.get(dateStr);
            const summary = summarizePlan(plan);
            const isToday = dateStr === todayStr;
            const isSelected = dateStr === selectedDate;

            return (
              <Card
                key={dateStr}
                className={
                  isSelected
                    ? "border-primary ring-1 ring-primary/20"
                    : undefined
                }
              >
                <CardHeader className="p-3 pb-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDate(dateStr);
                      setView("day");
                      syncUrl(dateStr, "day");
                    }}
                    className="flex w-full items-center justify-between text-left hover:underline"
                  >
                    <span className="text-xs font-semibold">
                      {formatDisplayDate(dateStr, {
                        weekday: "short",
                        day: "numeric",
                      })}
                    </span>
                    {isToday && (
                      <Badge className="px-1.5 py-0 text-[10px]">Today</Badge>
                    )}
                  </button>
                  <CardDescription className="text-[11px] tabular-nums">
                    {plan
                      ? `${formatMinutes(summary.plannedMinutes)} planned`
                      : "No plan"}
                  </CardDescription>
                </CardHeader>

                <CardContent className="space-y-1.5 p-3 pt-0">
                  {plan && plan.activities.length > 0 ? (
                    plan.activities
                      .filter((a) => a.activityType !== "break")
                      .slice(0, 5)
                      .map((act) => (
                        <div
                          key={act.id}
                          className={
                            act.status === "completed"
                              ? "rounded-md bg-emerald-50 px-2 py-1 text-[11px] text-emerald-800 line-through"
                              : act.status === "postponed"
                                ? "rounded-md bg-amber-50 px-2 py-1 text-[11px] text-amber-800"
                                : "rounded-md bg-muted px-2 py-1 text-[11px]"
                          }
                        >
                          <p className="tabular-nums text-[10px] text-muted-foreground">
                            {act.startTime}
                          </p>
                          <p className="truncate font-medium">{act.title}</p>
                        </div>
                      ))
                  ) : (
                    <p className="py-4 text-center text-[11px] text-muted-foreground">
                      Empty
                    </p>
                  )}

                  {plan &&
                    plan.activities.filter((a) => a.activityType !== "break")
                      .length > 5 && (
                      <p className="text-center text-[10px] text-muted-foreground">
                        +
                        {plan.activities.filter(
                          (a) => a.activityType !== "break",
                        ).length - 5}{" "}
                        more
                      </p>
                    )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Generate Schedule Dialog */}
      <Dialog
        open={genOpen}
        onOpenChange={(open) => {
          if (!genSubmitting) {
            setGenOpen(open);
            if (!open) setGenNotice(null);
          }
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Generate Schedule</DialogTitle>
            <DialogDescription>
              Choose which courses to schedule and set your study window for{" "}
              {formatDisplayDate(selectedDate)} ({timeZone}).
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitGenerate(false);
            }}
            className="space-y-4"
          >
            {genNotice && (
              <p className="rounded-md border border-amber-300/70 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
                {genNotice}
              </p>
            )}

            {genError && (
              <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {genError}
              </p>
            )}

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label>
                  Courses to Schedule ({genCourseIds.length} of{" "}
                  {selectableCourses.length})
                </Label>
                {selectableCourses.length > 0 && (
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() =>
                        setGenCourseIds(selectableCourses.map((c) => c.id))
                      }
                      className="font-medium text-primary hover:underline"
                    >
                      Select all
                    </button>
                    <span className="text-muted-foreground">·</span>
                    <button
                      type="button"
                      onClick={() => setGenCourseIds([])}
                      className="text-muted-foreground hover:text-foreground hover:underline"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>

              {selectableCourses.length === 0 ? (
                <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                  No incomplete courses found. Add a course in{" "}
                  <Link href="/learning" className="underline">
                    My Learning
                  </Link>{" "}
                  first.
                </p>
              ) : (
                <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-lg border p-2">
                  {selectableCourses.map((course) => {
                    const remainingModules = course.modules.filter(
                      (m) => m.status !== "completed",
                    ).length;

                    return (
                      <label
                        key={course.id}
                        className="flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 text-sm transition-colors hover:bg-muted/60"
                      >
                        <input
                          type="checkbox"
                          checked={genCourseIds.includes(course.id)}
                          onChange={() => toggleGenCourse(course.id)}
                          className="h-4 w-4 shrink-0 rounded border-input accent-primary"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{course.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {course.modules.length === 0
                              ? `${course.platform} · ${PRIORITY_STYLES[course.priority].label} priority`
                              : `${remainingModules} module${remainingModules === 1 ? "" : "s"} left · ${PRIORITY_STYLES[course.priority].label} priority`}
                          </p>
                        </div>
                        <Badge
                          variant="outline"
                          className="shrink-0 capitalize"
                        >
                          {course.status}
                        </Badge>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="gen-start">Available From</Label>
                <Input
                  id="gen-start"
                  type="time"
                  className="w-full min-w-0"
                  value={genStart}
                  onChange={(e) => setGenStart(e.target.value)}
                  required
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="gen-end">Available Until</Label>
                <Input
                  id="gen-end"
                  type="time"
                  className="w-full min-w-0"
                  value={genEnd}
                  onChange={(e) => setGenEnd(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="gen-target">Daily Target (min)</Label>
                <Input
                  id="gen-target"
                  type="number"
                  min={15}
                  max={960}
                  value={genTarget}
                  onChange={(e) => setGenTarget(e.target.value)}
                  required
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="gen-focus">Focus Block (min)</Label>
                <Input
                  id="gen-focus"
                  type="number"
                  min={15}
                  max={180}
                  value={genFocus}
                  onChange={(e) => setGenFocus(e.target.value)}
                  required
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="gen-break">Break (min)</Label>
                <Input
                  id="gen-break"
                  type="number"
                  min={0}
                  max={180}
                  value={genBreak}
                  onChange={(e) => setGenBreak(e.target.value)}
                  required
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={genSubmitting}
                onClick={() => {
                  setGenOpen(false);
                  setGenNotice(null);
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={genSubmitting || genCourseIds.length === 0}
              >
                {genSubmitting ? "Generating..." : "Generate Plan"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add / Edit Activity Dialog */}
      <Dialog open={actOpen} onOpenChange={setActOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingAct ? "Edit Activity" : "Add Scheduled Activity"}
            </DialogTitle>
            <DialogDescription>
              Overlapping active slots on {formatDisplayDate(selectedDate)} are
              automatically blocked.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={submitActivity} className="space-y-4">
            {actError && (
              <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {actError}
              </p>
            )}

            {!editingAct && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="min-w-0 space-y-1.5">
                  <Label>Course (optional)</Label>
                  <Select
                    value={actCourseId}
                    onValueChange={(value) => {
                      const nextId = value ?? "none";
                      setActCourseId(nextId);
                      setActModuleId("none");
                      const course = data.courses.find((c) => c.id === nextId);
                      if (course && !actTitle.trim()) {
                        setActTitle(course.name);
                      }
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="None / Standalone">
                        {selectedActCourseLabel}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None / Standalone</SelectItem>
                      {data.courses.map((course) => (
                        <SelectItem key={course.id} value={course.id}>
                          {course.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="min-w-0 space-y-1.5">
                  <Label>Module (optional)</Label>
                  <Select
                    value={actModuleId}
                    disabled={!selectedCourseObj}
                    onValueChange={(value) => {
                      const nextId = value ?? "none";
                      setActModuleId(nextId);
                      const mod = selectedCourseObj?.modules.find(
                        (m) => m.id === nextId,
                      );
                      if (mod) {
                        setActTitle(mod.title);
                      }
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="None">
                        {selectedActModuleLabel}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      {(selectedCourseObj?.modules ?? []).map((mod) => (
                        <SelectItem key={mod.id} value={mod.id}>
                          {mod.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="act-title">Title</Label>
              <Input
                id="act-title"
                value={actTitle}
                onChange={(e) => setActTitle(e.target.value)}
                placeholder="e.g. Read Chapter 4 on Indexing"
                required
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <Label>Activity Type</Label>
                <Select
                  value={actType}
                  onValueChange={(v) => {
                    if (v) setActType(v as ActivityType);
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue>{ACTIVITY_TYPE_LABELS[actType]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(ACTIVITY_TYPE_LABELS).map(
                      ([key, label]) => (
                        <SelectItem key={key} value={key}>
                          {label}
                        </SelectItem>
                      ),
                    )}
                  </SelectContent>
                </Select>
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label>Priority</Label>
                <Select
                  value={actPriority}
                  onValueChange={(v) => {
                    if (v) setActPriority(v as Priority);
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue>
                      {PRIORITY_STYLES[actPriority].label}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">Low</SelectItem>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="high">High</SelectItem>
                    <SelectItem value="critical">Critical</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="act-start">Start Time</Label>
                <Input
                  id="act-start"
                  type="time"
                  className="w-full min-w-0"
                  value={actStart}
                  onChange={(e) => setActStart(e.target.value)}
                  required
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="act-end">End Time</Label>
                <Input
                  id="act-end"
                  type="time"
                  className="w-full min-w-0"
                  value={actEnd}
                  onChange={(e) => setActEnd(e.target.value)}
                  required
                />
              </div>
            </div>

            {editingAct && (
              <div className="min-w-0 space-y-1.5">
                <Label>Status</Label>
                <Select
                  value={actStatus}
                  onValueChange={(v) => {
                    if (v) setActStatus(v as ActivityStatus);
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue>
                      {ACTIVITY_STATUS_STYLES[actStatus].label}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(ACTIVITY_STATUS_STYLES).map(([key, s]) => (
                      <SelectItem key={key} value={key}>
                        {s.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setActOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={actSubmitting}>
                {actSubmitting
                  ? "Saving..."
                  : editingAct
                    ? "Save Changes"
                    : "Add Activity"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Custom Confirmation & Alert Modals */}
      <ConfirmDialog
        open={regenConfirmOpen}
        onOpenChange={setRegenConfirmOpen}
        title="Regenerate Today's Schedule?"
        description={`Pending blocks for this date will be replaced using ${genCourseIds.length} selected course(s). Completed, in-progress, skipped, and postponed items will be preserved, and a new revision will be saved.`}
        confirmLabel="Regenerate Plan"
        loading={genSubmitting}
        onConfirm={() => submitGenerate(true)}
      />

      <ConfirmDialog
        open={activityToPostpone !== null}
        onOpenChange={(open) => {
          if (!open) setActivityToPostpone(null);
        }}
        title="Postpone Activity"
        description={
          activityToPostpone
            ? `Postpone "${activityToPostpone.title}"? Its postponement counter will increase so the scheduler boosts its priority next time.`
            : ""
        }
        confirmLabel="Postpone"
        loading={postponing}
        onConfirm={confirmPostpone}
      />

      <ConfirmDialog
        open={activityToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setActivityToDelete(null);
        }}
        title="Delete Scheduled Activity"
        description={
          activityToDelete
            ? `Remove "${activityToDelete.title}" (${activityToDelete.startTime}–${activityToDelete.endTime}) from this day's plan?`
            : ""
        }
        confirmLabel="Delete Activity"
        variant="destructive"
        loading={deleting}
        onConfirm={confirmDelete}
      />

      <AlertModal
        open={alertState !== null}
        onOpenChange={(open) => {
          if (!open) setAlertState(null);
        }}
        title={alertState?.title ?? "Notice"}
        description={alertState?.description ?? ""}
        tone={alertState?.tone ?? "info"}
      />
    </div>
  );
};

export default PlannerClient;
