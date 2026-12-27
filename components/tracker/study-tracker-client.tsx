"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Clock,
  Pause,
  Play,
  RefreshCw,
  Square,
  Trash2,
  XCircle,
} from "lucide-react";
import { api, getApiErrorMessage } from "@/lib/api";
import {
  ACTIVITY_TYPE_LABELS,
  type ActivityType,
  formatClockSeconds,
  formatMinutes,
  SESSION_STATUS_STYLES,
  STUDY_ACTIVITY_OPTIONS,
} from "@/lib/format";
import { computeElapsedSeconds } from "@/lib/domain/timer";
import { formatTimeInZone } from "@/lib/timezone";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AlertModal, ConfirmDialog } from "../layout/confirm-dialog";
import { StudySessionDTO, TrackerInitialData } from "@/lib/queries/sessions";

type StudyActivityType = Exclude<ActivityType, "break">;

const QUICK_MODES: Array<{ label: string; type: StudyActivityType }> = [
  { label: "Focus", type: "online_course" },
  { label: "Reading", type: "reading" },
  { label: "Docs", type: "documentation" },
  { label: "Practice", type: "practical_exercise" },
];

const StudyTrackerClient = ({
  initialData,
  preselectedActivityId,
}: {
  initialData: TrackerInitialData;
  preselectedActivityId?: string | null;
}) => {
  const [activeSession, setActiveSession] = useState<StudySessionDTO | null>(
    initialData.activeSession,
  );
  const [recentSessions, setRecentSessions] = useState<StudySessionDTO[]>(
    initialData.recentSessions,
  );
  const [todayActivities, setTodayActivities] = useState(
    initialData.todayActivities,
  );

  const initialPreselect =
    preselectedActivityId &&
    initialData.todayActivities.some((a) => a.id === preselectedActivityId)
      ? preselectedActivityId
      : "none";

  const [selectedActivityId, setSelectedActivityId] =
    useState(initialPreselect);
  const [selectedCourseId, setSelectedCourseId] = useState(() => {
    const act = initialData.todayActivities.find(
      (a) => a.id === initialPreselect,
    );
    return act?.courseId ?? "none";
  });
  const [activityType, setActivityType] = useState<StudyActivityType>(() => {
    const act = initialData.todayActivities.find(
      (a) => a.id === initialPreselect,
    );
    return act?.activityType ?? "online_course";
  });

  // Track server-vs-device clock skew so laptop and phone show the exact same second
  const clockOffsetRef = useRef(
    new Date(initialData.serverNow).getTime() - Date.now(),
  );
  const [displaySeconds, setDisplaySeconds] = useState(
    initialData.activeSession?.elapsedSeconds ?? 0,
  );
  const [syncing, setSyncing] = useState(false);
  const [mutating, setMutating] = useState(false);

  const [stopConfirmOpen, setStopConfirmOpen] = useState(false);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [sessionToDelete, setSessionToDelete] =
    useState<StudySessionDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [alertState, setAlertState] = useState<{
    title: string;
    description: string;
    tone: "error" | "info";
  } | null>(null);

  const selectedActivityTypeLabel = useMemo(
    () =>
      STUDY_ACTIVITY_OPTIONS.find((opt) => opt.value === activityType)?.label ??
      ACTIVITY_TYPE_LABELS[activityType],
    [activityType],
  );

  const selectedActivityLabel = useMemo(() => {
    if (selectedActivityId === "none") return "Standalone session";
    const act = todayActivities.find((a) => a.id === selectedActivityId);
    return act ? `${act.startTime} · ${act.title}` : "Standalone session";
  }, [selectedActivityId, todayActivities]);

  const selectedCourseLabel = useMemo(() => {
    if (selectedCourseId === "none") return "None";
    return (
      initialData.courses.find((c) => c.id === selectedCourseId)?.name ?? "None"
    );
  }, [selectedCourseId, initialData.courses]);

  const updateOffset = (serverNowIso?: string) => {
    if (!serverNowIso) return;
    clockOffsetRef.current = new Date(serverNowIso).getTime() - Date.now();
  };

  const syncDisplayFromSession = useCallback(
    (session: StudySessionDTO | null) => {
      if (!session) {
        setDisplaySeconds(0);
        return;
      }
      const serverNow = new Date(Date.now() + clockOffsetRef.current);
      setDisplaySeconds(
        computeElapsedSeconds(
          {
            status: session.status,
            startedAt: new Date(session.startedAt),
            lastResumedAt: session.lastResumedAt
              ? new Date(session.lastResumedAt)
              : null,
            accumulatedSeconds: session.accumulatedSeconds,
          },
          serverNow,
        ),
      );
    },
    [],
  );

  const refreshActiveSession = useCallback(
    async (silent = true) => {
      if (!silent) setSyncing(true);
      try {
        const res = await api.get<{
          session: StudySessionDTO | null;
          serverNow: string;
        }>("/sessions/active");
        updateOffset(res.data.serverNow);
        setActiveSession(res.data.session);
        syncDisplayFromSession(res.data.session);
      } catch (err) {
        if (!silent) {
          setAlertState({
            title: "Sync Failed",
            description: getApiErrorMessage(
              err,
              "Could not sync timer status.",
            ),
            tone: "error",
          });
        }
      } finally {
        if (!silent) setSyncing(false);
      }
    },
    [syncDisplayFromSession],
  );

  const refreshHistory = useCallback(async () => {
    try {
      const res = await api.get<{ sessions: StudySessionDTO[] }>("/sessions");
      setRecentSessions(
        res.data.sessions.filter(
          (s) => s.status === "completed" || s.status === "cancelled",
        ),
      );
    } catch {
      // Non-fatal background refresh
    }
  }, []);

  // Visual 1-second tick derived strictly from persisted server timestamps
  useEffect(() => {
    if (!activeSession || activeSession.status !== "running") {
      syncDisplayFromSession(activeSession);
      return;
    }

    syncDisplayFromSession(activeSession);
    const id = window.setInterval(() => {
      syncDisplayFromSession(activeSession);
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeSession, syncDisplayFromSession]);

  // Cross-device sync on tab focus and every 15 seconds
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void refreshActiveSession(true);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    const pollId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshActiveSession(true);
      }
    }, 15_000);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(pollId);
    };
  }, [refreshActiveSession]);

  const completedTodayMinutes = useMemo(() => {
    const todayPrefix = initialData.todayDate;
    const totalSecs = recentSessions
      .filter(
        (s) =>
          s.status === "completed" && s.startedAt.slice(0, 10) === todayPrefix,
      )
      .reduce((sum, s) => sum + s.durationSeconds, 0);
    return Math.round(totalSecs / 60);
  }, [recentSessions, initialData.todayDate]);

  async function handleStart() {
    setMutating(true);
    try {
      const res = await api.post<{
        session: StudySessionDTO;
        serverNow: string;
      }>("/sessions", {
        scheduledActivityId:
          selectedActivityId === "none" ? null : selectedActivityId,
        courseId: selectedCourseId === "none" ? null : selectedCourseId,
        activityType,
      });
      updateOffset(res.data.serverNow);
      setActiveSession(res.data.session);
      syncDisplayFromSession(res.data.session);
      if (selectedActivityId !== "none") {
        setTodayActivities((prev) =>
          prev.map((a) =>
            a.id === selectedActivityId && a.status === "pending"
              ? { ...a, status: "in_progress" }
              : a,
          ),
        );
      }
    } catch (err) {
      setAlertState({
        title: "Could Not Start Timer",
        description: getApiErrorMessage(err, "Failed to start study session."),
        tone: "error",
      });
      await refreshActiveSession(true);
    } finally {
      setMutating(false);
    }
  }

  async function handleAction(
    action: "pause" | "resume" | "stop" | "cancel",
    markActivityCompleted = false,
  ) {
    if (!activeSession) return;
    setMutating(true);
    try {
      const res = await api.patch<{
        session: StudySessionDTO;
        serverNow: string;
      }>(`/sessions/${activeSession.id}`, {
        action,
        markActivityCompleted,
      });
      updateOffset(res.data.serverNow);

      if (action === "pause" || action === "resume") {
        setActiveSession(res.data.session);
        syncDisplayFromSession(res.data.session);
      } else {
        const closedActivityId = activeSession.scheduledActivityId;
        setActiveSession(null);
        setDisplaySeconds(0);
        setStopConfirmOpen(false);
        setCancelConfirmOpen(false);
        if (closedActivityId) {
          setTodayActivities((prev) =>
            prev.map((a) =>
              a.id === closedActivityId
                ? {
                    ...a,
                    status:
                      action === "stop" && markActivityCompleted
                        ? "completed"
                        : "pending",
                  }
                : a,
            ),
          );
        }
        await refreshHistory();
      }
    } catch (err) {
      setStopConfirmOpen(false);
      setCancelConfirmOpen(false);
      setAlertState({
        title: "Timer Update Failed",
        description: getApiErrorMessage(err, "Could not update timer."),
        tone: "error",
      });
      await refreshActiveSession(true);
    } finally {
      setMutating(false);
    }
  }

  async function confirmDeleteSession() {
    if (!sessionToDelete) return;
    setDeleting(true);
    try {
      await api.delete(`/sessions/${sessionToDelete.id}`);
      setRecentSessions((prev) =>
        prev.filter((s) => s.id !== sessionToDelete.id),
      );
      setSessionToDelete(null);
    } catch (err) {
      setSessionToDelete(null);
      setAlertState({
        title: "Could Not Delete Session",
        description: getApiErrorMessage(err, "Failed to delete session."),
        tone: "error",
      });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Study Tracker</h1>
          <p className="text-sm text-muted-foreground">
            Timestamp-backed timer synced across devices ({initialData.timezone}
            ).
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          disabled={syncing}
          onClick={() => refreshActiveSession(false)}
        >
          <RefreshCw
            className={
              syncing ? "mr-1.5 h-4 w-4 animate-spin" : "mr-1.5 h-4 w-4"
            }
          />
          Sync Status
        </Button>
      </div>

      {/* Main Timer Card */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>
                {activeSession ? "Active Session" : "Start a Study Session"}
              </CardTitle>
              <CardDescription>
                {activeSession
                  ? (activeSession.activityTitle ??
                    activeSession.courseName ??
                    ACTIVITY_TYPE_LABELS[activeSession.activityType])
                  : `Completed today: ${formatMinutes(completedTodayMinutes)}`}
              </CardDescription>
            </div>
            {activeSession && (
              <Badge
                className={
                  SESSION_STATUS_STYLES[activeSession.status].className
                }
              >
                {SESSION_STATUS_STYLES[activeSession.status].label}
              </Badge>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-6">
          {/* Clock readout */}
          <div className="flex flex-col items-center justify-center rounded-xl border bg-muted/30 px-4 py-8 text-center">
            <p className="font-mono text-5xl font-bold tracking-tight tabular-nums sm:text-6xl">
              {formatClockSeconds(displaySeconds)}
            </p>
            {activeSession ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Started at{" "}
                {formatTimeInZone(
                  activeSession.startedAt,
                  initialData.timezone,
                )}{" "}
                · {ACTIVITY_TYPE_LABELS[activeSession.activityType]}
                {activeSession.courseName
                  ? ` · ${activeSession.courseName}`
                  : ""}
              </p>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">
                Persisted in PostgreSQL — safe to refresh or continue on your
                phone.
              </p>
            )}
          </div>

          {activeSession ? (
            <div className="flex flex-wrap items-center justify-center gap-3">
              {activeSession.status === "running" ? (
                <Button
                  size="lg"
                  variant="outline"
                  disabled={mutating}
                  onClick={() => handleAction("pause")}
                >
                  <Pause className="mr-2 h-4 w-4" />
                  Pause
                </Button>
              ) : (
                <Button
                  size="lg"
                  disabled={mutating}
                  onClick={() => handleAction("resume")}
                >
                  <Play className="mr-2 h-4 w-4" />
                  Resume
                </Button>
              )}

              <Button
                size="lg"
                variant="default"
                disabled={mutating}
                onClick={() => {
                  if (activeSession.scheduledActivityId) {
                    setStopConfirmOpen(true);
                  } else {
                    void handleAction("stop", false);
                  }
                }}
              >
                <Square className="mr-2 h-4 w-4" />
                Stop & Save
              </Button>

              <Button
                size="lg"
                variant="ghost"
                disabled={mutating}
                onClick={() => setCancelConfirmOpen(true)}
                className="text-destructive hover:text-destructive"
              >
                <XCircle className="mr-2 h-4 w-4" />
                Cancel
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Quick mode pills */}
              <div className="flex flex-wrap gap-2">
                {QUICK_MODES.map((mode) => (
                  <Button
                    key={mode.type}
                    type="button"
                    size="sm"
                    variant={activityType === mode.type ? "default" : "outline"}
                    onClick={() => setActivityType(mode.type)}
                  >
                    {mode.label}
                  </Button>
                ))}
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label>Session Type</Label>
                  <Select
                    value={activityType}
                    onValueChange={(v) => {
                      if (v) setActivityType(v as StudyActivityType);
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue>{selectedActivityTypeLabel}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {STUDY_ACTIVITY_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label>Scheduled Activity (optional)</Label>
                  <Select
                    value={selectedActivityId}
                    onValueChange={(value) => {
                      const nextId = value ?? "none";
                      setSelectedActivityId(nextId);
                      const act = todayActivities.find((a) => a.id === nextId);
                      if (act) {
                        setActivityType(act.activityType);
                        setSelectedCourseId(act.courseId ?? "none");
                      }
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Standalone session">
                        {selectedActivityLabel}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Standalone session</SelectItem>
                      {todayActivities.map((act) => (
                        <SelectItem key={act.id} value={act.id}>
                          {act.startTime} · {act.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label>Course (optional)</Label>
                  <Select
                    value={selectedCourseId}
                    onValueChange={(value) =>
                      setSelectedCourseId(value ?? "none")
                    }
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="None">
                        {selectedCourseLabel}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      {initialData.courses.map((course) => (
                        <SelectItem key={course.id} value={course.id}>
                          {course.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="flex justify-center pt-2">
                <Button size="lg" disabled={mutating} onClick={handleStart}>
                  <Play className="mr-2 h-4 w-4" />
                  {mutating ? "Starting..." : "Start Session"}
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Session History */}
      <Card>
        <CardHeader>
          <CardTitle>Session History</CardTitle>
          <CardDescription>
            Most recent completed and cancelled study sessions.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {recentSessions.length === 0 ? (
            <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
              No completed study sessions yet. Start your first timer above.
            </p>
          ) : (
            <div className="space-y-2.5">
              {recentSessions.map((session) => {
                const statusBadge = SESSION_STATUS_STYLES[session.status];
                return (
                  <div
                    key={session.id}
                    className="flex flex-col gap-2 rounded-lg border p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium">
                          {session.activityTitle ??
                            session.courseName ??
                            ACTIVITY_TYPE_LABELS[session.activityType]}
                        </p>
                        <Badge variant="outline">
                          {ACTIVITY_TYPE_LABELS[session.activityType]}
                        </Badge>
                        <Badge className={statusBadge.className}>
                          {statusBadge.label}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {formatTimeInZone(
                          session.startedAt,
                          initialData.timezone,
                        )}
                        {session.endedAt
                          ? ` – ${formatTimeInZone(session.endedAt, initialData.timezone)}`
                          : ""}{" "}
                        · {session.startedAt.slice(0, 10)}
                        {session.courseName && session.activityTitle
                          ? ` · ${session.courseName}`
                          : ""}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-3 sm:justify-end">
                      <span className="inline-flex items-center gap-1.5 font-mono text-sm font-semibold tabular-nums">
                        <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                        {formatClockSeconds(session.durationSeconds)}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Delete session"
                        onClick={() => setSessionToDelete(session)}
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

      {/* Stop linked activity modal */}
      <ConfirmDialog
        open={stopConfirmOpen}
        onOpenChange={setStopConfirmOpen}
        title="Complete Linked Activity?"
        description={
          activeSession?.activityTitle
            ? `Save ${formatClockSeconds(displaySeconds)} and mark "${activeSession.activityTitle}" as completed?`
            : "Save this session and mark the linked scheduled activity as completed?"
        }
        confirmLabel="Save & Mark Completed"
        cancelLabel="Back"
        loading={mutating}
        onConfirm={() => handleAction("stop", true)}
      />

      {/* Quick secondary stop option inside Cancel / Notice */}
      <ConfirmDialog
        open={cancelConfirmOpen}
        onOpenChange={setCancelConfirmOpen}
        title="Cancel Active Session?"
        description="This closes the session as cancelled so it won't count toward completed analytics totals."
        confirmLabel="Cancel Session"
        variant="destructive"
        loading={mutating}
        onConfirm={() => handleAction("cancel", false)}
      />

      <ConfirmDialog
        open={sessionToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setSessionToDelete(null);
        }}
        title="Delete Session Record"
        description="Remove this session from your study history? This cannot be undone."
        confirmLabel="Delete Session"
        variant="destructive"
        loading={deleting}
        onConfirm={confirmDeleteSession}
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

export default StudyTrackerClient;
