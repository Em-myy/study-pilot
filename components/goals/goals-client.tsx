"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  Pencil,
  Plus,
  RotateCcw,
  Target,
  Trash2,
  XCircle,
} from "lucide-react";
import { api, getApiErrorMessage } from "@/lib/api";
import {
  formatMinutes,
  GOAL_STATUS_STYLES,
  GOAL_TYPE_LABELS,
  type GoalStatus,
  type GoalType,
} from "@/lib/format";
import type { GoalDTO, GoalsPageData } from "@/lib/queries/goals";
import { formatDisplayDate } from "@/lib/timezone";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AlertModal, ConfirmDialog } from "../layout/confirm-dialog";

type StatusFilter = "all" | GoalStatus;

const GOAL_TYPE_OPTIONS: GoalType[] = ["daily", "weekly", "course_milestone"];
const FILTER_OPTIONS: StatusFilter[] = [
  "all",
  "active",
  "achieved",
  "missed",
  "cancelled",
];

const formatWindowText = (goal: GoalDTO): string => {
  if (
    goal.goalType === "daily" &&
    (!goal.progress.windowEnd ||
      goal.progress.windowEnd === goal.progress.windowStart)
  ) {
    return formatDisplayDate(goal.progress.windowStart);
  }
  if (goal.progress.windowEnd) {
    return `${formatDisplayDate(goal.progress.windowStart)} – ${formatDisplayDate(goal.progress.windowEnd)}`;
  }
  return `Since ${formatDisplayDate(goal.progress.windowStart)}`;
};

const GoalsClient = ({ initialData }: { initialData: GoalsPageData }) => {
  const [goals, setGoals] = useState<GoalDTO[]>(initialData.goals);
  const [filter, setFilter] = useState<StatusFilter>("all");

  // Create / Edit dialog state
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<GoalDTO | null>(null);
  const [courseId, setCourseId] = useState("none");
  const [goalType, setGoalType] = useState<GoalType>("weekly");
  const [targetHours, setTargetHours] = useState("5");
  const [targetMins, setTargetMins] = useState("0");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Confirm delete & alerts
  const [goalToDelete, setGoalToDelete] = useState<GoalDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [alertState, setAlertState] = useState<{
    title: string;
    description: string;
    tone: "error" | "info";
  } | null>(null);

  const selectedCourseLabel = useMemo(() => {
    if (courseId === "none") return "All courses";
    return (
      initialData.courses.find((course) => course.id === courseId)?.name ??
      "All courses"
    );
  }, [courseId, initialData.courses]);

  const counts = useMemo<Record<StatusFilter, number>>(() => {
    return {
      all: goals.length,
      active: goals.filter((g) => g.status === "active").length,
      achieved: goals.filter((g) => g.status === "achieved").length,
      missed: goals.filter((g) => g.status === "missed").length,
      cancelled: goals.filter((g) => g.status === "cancelled").length,
    };
  }, [goals]);

  const filteredGoals = useMemo(() => {
    if (filter === "all") return goals;
    return goals.filter((g) => g.status === filter);
  }, [goals, filter]);

  const openCreateDialog = () => {
    setEditingGoal(null);
    setCourseId("none");
    setGoalType("weekly");
    setTargetHours("5");
    setTargetMins("0");
    setStartDate("");
    setEndDate("");
    setFormError(null);
    setDialogOpen(true);
  };

  const openEditDialog = (goal: GoalDTO) => {
    setEditingGoal(goal);
    setCourseId(goal.courseId ?? "none");
    setGoalType(goal.goalType);
    setTargetHours(String(Math.floor(goal.targetDuration / 60)));
    setTargetMins(String(goal.targetDuration % 60));
    setStartDate(goal.startDate ?? "");
    setEndDate(goal.endDate ?? "");
    setFormError(null);
    setDialogOpen(true);
  };

  const refreshGoals = async () => {
    const res = await api.get<GoalsPageData>("/goals");
    setGoals(res.data.goals);
  };

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const hoursNum = Number(targetHours || "0");
    const minsNum = Number(targetMins || "0");
    if (
      !Number.isFinite(hoursNum) ||
      !Number.isFinite(minsNum) ||
      hoursNum < 0 ||
      minsNum < 0 ||
      minsNum >= 60
    ) {
      setFormError("Enter valid hours (0+) and minutes (0–59).");
      return;
    }

    const totalMinutes = Math.round(hoursNum * 60 + minsNum);
    if (totalMinutes < 15) {
      setFormError("Target must be at least 15 minutes.");
      return;
    }

    if (startDate && endDate && endDate < startDate) {
      setFormError("End date must be on or after start date.");
      return;
    }

    setSaving(true);
    setFormError(null);

    const payload = {
      courseId: courseId === "none" ? null : courseId,
      goalType,
      targetDuration: totalMinutes,
      startDate: startDate || null,
      endDate: endDate || null,
    };

    try {
      if (editingGoal) {
        const res = await api.patch<{ goal: GoalDTO | null }>(
          `/goals/${editingGoal.id}`,
          payload,
        );
        if (res.data.goal) {
          setGoals((prev) =>
            prev.map((g) => (g.id === editingGoal.id ? res.data.goal! : g)),
          );
        } else {
          await refreshGoals();
        }
      } else {
        const res = await api.post<{ goal: GoalDTO | null }>("/goals", payload);
        if (res.data.goal) {
          setGoals((prev) => [res.data.goal!, ...prev]);
        } else {
          await refreshGoals();
        }
      }
      setDialogOpen(false);
    } catch (err) {
      setFormError(getApiErrorMessage(err, "Could not save learning goal."));
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (goal: GoalDTO, nextStatus: GoalStatus) => {
    setUpdatingId(goal.id);
    try {
      const res = await api.patch<{ goal: GoalDTO | null }>(
        `/goals/${goal.id}`,
        { status: nextStatus },
      );
      if (res.data.goal) {
        setGoals((prev) =>
          prev.map((g) => (g.id === goal.id ? res.data.goal! : g)),
        );
      } else {
        await refreshGoals();
      }
    } catch (err) {
      setAlertState({
        title: "Status Update Failed",
        description: getApiErrorMessage(err, "Could not update goal status."),
        tone: "error",
      });
    } finally {
      setUpdatingId(null);
    }
  };

  const confirmDeleteGoal = async () => {
    if (!goalToDelete) return;
    setDeleting(true);
    try {
      await api.delete(`/goals/${goalToDelete.id}`);
      setGoals((prev) => prev.filter((g) => g.id !== goalToDelete.id));
      setGoalToDelete(null);
    } catch (err) {
      setGoalToDelete(null);
      setAlertState({
        title: "Delete Failed",
        description: getApiErrorMessage(err, "Could not delete goal."),
        tone: "error",
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Learning Goals</h1>
          <p className="text-sm text-muted-foreground">
            Track daily, weekly, and course milestone targets synced live with
            completed study sessions.
          </p>
        </div>

        <Button onClick={openCreateDialog}>
          <Plus className="mr-2 h-4 w-4" />
          New Goal
        </Button>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-2">
        {FILTER_OPTIONS.map((key) => (
          <Button
            key={key}
            type="button"
            size="sm"
            variant={filter === key ? "default" : "outline"}
            onClick={() => setFilter(key)}
          >
            {key === "all" ? "All" : GOAL_STATUS_STYLES[key].label} (
            {counts[key]})
          </Button>
        ))}
      </div>

      {/* Goals Grid */}
      {filteredGoals.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <Target className="mb-3 h-8 w-8 text-muted-foreground" />
            <p className="font-medium">No goals in this view</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {filter === "all"
                ? "Create your first learning goal to measure progress automatically."
                : "Switch filters or add a new goal."}
            </p>
            {filter === "all" && (
              <Button className="mt-4" onClick={openCreateDialog}>
                <Plus className="mr-2 h-4 w-4" />
                Create First Goal
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filteredGoals.map((goal) => {
            const statusStyle = GOAL_STATUS_STYLES[goal.status];
            const isBusy = updatingId === goal.id;

            return (
              <Card key={goal.id}>
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <CardTitle className="text-base">
                        {goal.displayName}
                      </CardTitle>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge className={statusStyle.className}>
                          {statusStyle.label}
                        </Badge>
                        <Badge variant="outline">
                          {GOAL_TYPE_LABELS[goal.goalType]}
                        </Badge>
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Edit goal"
                        onClick={() => openEditDialog(goal)}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Delete goal"
                        onClick={() => setGoalToDelete(goal)}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-medium tabular-nums">
                        {formatMinutes(goal.progress.actualMinutes)} /{" "}
                        {formatMinutes(goal.targetDuration)}
                      </span>
                      <span className="font-semibold tabular-nums">
                        {goal.progress.progressPercent}%
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={
                          goal.progress.isMet
                            ? "h-full rounded-full bg-emerald-600 transition-all"
                            : "h-full rounded-full bg-primary transition-all"
                        }
                        style={{ width: `${goal.progress.progressPercent}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="h-3.5 w-3.5" />
                        {formatWindowText(goal)}
                      </span>
                      <span className="tabular-nums">
                        {goal.progress.isMet
                          ? "Target reached"
                          : `${formatMinutes(goal.progress.remainingMinutes)} remaining`}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    {goal.status === "active" ? (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => handleStatusChange(goal, "achieved")}
                        >
                          <CheckCircle2 className="mr-1.5 h-3.5 w-3.5 text-emerald-600" />
                          Mark Achieved
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={isBusy}
                          onClick={() => handleStatusChange(goal, "missed")}
                        >
                          <AlertCircle className="mr-1.5 h-3.5 w-3.5 text-rose-600" />
                          Mark Missed
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={isBusy}
                          onClick={() => handleStatusChange(goal, "cancelled")}
                        >
                          <XCircle className="mr-1.5 h-3.5 w-3.5" />
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => handleStatusChange(goal, "active")}
                      >
                        <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                        Reactivate
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Create / Edit Goal Modal */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!saving) setDialogOpen(open);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingGoal ? "Edit Learning Goal" : "New Learning Goal"}
            </DialogTitle>
            <DialogDescription>
              Progress updates automatically from completed study sessions.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSave} className="space-y-4">
            {formError && (
              <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {formError}
              </p>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <Label>Goal Type</Label>
                <Select
                  value={goalType}
                  onValueChange={(v) => {
                    if (v) setGoalType(v as GoalType);
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue>{GOAL_TYPE_LABELS[goalType]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {GOAL_TYPE_OPTIONS.map((t) => (
                      <SelectItem key={t} value={t}>
                        {GOAL_TYPE_LABELS[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label>Course (optional)</Label>
                <Select
                  value={courseId}
                  onValueChange={(value) => setCourseId(value ?? "none")}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="All courses">
                      {selectedCourseLabel}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">All courses</SelectItem>
                    {initialData.courses.map((course) => (
                      <SelectItem key={course.id} value={course.id}>
                        {course.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="goal-hours">Target Hours</Label>
                <Input
                  id="goal-hours"
                  type="number"
                  min={0}
                  max={1000}
                  value={targetHours}
                  onChange={(e) => setTargetHours(e.target.value)}
                />
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="goal-mins">Extra Minutes</Label>
                <Input
                  id="goal-mins"
                  type="number"
                  min={0}
                  max={59}
                  value={targetMins}
                  onChange={(e) => setTargetMins(e.target.value)}
                />
              </div>
            </div>

            <div className="flex flex-col gap-4">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="goal-start">
                  Start Date
                  {goalType === "course_milestone" ? "" : " (optional)"}
                </Label>
                <Input
                  id="goal-start"
                  type="date"
                  className="w-full min-w-0"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="goal-end">End Date (optional)</Label>
                <Input
                  id="goal-end"
                  type="date"
                  className="w-full min-w-0"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving
                  ? "Saving..."
                  : editingGoal
                    ? "Save Changes"
                    : "Create Goal"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Goal Confirm Modal */}
      <ConfirmDialog
        open={goalToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setGoalToDelete(null);
        }}
        title="Delete Learning Goal"
        description={
          goalToDelete
            ? `Delete "${goalToDelete.displayName}"? Your underlying study sessions remain intact.`
            : ""
        }
        confirmLabel="Delete Goal"
        variant="destructive"
        loading={deleting}
        onConfirm={confirmDeleteGoal}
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

export default GoalsClient;
