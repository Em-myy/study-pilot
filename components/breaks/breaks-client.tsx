"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Clock,
  Coffee,
  Eye,
  History,
  Pencil,
  Trash2,
  XCircle,
} from "lucide-react";
import { api, getApiErrorMessage } from "@/lib/api";

import {
  ACTIVITY_STATUS_STYLES,
  ACTIVITY_TYPE_LABELS,
  BREAK_STATUS_STYLES,
  formatMinutes,
  formatTimeShort,
} from "@/lib/format";
import { formatDisplayDate, formatTimeInZone } from "@/lib/timezone";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { cn } from "cn";
import { AlertModal, ConfirmDialog } from "../layout/confirm-dialog";
import {
  BreakPreviewResult,
  BreakRequestDTO,
  BreaksPageData,
  RevisionDTO,
} from "@/lib/queries/breaks";

const addMinutesToHHMM = (time: string, delta: number): string => {
  const [h, m] = time.slice(0, 5).split(":").map(Number);
  const clamped = Math.max(0, Math.min(23 * 60 + 59, h * 60 + m + delta));
  return `${String(Math.floor(clamped / 60)).padStart(2, "0")}:${String(
    clamped % 60,
  ).padStart(2, "0")}`;
};

const formatCountdown = (remainingMs: number): string => {
  const totalSecs = Math.max(0, Math.floor(remainingMs / 1000));
  const hrs = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
};

const sendBrowserNotification = (title: string, body: string, tag: string) => {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;

  try {
    new Notification(title, { body, tag });
  } catch {
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.ready
        .then((reg) =>
          reg.showNotification(title, {
            body,
            tag,
            data: { url: "/breaks" },
          }),
        )
        .catch(() => {});
    }
  }
};

const getEffectiveStatus = (
  item: BreakRequestDTO,
  nowMs: number | null,
): BreakRequestDTO["status"] => {
  if (
    nowMs === null ||
    item.status === "cancelled" ||
    item.status === "completed"
  ) {
    return item.status;
  }
  const startMs = new Date(item.startTimeIso).getTime();
  const endMs = new Date(item.endTimeIso).getTime();
  if (nowMs >= endMs) return "completed";
  if (nowMs >= startMs) return "active";
  return item.status;
};

const BreaksClient = ({ initialData }: { initialData: BreaksPageData }) => {
  const [data, setData] = useState<BreaksPageData>(initialData);
  const [selectedDate, setSelectedDate] = useState(initialData.selectedDate);
  const [tab, setTab] = useState<"breaks" | "revisions">("breaks");
  const [loadingDate, setLoadingDate] = useState(false);
  const [nowMs, setNowMs] = useState<number | null>(null);

  // Break request / edit form
  const [editingBreakId, setEditingBreakId] = useState<string | null>(null);
  const [startTime, setStartTime] = useState("13:00");
  const [endTime, setEndTime] = useState("13:30");
  const [reason, setReason] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [savingDirect, setSavingDirect] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Preview approval modal
  const [preview, setPreview] = useState<BreakPreviewResult | null>(null);
  const [approving, setApproving] = useState(false);

  // Revision diff modal
  const [viewingRevision, setViewingRevision] = useState<RevisionDTO | null>(
    null,
  );

  // Confirm & Alert modals
  const [breakToCancel, setBreakToCancel] = useState<BreakRequestDTO | null>(
    null,
  );
  const [breakToDelete, setBreakToDelete] = useState<BreakRequestDTO | null>(
    null,
  );
  const [actionLoading, setActionLoading] = useState(false);
  const [alertState, setAlertState] = useState<{
    title: string;
    description: string;
    tone: "error" | "info";
  } | null>(null);

  // Live timer refs to avoid stale closures and duplicate alerts
  const breaksRef = useRef<BreakRequestDTO[]>(data.breaks);
  const selectedDateRef = useRef<string>(selectedDate);
  const alertedTransitionsRef = useRef<Set<string> | null>(null);
  const syncingRef = useRef(false);
  const lastSyncAtRef = useRef(0);

  useEffect(() => {
    breaksRef.current = data.breaks;
  }, [data.breaks]);

  useEffect(() => {
    selectedDateRef.current = selectedDate;
  }, [selectedDate]);

  const loadDate = async (dateStr: string, options?: { silent?: boolean }) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
    const silent = options?.silent ?? false;

    if (!silent) {
      setLoadingDate(true);
      setSelectedDate(dateStr);
      window.history.replaceState(
        null,
        "",
        `/breaks?date=${encodeURIComponent(dateStr)}`,
      );
    }

    try {
      const res = await api.get<BreaksPageData>("/breaks", {
        params: { date: dateStr },
      });
      setData(res.data);
    } catch (err) {
      if (!silent) {
        setAlertState({
          title: "Could Not Load Breaks",
          description: getApiErrorMessage(
            err,
            "Failed to load break requests.",
          ),
          tone: "error",
        });
      }
    } finally {
      if (!silent) setLoadingDate(false);
    }
  };

  useEffect(() => {
    const syncBreakClock = () => {
      const now = Date.now();
      setNowMs(now);

      const items = breaksRef.current;

      // On first mount, seed already-passed transitions so opening the page doesn't spam old alerts
      if (alertedTransitionsRef.current === null) {
        const seeded = new Set<string>();
        for (const item of items) {
          if (item.status === "cancelled") continue;
          const startMs = new Date(item.startTimeIso).getTime();
          const endMs = new Date(item.endTimeIso).getTime();
          if (now >= startMs)
            seeded.add(`start:${item.id}:${item.startTimeIso}`);
          if (now >= endMs) seeded.add(`end:${item.id}:${item.endTimeIso}`);
        }
        alertedTransitionsRef.current = seeded;
        return;
      }

      const alerted = alertedTransitionsRef.current;
      let needsServerSync = false;

      for (const item of items) {
        if (item.status === "cancelled" || item.status === "completed") {
          continue;
        }

        const startMs = new Date(item.startTimeIso).getTime();
        const endMs = new Date(item.endTimeIso).getTime();
        const startKey = `start:${item.id}:${item.startTimeIso}`;
        const endKey = `end:${item.id}:${item.endTimeIso}`;
        const label = item.reason ? `"${item.reason}"` : "Scheduled break";

        if (now >= endMs) {
          needsServerSync = true;
          if (!alerted.has(endKey)) {
            alerted.add(endKey);
            alerted.add(startKey);
            const title = "Break is over";
            const description = `${label} ended at ${item.endTime}. Ready to get back on track?`;
            setAlertState({ title, description, tone: "info" });
            sendBrowserNotification(title, description, endKey);
          }
        } else if (now >= startMs) {
          if (item.status !== "active") needsServerSync = true;
          if (!alerted.has(startKey)) {
            alerted.add(startKey);
            const title = "Break started";
            const description = `${label} runs until ${item.endTime}.`;
            setAlertState({ title, description, tone: "info" });
            sendBrowserNotification(title, description, startKey);
          }
        }
      }

      if (
        needsServerSync &&
        !syncingRef.current &&
        now - lastSyncAtRef.current >= 5_000
      ) {
        syncingRef.current = true;
        lastSyncAtRef.current = now;
        void loadDate(selectedDateRef.current, { silent: true }).finally(() => {
          syncingRef.current = false;
        });
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        syncBreakClock();
        const now = Date.now();
        if (!syncingRef.current && now - lastSyncAtRef.current >= 5_000) {
          syncingRef.current = true;
          lastSyncAtRef.current = now;
          void loadDate(selectedDateRef.current, { silent: true }).finally(
            () => {
              syncingRef.current = false;
            },
          );
        }
      }
    };

    syncBreakClock();
    const interval = window.setInterval(syncBreakClock, 1_000);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  const activeBreak = useMemo(() => {
    if (nowMs === null) return null;
    return (
      data.breaks.find(
        (item) => getEffectiveStatus(item, nowMs) === "active",
      ) ?? null
    );
  }, [data.breaks, nowMs]);

  const loadBreakIntoForm = (item: BreakRequestDTO) => {
    setEditingBreakId(item.id);
    setStartTime(item.startTime);
    setEndTime(item.endTime);
    setReason(item.reason ?? "");
    setFormError(null);
    if (item.planDate !== selectedDate) {
      void loadDate(item.planDate);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const resetForm = () => {
    setEditingBreakId(null);
    setStartTime("13:00");
    setEndTime("13:30");
    setReason("");
    setFormError(null);
  };

  const handlePreview = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setPreviewing(true);
    setFormError(null);

    try {
      const res = await api.post<{ preview: BreakPreviewResult }>(
        "/breaks/preview",
        {
          planDate: selectedDate,
          startTime,
          endTime,
          reason: reason.trim() || null,
          breakRequestId: editingBreakId,
        },
      );
      setPreview(res.data.preview);
    } catch (err) {
      setFormError(
        getApiErrorMessage(err, "Could not preview rescheduled plan."),
      );
    } finally {
      setPreviewing(false);
    }
  };

  const handleSaveWithoutReschedule = async () => {
    setSavingDirect(true);
    setFormError(null);
    try {
      if (editingBreakId) {
        await api.patch(`/breaks/${editingBreakId}`, {
          startTime,
          endTime,
          reason: reason.trim() || null,
        });
      } else {
        await api.post("/breaks", {
          planDate: selectedDate,
          startTime,
          endTime,
          reason: reason.trim() || null,
          status: "pending",
        });
      }
      resetForm();
      await loadDate(selectedDate);
      setAlertState({
        title: "Break Saved",
        description:
          "Saved as a break request without modifying scheduled blocks. It will still auto-start and stop on time.",
        tone: "info",
      });
    } catch (err) {
      setFormError(getApiErrorMessage(err, "Could not save break request."));
    } finally {
      setSavingDirect(false);
    }
  };

  const handleApproveReschedule = async () => {
    if (!preview) return;
    setApproving(true);
    try {
      const res = await api.post<{
        revisionNumber: number;
        deferred: BreakPreviewResult["deferred"];
        revisedTotalMinutes: number;
      }>("/breaks/approve", {
        planDate: preview.planDate,
        startTime: preview.requestedBreak.startTime,
        endTime: preview.requestedBreak.endTime,
        reason: preview.requestedBreak.reason,
        breakRequestId: editingBreakId,
      });
      setPreview(null);
      resetForm();
      await loadDate(selectedDate);
      setAlertState({
        title: "Revised Schedule Approved",
        description:
          res.data.deferred.length > 0
            ? `Saved revision #${res.data.revisionNumber} (${formatMinutes(res.data.revisedTotalMinutes)} planned). ${res.data.deferred.length} item(s) deferred and boosted in priority.`
            : `Saved revision #${res.data.revisionNumber} with ${formatMinutes(res.data.revisedTotalMinutes)} scheduled.`,
        tone: "info",
      });
    } catch (err) {
      setPreview(null);
      setAlertState({
        title: "Approval Failed",
        description: getApiErrorMessage(
          err,
          "Could not apply rescheduled plan.",
        ),
        tone: "error",
      });
    } finally {
      setApproving(false);
    }
  };

  const handleEndBreakNow = async (item: BreakRequestDTO) => {
    setActionLoading(true);
    try {
      await api.patch(`/breaks/${item.id}`, { status: "completed" });
      await loadDate(selectedDate, { silent: true });
    } catch (err) {
      setAlertState({
        title: "Could Not End Break",
        description: getApiErrorMessage(err, "Failed to complete break."),
        tone: "error",
      });
    } finally {
      setActionLoading(false);
    }
  };

  const confirmCancelBreak = async () => {
    if (!breakToCancel) return;
    setActionLoading(true);
    try {
      await api.patch(`/breaks/${breakToCancel.id}`, { status: "cancelled" });
      setBreakToCancel(null);
      await loadDate(selectedDate);
    } catch (err) {
      setBreakToCancel(null);
      setAlertState({
        title: "Cancel Failed",
        description: getApiErrorMessage(err, "Could not cancel break."),
        tone: "error",
      });
    } finally {
      setActionLoading(false);
    }
  };

  const confirmDeleteBreak = async () => {
    if (!breakToDelete) return;
    setActionLoading(true);
    try {
      await api.delete(`/breaks/${breakToDelete.id}`);
      if (editingBreakId === breakToDelete.id) resetForm();
      setBreakToDelete(null);
      await loadDate(selectedDate);
    } catch (err) {
      setBreakToDelete(null);
      setAlertState({
        title: "Delete Failed",
        description: getApiErrorMessage(err, "Could not delete break."),
        tone: "error",
      });
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">
            Breaks & Rescheduling
          </h1>
          <p className="text-sm text-muted-foreground">
            Request or adjust breaks, preview revised schedules, and inspect
            revision history ({data.timezone}).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 shrink-0 text-muted-foreground" />
          <Input
            type="date"
            value={selectedDate}
            onChange={(e) => loadDate(e.target.value)}
            className="h-9 w-full min-w-0 max-w-full sm:w-auto"
          />
        </div>
      </div>

      {/* Live Active Break Banner */}
      {activeBreak && nowMs !== null && (
        <Card className="border-emerald-300 bg-emerald-50/70 dark:border-emerald-800 dark:bg-emerald-950/20">
          <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-2.5">
              <Coffee className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-400" />
              <div className="min-w-0">
                <p className="wrap-break-word text-sm font-semibold text-emerald-900 dark:text-emerald-100">
                  Break in progress
                  {activeBreak.reason ? ` · ${activeBreak.reason}` : ""}
                </p>
                <p className="text-xs text-emerald-800 tabular-nums dark:text-emerald-200/90">
                  {activeBreak.startTime} – {activeBreak.endTime} ·{" "}
                  {formatCountdown(
                    new Date(activeBreak.endTimeIso).getTime() - nowMs,
                  )}{" "}
                  remaining
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="w-full shrink-0 sm:w-auto"
              disabled={actionLoading}
              onClick={() => handleEndBreakNow(activeBreak)}
            >
              <CheckCircle2 className="mr-1.5 h-4 w-4 text-emerald-600" />
              End Break Now
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Request / Adjust Break Form */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <CardTitle>
                {editingBreakId ? "Extend / Shorten Break" : "Request a Break"}
              </CardTitle>
              <CardDescription className="wrap-break-word">
                {data.plan
                  ? `Active window for ${formatDisplayDate(selectedDate)}: ${formatTimeShort(data.plan.availableStartTime)}–${formatTimeShort(data.plan.availableEndTime)} (${data.plan.activityCount} blocks).`
                  : `No daily plan exists for ${formatDisplayDate(selectedDate)} yet. You can still log a break or generate a plan in Planner.`}
              </CardDescription>
            </div>
            {editingBreakId && (
              <Button variant="ghost" size="sm" onClick={resetForm}>
                Cancel Edit
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent>
          <form onSubmit={handlePreview} className="space-y-4">
            {formError && (
              <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {formError}
              </p>
            )}

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="brk-start">Break Start</Label>
                <Input
                  id="brk-start"
                  type="time"
                  className="w-full min-w-0 max-w-full"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  required
                />
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="brk-end">Break End</Label>
                <Input
                  id="brk-end"
                  type="time"
                  className="w-full min-w-0 max-w-full"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  required
                />
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="brk-reason">Reason (optional)</Label>
                <Input
                  id="brk-reason"
                  className="w-full min-w-0"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Lunch, errand, rest..."
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">
                Quick length:
              </span>
              {[15, 30, 45, 60].map((mins) => (
                <Button
                  key={mins}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setEndTime(addMinutesToHHMM(startTime, mins))}
                >
                  +{mins}m
                </Button>
              ))}
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <Button type="submit" disabled={previewing || !data.plan}>
                <Coffee className="mr-2 h-4 w-4" />
                {previewing ? "Calculating..." : "Preview Reschedule"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={savingDirect}
                onClick={handleSaveWithoutReschedule}
              >
                {savingDirect
                  ? "Saving..."
                  : editingBreakId
                    ? "Save Times Only"
                    : "Save Break Only"}
              </Button>
              {!data.plan && (
                <Link
                  href={`/planner?date=${selectedDate}`}
                  className={cn(
                    buttonVariants({ variant: "link", size: "sm" }),
                  )}
                >
                  Open Planner to generate schedule
                </Link>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Tabs: Break History / Revision History */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={tab === "breaks" ? "default" : "outline"}
          onClick={() => setTab("breaks")}
        >
          <Coffee className="mr-1.5 h-4 w-4" />
          Break History ({data.breaks.length})
        </Button>
        <Button
          size="sm"
          variant={tab === "revisions" ? "default" : "outline"}
          onClick={() => setTab("revisions")}
        >
          <History className="mr-1.5 h-4 w-4" />
          Revision History ({data.revisions.length})
        </Button>
      </div>

      {loadingDate ? (
        <div className="h-44 animate-pulse rounded-xl bg-muted" />
      ) : tab === "breaks" ? (
        <Card>
          <CardHeader>
            <CardTitle>Break History</CardTitle>
            <CardDescription>
              Edit any break to extend/shorten it and preview the updated
              schedule.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {data.breaks.length === 0 ? (
              <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
                No breaks requested yet.
              </p>
            ) : (
              <div className="space-y-2.5">
                {data.breaks.map((item) => {
                  const effectiveStatus = getEffectiveStatus(item, nowMs);
                  const statusBadge = BREAK_STATUS_STYLES[effectiveStatus];
                  const endMs = new Date(item.endTimeIso).getTime();

                  return (
                    <div
                      key={item.id}
                      className="flex flex-col gap-2 rounded-lg border p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium tabular-nums">
                            {item.startTime} – {item.endTime}
                          </span>
                          <Badge variant="outline">
                            {formatMinutes(item.durationMinutes)}
                          </Badge>
                          <Badge className={statusBadge.className}>
                            {statusBadge.label}
                          </Badge>
                          {effectiveStatus === "active" && nowMs !== null && (
                            <span className="text-xs font-medium text-emerald-700 tabular-nums dark:text-emerald-400">
                              {formatCountdown(endMs - nowMs)} left
                            </span>
                          )}
                        </div>
                        <p className="wrap-break-word text-xs text-muted-foreground">
                          {formatDisplayDate(item.planDate)}
                          {item.reason ? ` · ${item.reason}` : ""}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {effectiveStatus === "active" && (
                          <Button
                            variant="ghost"
                            size="icon"
                            disabled={actionLoading}
                            title="End break now"
                            aria-label="End break now"
                            onClick={() => handleEndBreakNow(item)}
                          >
                            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Extend / Shorten"
                          aria-label="Edit break"
                          onClick={() => loadBreakIntoForm(item)}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        {effectiveStatus !== "cancelled" &&
                          effectiveStatus !== "completed" && (
                            <Button
                              variant="ghost"
                              size="icon"
                              title="Cancel break"
                              aria-label="Cancel break"
                              onClick={() => setBreakToCancel(item)}
                            >
                              <XCircle className="h-4 w-4 text-amber-600" />
                            </Button>
                          )}
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Delete break"
                          aria-label="Delete break"
                          onClick={() => setBreakToDelete(item)}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>
              Schedule Revisions · {formatDisplayDate(selectedDate)}
            </CardTitle>
            <CardDescription>
              Audit log of every generated or break-adjusted schedule saved for
              this date.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {data.revisions.length === 0 ? (
              <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
                No schedule revisions logged for{" "}
                {formatDisplayDate(selectedDate)}.
              </p>
            ) : (
              <div className="space-y-2.5">
                {data.revisions.map((rev) => (
                  <div
                    key={rev.id}
                    className="flex flex-col gap-2 rounded-lg border p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge>Revision #{rev.revisionNumber}</Badge>
                        <p className="wrap-break-word text-sm font-medium">
                          {rev.changeReason}
                        </p>
                      </div>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {formatTimeInZone(rev.createdAt, data.timezone)} ·{" "}
                        {rev.previousSchedule.length} before →{" "}
                        {rev.revisedSchedule.length} after
                      </p>
                    </div>

                    <Button
                      variant="outline"
                      size="sm"
                      className="shrink-0 self-start sm:self-auto"
                      onClick={() => setViewingRevision(rev)}
                    >
                      <Eye className="mr-1.5 h-4 w-4" />
                      View Diff
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Reschedule Preview & Approval Modal */}
      <Dialog
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open && !approving) setPreview(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Review Revised Schedule</DialogTitle>
            <DialogDescription className="wrap-break-word">
              {preview &&
                `Break ${preview.requestedBreak.startTime}–${preview.requestedBreak.endTime} (${formatMinutes(preview.requestedBreak.durationMinutes)})${preview.requestedBreak.reason ? ` · ${preview.requestedBreak.reason}` : ""}. Nothing changes until you approve.`}
            </DialogDescription>
          </DialogHeader>

          {preview && (
            <div className="space-y-4">
              {/* Totals summary */}
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg border p-2.5">
                  <p className="text-[11px] text-muted-foreground">Previous</p>
                  <p className="text-sm font-semibold tabular-nums">
                    {formatMinutes(preview.previousTotalMinutes)}
                  </p>
                </div>
                <div className="rounded-lg border p-2.5">
                  <p className="text-[11px] text-muted-foreground">Revised</p>
                  <p className="text-sm font-semibold tabular-nums">
                    {formatMinutes(preview.revisedTotalMinutes)}
                  </p>
                </div>
                <div className="rounded-lg border p-2.5">
                  <p className="text-[11px] text-muted-foreground">Affected</p>
                  <p className="text-sm font-semibold tabular-nums">
                    {preview.conflictingCount} block(s)
                  </p>
                </div>
              </div>

              {preview.deferred.length > 0 && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <div className="min-w-0 space-y-1">
                      <p className="font-semibold">
                        {preview.deferred.length} item(s) overflow past{" "}
                        {preview.windowEnd}
                      </p>
                      <p>
                        StudyPilot won&apos;t push these into the night. Fully
                        deferred blocks will be marked{" "}
                        <strong>postponed</strong> and boosted in priority next
                        time.
                      </p>
                      <ul className="list-disc pl-4 pt-1">
                        {preview.deferred.map((item) => (
                          <li key={item.id} className="wrap-break-word">
                            {item.title} ({formatMinutes(item.remainingMinutes)}{" "}
                            {item.fullyDeferred ? "deferred" : "remaining"})
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {/* Preserved blocks */}
              {preview.preserved.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Preserved Untouched ({preview.preserved.length})
                  </p>
                  <div className="space-y-1.5">
                    {preview.preserved.map((item) => (
                      <div
                        key={item.sourceId}
                        className="flex flex-col gap-1 rounded-md border bg-muted/30 px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between"
                      >
                        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                          <span className="wrap-break-word">{item.title}</span>
                        </span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {item.startTime}–{item.endTime} ·{" "}
                          {ACTIVITY_STATUS_STYLES[item.status].label}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Proposed schedule + breaks */}
              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Proposed Remaining Schedule
                </p>
                <div className="space-y-1.5">
                  {[...preview.proposed, ...preview.breaks]
                    .sort(
                      (a, b) =>
                        new Date(a.scheduledStart).getTime() -
                        new Date(b.scheduledStart).getTime(),
                    )
                    .map((item) => {
                      const isBreak = item.activityType === "break";
                      return (
                        <div
                          key={`${item.sourceId}-${item.scheduledStart}`}
                          className={
                            isBreak
                              ? "flex flex-col gap-1 rounded-md border border-dashed bg-muted/40 px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between"
                              : "flex flex-col gap-1 rounded-md border px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between"
                          }
                        >
                          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
                            {isBreak ? (
                              <Coffee className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            ) : (
                              <Clock className="h-3.5 w-3.5 shrink-0 text-primary" />
                            )}
                            <span className="wrap-break-word">
                              {item.title}
                            </span>
                          </span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {item.startTime}–{item.endTime} (
                            {formatMinutes(item.durationMinutes)})
                          </span>
                        </div>
                      );
                    })}
                  {preview.proposed.length === 0 &&
                    preview.breaks.length === 0 && (
                      <p className="text-xs text-muted-foreground">
                        No remaining blocks fit today.
                      </p>
                    )}
                </div>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={approving}
              onClick={() => setPreview(null)}
            >
              Keep Current Schedule
            </Button>
            <Button
              type="button"
              disabled={approving}
              onClick={handleApproveReschedule}
            >
              {approving ? "Applying..." : "Approve & Apply Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revision Diff Modal */}
      <Dialog
        open={viewingRevision !== null}
        onOpenChange={(open) => {
          if (!open) setViewingRevision(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              Revision #{viewingRevision?.revisionNumber}
            </DialogTitle>
            <DialogDescription className="wrap-break-word">
              {viewingRevision?.changeReason}
            </DialogDescription>
          </DialogHeader>

          {viewingRevision && (
            <div className="grid gap-4 md:grid-cols-2">
              <div className="min-w-0 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Before ({viewingRevision.previousSchedule.length})
                </p>
                {viewingRevision.previousSchedule.length === 0 ? (
                  <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
                    Empty schedule
                  </p>
                ) : (
                  viewingRevision.previousSchedule.map((item, idx) => (
                    <div
                      key={`prev-${idx}-${item.scheduledStart}`}
                      className="rounded-md border p-2.5 text-xs"
                    >
                      <p className="wrap-break-word font-medium">
                        {item.title}
                      </p>
                      <p className="text-muted-foreground tabular-nums">
                        {formatTimeInZone(item.scheduledStart, data.timezone)}–
                        {formatTimeInZone(item.scheduledEnd, data.timezone)} ·{" "}
                        {ACTIVITY_TYPE_LABELS[item.activityType]} ·{" "}
                        {ACTIVITY_STATUS_STYLES[item.status].label}
                      </p>
                    </div>
                  ))
                )}
              </div>

              <div className="min-w-0 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  After ({viewingRevision.revisedSchedule.length})
                </p>
                {viewingRevision.revisedSchedule.length === 0 ? (
                  <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
                    Empty schedule
                  </p>
                ) : (
                  viewingRevision.revisedSchedule.map((item, idx) => (
                    <div
                      key={`rev-${idx}-${item.scheduledStart}`}
                      className="rounded-md border border-primary/30 bg-primary/5 p-2.5 text-xs"
                    >
                      <p className="wrap-break-word font-medium">
                        {item.title}
                      </p>
                      <p className="text-muted-foreground tabular-nums">
                        {formatTimeInZone(item.scheduledStart, data.timezone)}–
                        {formatTimeInZone(item.scheduledEnd, data.timezone)} ·{" "}
                        {ACTIVITY_TYPE_LABELS[item.activityType]} ·{" "}
                        {ACTIVITY_STATUS_STYLES[item.status].label}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          <DialogFooter>
            <Button type="button" onClick={() => setViewingRevision(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Custom Confirm & Alert Modals */}
      <ConfirmDialog
        open={breakToCancel !== null}
        onOpenChange={(open) => {
          if (!open) setBreakToCancel(null);
        }}
        title="Cancel Break Request"
        description={
          breakToCancel
            ? `Mark break ${breakToCancel.startTime}–${breakToCancel.endTime} as cancelled?`
            : ""
        }
        confirmLabel="Cancel Break"
        loading={actionLoading}
        onConfirm={confirmCancelBreak}
      />

      <ConfirmDialog
        open={breakToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setBreakToDelete(null);
        }}
        title="Delete Break Record"
        description={
          breakToDelete
            ? `Remove break ${breakToDelete.startTime}–${breakToDelete.endTime} from your break history?`
            : ""
        }
        confirmLabel="Delete Break"
        variant="destructive"
        loading={actionLoading}
        onConfirm={confirmDeleteBreak}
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

export default BreaksClient;
