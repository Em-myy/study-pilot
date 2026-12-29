"use client";

import {
  type MutableRefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Bell,
  Clock,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Square,
  Trash2,
  Volume2,
  VolumeX,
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
import { StudySessionDTO, TrackerInitialData } from "@/lib/queries/sessions";

type StudyActivityType = Exclude<ActivityType, "break">;

interface StoredAlertPref {
  minutes: number;
  repeat: boolean;
}

const QUICK_MODES: Array<{ label: string; type: StudyActivityType }> = [
  { label: "Focus", type: "online_course" },
  { label: "Reading", type: "reading" },
  { label: "Docs", type: "documentation" },
  { label: "Practice", type: "practical_exercise" },
];

const TARGET_PRESETS = [0, 25, 45, 60, 90, 120, 180] as const;
const CHIME_PREF_KEY = "studypilot:tracker-chime-enabled";

const alertStorageKey = (sessionId: string) =>
  `studypilot:session-alert:${sessionId}`;

const firedOnceStorageKey = (sessionId: string, minutes: number) =>
  `studypilot:session-once-fired:${sessionId}:${minutes}`;

const formatPresetLabel = (minutes: number): string =>
  minutes === 0 ? "Off" : formatMinutes(minutes);

const readStoredAlertPref = (sessionId: string): StoredAlertPref | null => {
  try {
    const raw = window.sessionStorage.getItem(alertStorageKey(sessionId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredAlertPref>;
    if (
      typeof parsed.minutes === "number" &&
      Number.isInteger(parsed.minutes) &&
      parsed.minutes >= 0 &&
      parsed.minutes <= 480
    ) {
      return {
        minutes: parsed.minutes,
        repeat: Boolean(parsed.repeat),
      };
    }
    return null;
  } catch {
    return null;
  }
};

const writeStoredAlertPref = (sessionId: string, pref: StoredAlertPref) => {
  try {
    if (pref.minutes > 0) {
      window.sessionStorage.setItem(
        alertStorageKey(sessionId),
        JSON.stringify(pref),
      );
    } else {
      window.sessionStorage.removeItem(alertStorageKey(sessionId));
    }
  } catch {
    // Ignore storage access errors
  }
};

const ensureAudioContext = (
  audioCtxRef: MutableRefObject<AudioContext | null>,
): AudioContext | null => {
  if (typeof window === "undefined") return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctx) return null;

  if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
    audioCtxRef.current = new Ctx();
  }
  if (audioCtxRef.current.state === "suspended") {
    void audioCtxRef.current.resume().catch(() => {});
  }
  return audioCtxRef.current;
};

const playAlertChime = (audioCtxRef: MutableRefObject<AudioContext | null>) => {
  const ctx = ensureAudioContext(audioCtxRef);
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99]; // Gentle C5 -> E5 -> G5 chime
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + idx * 0.14;

      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.16, start + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.65);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.7);
    });
  } catch {
    // Ignore Web Audio errors on restricted devices
  }
};

const sendBrowserNotification = (
  title: string,
  body: string,
  tag: string,
  url = "/tracker",
) => {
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
            data: { url },
          }),
        )
        .catch(() => {});
    }
  }
};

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

  const [targetMinutes, setTargetMinutes] = useState<number>(
    initialData.activeSession?.targetIntervalMinutes ?? 0,
  );
  const [targetRepeat, setTargetRepeat] = useState<boolean>(
    initialData.activeSession?.targetRepeat ?? false,
  );
  const [customMinutes, setCustomMinutes] = useState<string>("");
  const [customError, setCustomError] = useState<string | null>(null);
  const [chimeEnabled, setChimeEnabled] = useState<boolean>(true);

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

  const targetMinutesRef = useRef<number>(targetMinutes);
  const targetRepeatRef = useRef<boolean>(targetRepeat);
  const chimeEnabledRef = useRef<boolean>(chimeEnabled);
  const todayActivitiesRef = useRef(todayActivities);
  const activeSessionRef = useRef<StudySessionDTO | null>(activeSession);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const alertedOnceRef = useRef(new Set<string>());
  const lastRepeatMilestoneRef = useRef(new Map<string, number>());
  const alertedActivityEventsRef = useRef<Set<string> | null>(null);
  const hydratedSessionIdRef = useRef<string | null>(null);

  const activeSessionId = activeSession?.id ?? null;

  useEffect(() => {
    targetMinutesRef.current = targetMinutes;
  }, [targetMinutes]);

  useEffect(() => {
    targetRepeatRef.current = targetRepeat;
  }, [targetRepeat]);

  useEffect(() => {
    chimeEnabledRef.current = chimeEnabled;
  }, [chimeEnabled]);

  useEffect(() => {
    todayActivitiesRef.current = todayActivities;
  }, [todayActivities]);

  useEffect(() => {
    activeSessionRef.current = activeSession;
  }, [activeSession]);

  // Load saved chime preference after mount to avoid hydration mismatches
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(CHIME_PREF_KEY);
      if (saved === "0") setChimeEnabled(false);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  // Close AudioContext cleanly when leaving /tracker
  useEffect(() => {
    return () => {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      if (ctx && ctx.state !== "closed") {
        void ctx.close().catch(() => {});
      }
    };
  }, []);

  // Hydrate alert preference for the active session from server state or sessionStorage
  useEffect(() => {
    if (!activeSessionId) {
      hydratedSessionIdRef.current = null;
      return;
    }
    if (hydratedSessionIdRef.current === activeSessionId) return;
    hydratedSessionIdRef.current = activeSessionId;

    const current = activeSessionRef.current;
    if (current?.targetIntervalMinutes && current.targetIntervalMinutes > 0) {
      const pref = {
        minutes: current.targetIntervalMinutes,
        repeat: Boolean(current.targetRepeat),
      };
      setTargetMinutes(pref.minutes);
      setTargetRepeat(pref.repeat);
      writeStoredAlertPref(activeSessionId, pref);
    } else {
      const stored = readStoredAlertPref(activeSessionId);
      if (stored && stored.minutes > 0) {
        setTargetMinutes(stored.minutes);
        setTargetRepeat(stored.repeat);
      }
    }
  }, [activeSessionId]);

  const updateOffset = (serverNowIso?: string) => {
    if (!serverNowIso) return;
    clockOffsetRef.current = new Date(serverNowIso).getTime() - Date.now();
  };

  const computeCurrentElapsed = useCallback(
    (session: StudySessionDTO | null): number => {
      if (!session) return 0;
      const serverNow = new Date(Date.now() + clockOffsetRef.current);
      return computeElapsedSeconds(
        {
          status: session.status,
          startedAt: new Date(session.startedAt),
          lastResumedAt: session.lastResumedAt
            ? new Date(session.lastResumedAt)
            : null,
          accumulatedSeconds: session.accumulatedSeconds,
        },
        serverNow,
      );
    },
    [],
  );

  const syncDisplayFromSession = useCallback(
    (session: StudySessionDTO | null) => {
      const elapsed = computeCurrentElapsed(session);
      setDisplaySeconds(elapsed);
      return elapsed;
    },
    [computeCurrentElapsed],
  );

  const triggerAlert = useCallback(
    (title: string, description: string, tag: string) => {
      setAlertState({ title, description, tone: "info" });
      if (chimeEnabledRef.current) {
        playAlertChime(audioCtxRef);
      }
      sendBrowserNotification(title, description, tag);
    },
    [],
  );

  const handleToggleChime = () => {
    ensureAudioContext(audioCtxRef);
    setChimeEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(CHIME_PREF_KEY, next ? "1" : "0");
      } catch {
        // Ignore storage access errors
      }
      if (next) {
        playAlertChime(audioCtxRef);
      }
      return next;
    });
  };

  const handleSelectAlert = async (minutes: number, repeat: boolean) => {
    ensureAudioContext(audioCtxRef);
    setCustomError(null);
    setTargetMinutes(minutes);
    setTargetRepeat(repeat);

    if (!activeSession) return;

    writeStoredAlertPref(activeSession.id, { minutes, repeat });

    const elapsedNow = computeCurrentElapsed(activeSession);
    if (minutes > 0) {
      if (repeat) {
        const repeatKey = `${activeSession.id}:${minutes}:repeat`;
        lastRepeatMilestoneRef.current.set(
          repeatKey,
          Math.floor(elapsedNow / (minutes * 60)),
        );
      } else {
        const onceKey = `${activeSession.id}:${minutes}:once`;
        alertedOnceRef.current.delete(onceKey);
        try {
          window.sessionStorage.removeItem(
            firedOnceStorageKey(activeSession.id, minutes),
          );
        } catch {
          // Ignore storage access errors
        }
      }
    }

    // Wait until a duration > 0 is chosen before updating the backend for Off mode switches
    if (minutes === 0 && targetMinutes === 0) return;

    try {
      const res = await api.patch<{
        session: StudySessionDTO;
        serverNow: string;
      }>(`/sessions/${activeSession.id}`, {
        action: "set_target",
        targetMinutes: minutes > 0 ? minutes : null,
        targetRepeat: minutes > 0 ? repeat : false,
      });
      updateOffset(res.data.serverNow);
      setActiveSession(res.data.session);
    } catch (err) {
      setAlertState({
        title: "Could Not Update Alert",
        description: getApiErrorMessage(
          err,
          "Failed to sync session alert target.",
        ),
        tone: "error",
      });
    }
  };

  const handleApplyCustomMinutes = () => {
    const trimmed = customMinutes.trim();
    const parsed = Number(trimmed);
    if (!trimmed || !Number.isInteger(parsed) || parsed < 1 || parsed > 480) {
      setCustomError("Enter whole minutes from 1 to 480 (8h).");
      return;
    }
    setCustomError(null);
    void handleSelectAlert(parsed, targetRepeat);
  };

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

  const nextAlertStatusText = useMemo(() => {
    if (!activeSession || targetMinutes <= 0) return null;
    if (activeSession.status !== "running") {
      return targetRepeat
        ? `Repeat every ${formatMinutes(targetMinutes)} (paused)`
        : `Alert at ${formatMinutes(targetMinutes)} (paused)`;
    }

    const intervalSeconds = targetMinutes * 60;
    if (targetRepeat) {
      const nextMilestoneSeconds =
        (Math.floor(displaySeconds / intervalSeconds) + 1) * intervalSeconds;
      const remaining = Math.max(0, nextMilestoneSeconds - displaySeconds);
      return `Next check-in in ${formatClockSeconds(remaining)} (every ${formatMinutes(targetMinutes)})`;
    }

    if (displaySeconds >= intervalSeconds) {
      return `Target ${formatMinutes(targetMinutes)} reached`;
    }
    return `Alert in ${formatClockSeconds(intervalSeconds - displaySeconds)} (at ${formatMinutes(targetMinutes)})`;
  }, [activeSession, displaySeconds, targetMinutes, targetRepeat]);

  const refreshActiveSession = useCallback(
    async (silent = true) => {
      if (!silent) setSyncing(true);
      try {
        const res = await api.get<{
          session: StudySessionDTO | null;
          serverNow: string;
        }>("/sessions/active");
        updateOffset(res.data.serverNow);
        const nextSession = res.data.session;
        setActiveSession(nextSession);
        syncDisplayFromSession(nextSession);

        // Adopt server alert settings when active (don't wipe local state between repeating ticks or while paused)
        if (
          nextSession?.targetIntervalMinutes &&
          nextSession.targetIntervalMinutes > 0
        ) {
          setTargetMinutes(nextSession.targetIntervalMinutes);
          setTargetRepeat(Boolean(nextSession.targetRepeat));
          writeStoredAlertPref(nextSession.id, {
            minutes: nextSession.targetIntervalMinutes,
            repeat: Boolean(nextSession.targetRepeat),
          });
        }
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

  // Visual 1-second tick derived strictly from persisted server timestamps + Once / Repeat alerts
  useEffect(() => {
    if (!activeSession || activeSession.status !== "running") {
      syncDisplayFromSession(activeSession);
      return;
    }

    const tick = () => {
      const elapsed = syncDisplayFromSession(activeSession);
      const serverNowMs = Date.now() + clockOffsetRef.current;
      const target = targetMinutesRef.current;
      const repeat = targetRepeatRef.current;
      const label =
        activeSession.activityTitle ??
        activeSession.courseName ??
        ACTIVITY_TYPE_LABELS[activeSession.activityType];

      if (target > 0) {
        const intervalSeconds = target * 60;

        if (repeat) {
          const repeatKey = `${activeSession.id}:${target}:repeat`;
          const currentMilestone = Math.floor(elapsed / intervalSeconds);
          const previousMilestone =
            lastRepeatMilestoneRef.current.get(repeatKey);

          // Seed baseline on first sight so reloading at 52m doesn't replay 25m and 50m
          if (previousMilestone === undefined) {
            lastRepeatMilestoneRef.current.set(repeatKey, currentMilestone);
            return;
          }

          if (currentMilestone > previousMilestone) {
            lastRepeatMilestoneRef.current.set(repeatKey, currentMilestone);
            const milestoneLabel = formatMinutes(currentMilestone * target);
            triggerAlert(
              `Check-in: ${milestoneLabel} reached`,
              `You hit ${milestoneLabel} on ${label}. Stretch, hydrate, or take a quick break — timer keeps running.`,
              `session:${repeatKey}:${currentMilestone}`,
            );
          }
          return;
        }

        if (elapsed >= intervalSeconds) {
          const onceKey = `${activeSession.id}:${target}:once`;
          if (alertedOnceRef.current.has(onceKey)) return;

          let alreadyFired = false;
          try {
            alreadyFired =
              window.sessionStorage.getItem(
                firedOnceStorageKey(activeSession.id, target),
              ) === "1";
          } catch {
            // Ignore storage access errors
          }

          alertedOnceRef.current.add(onceKey);
          if (alreadyFired) return;

          try {
            window.sessionStorage.setItem(
              firedOnceStorageKey(activeSession.id, target),
              "1",
            );
          } catch {
            // Ignore storage access errors
          }

          triggerAlert(
            "Session target reached",
            `You reached ${formatMinutes(target)} on ${label}. Pause for a break or keep studying.`,
            `session:${onceKey}`,
          );
        }
        return;
      }

      // Fallback for a server-scheduled target set on another device before local state synced
      const serverTargetMs = activeSession.targetEndsAt
        ? new Date(activeSession.targetEndsAt).getTime()
        : null;
      if (
        serverTargetMs !== null &&
        serverNowMs >= serverTargetMs &&
        serverNowMs - serverTargetMs < 60_000
      ) {
        const key = `${activeSession.id}:ends:${activeSession.targetEndsAt}`;
        if (alertedOnceRef.current.has(key)) return;
        alertedOnceRef.current.add(key);
        triggerAlert(
          "Session target reached",
          `Your target time for ${label} has been reached. Pause for a break or keep studying.`,
          `session:${key}`,
        );
      }
    };

    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [activeSession, syncDisplayFromSession, triggerAlert]);

  // Exact-second foreground start & end alerts for today's blocks + linked active session
  useEffect(() => {
    const checkScheduleAlerts = () => {
      const serverNowMs = Date.now() + clockOffsetRef.current;
      const items = todayActivitiesRef.current;
      const active = activeSessionRef.current;

      if (alertedActivityEventsRef.current === null) {
        const seeded = new Set<string>();
        for (const act of items) {
          if (act.scheduledStartIso) {
            const startMs = new Date(act.scheduledStartIso).getTime();
            if (serverNowMs >= startMs) {
              seeded.add(`start:${act.id}:${act.scheduledStartIso}`);
            }
          }
          if (act.scheduledEndIso) {
            const endMs = new Date(act.scheduledEndIso).getTime();
            if (serverNowMs >= endMs) {
              seeded.add(`end:${act.id}:${act.scheduledEndIso}`);
            }
          }
        }
        if (active?.scheduledActivityId && active.activityScheduledEnd) {
          const endMs = new Date(active.activityScheduledEnd).getTime();
          if (serverNowMs >= endMs) {
            seeded.add(
              `end:${active.scheduledActivityId}:${active.activityScheduledEnd}`,
            );
          }
        }
        alertedActivityEventsRef.current = seeded;
        return;
      }

      const alerted = alertedActivityEventsRef.current;

      for (const act of items) {
        if (act.status !== "pending" && act.status !== "in_progress") continue;

        const startMs = act.scheduledStartIso
          ? new Date(act.scheduledStartIso).getTime()
          : null;
        const endMs = act.scheduledEndIso
          ? new Date(act.scheduledEndIso).getTime()
          : null;
        const startKey = act.scheduledStartIso
          ? `start:${act.id}:${act.scheduledStartIso}`
          : null;
        const endKey = act.scheduledEndIso
          ? `end:${act.id}:${act.scheduledEndIso}`
          : null;

        if (endKey && endMs !== null && serverNowMs >= endMs) {
          if (startKey) alerted.add(startKey);
          if (!alerted.has(endKey)) {
            alerted.add(endKey);
            triggerAlert(
              "Study block finished",
              `"${act.title}" reached its end time (${act.endTime}). Mark it completed or take a break.`,
              endKey,
            );
          }
        } else if (
          act.status === "pending" &&
          startKey &&
          startMs !== null &&
          serverNowMs >= startMs &&
          !alerted.has(startKey)
        ) {
          alerted.add(startKey);
          triggerAlert(
            "Study block starting",
            `"${act.title}" is scheduled for ${act.startTime}.`,
            startKey,
          );
        }
      }

      if (active?.scheduledActivityId && active.activityScheduledEnd) {
        const activeEndMs = new Date(active.activityScheduledEnd).getTime();
        const activeEndKey = `end:${active.scheduledActivityId}:${active.activityScheduledEnd}`;
        if (serverNowMs >= activeEndMs && !alerted.has(activeEndKey)) {
          alerted.add(activeEndKey);
          const endLabel = formatTimeInZone(
            active.activityScheduledEnd,
            initialData.timezone,
          );
          const label = active.activityTitle ?? "Linked study block";
          triggerAlert(
            "Study block finished",
            `"${label}" reached its end time (${endLabel}). Mark it completed or take a break.`,
            activeEndKey,
          );
        }
      }
    };

    checkScheduleAlerts();
    const id = window.setInterval(checkScheduleAlerts, 1000);
    const onVis = () => {
      if (document.visibilityState === "visible") checkScheduleAlerts();
    };
    document.addEventListener("visibilitychange", onVis);

    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [initialData.timezone, triggerAlert]);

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
    ensureAudioContext(audioCtxRef);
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
        targetMinutes: targetMinutes > 0 ? targetMinutes : null,
        targetRepeat: targetMinutes > 0 ? targetRepeat : false,
      });
      updateOffset(res.data.serverNow);
      if (targetMinutes > 0) {
        writeStoredAlertPref(res.data.session.id, {
          minutes: targetMinutes,
          repeat: targetRepeat,
        });
        if (targetRepeat) {
          lastRepeatMilestoneRef.current.set(
            `${res.data.session.id}:${targetMinutes}:repeat`,
            0,
          );
        } else {
          try {
            window.sessionStorage.removeItem(
              firedOnceStorageKey(res.data.session.id, targetMinutes),
            );
          } catch {
            // Ignore storage access errors
          }
        }
      }
      hydratedSessionIdRef.current = res.data.session.id;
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
    if (action === "resume") ensureAudioContext(audioCtxRef);
    setMutating(true);
    try {
      const res = await api.patch<{
        session: StudySessionDTO;
        serverNow: string;
      }>(`/sessions/${activeSession.id}`, {
        action,
        markActivityCompleted,
        ...(action === "resume"
          ? {
              targetMinutes: targetMinutes > 0 ? targetMinutes : null,
              targetRepeat: targetMinutes > 0 ? targetRepeat : false,
            }
          : {}),
      });
      updateOffset(res.data.serverNow);

      if (action === "pause" || action === "resume") {
        setActiveSession(res.data.session);
        syncDisplayFromSession(res.data.session);
      } else {
        const closedActivityId = activeSession.scheduledActivityId;
        try {
          window.sessionStorage.removeItem(alertStorageKey(activeSession.id));
        } catch {
          // Ignore storage access errors
        }
        hydratedSessionIdRef.current = null;
        setActiveSession(null);
        setDisplaySeconds(0);
        setTargetMinutes(0);
        setTargetRepeat(false);
        setCustomMinutes("");
        setCustomError(null);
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

  const renderAlertControls = () => (
    <div className="space-y-2.5 rounded-lg border bg-muted/20 p-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Bell className="h-3.5 w-3.5 shrink-0" />
          Check-in alert (timer keeps running)
        </span>

        <div className="flex flex-wrap items-center justify-between gap-1.5 sm:justify-start">
          <div className="inline-flex items-center rounded-md border bg-background p-0.5">
            <Button
              type="button"
              size="sm"
              className="h-7 px-2.5 text-xs"
              variant={!targetRepeat ? "default" : "ghost"}
              onClick={() => void handleSelectAlert(targetMinutes, false)}
            >
              Once
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-7 px-2.5 text-xs"
              variant={targetRepeat ? "default" : "ghost"}
              onClick={() => void handleSelectAlert(targetMinutes, true)}
            >
              <Repeat className="mr-1 h-3 w-3" />
              Repeat
            </Button>
          </div>

          <Button
            type="button"
            size="sm"
            variant={chimeEnabled ? "outline" : "ghost"}
            className="h-8 px-2.5 text-xs"
            onClick={handleToggleChime}
            title={chimeEnabled ? "Disable chime sound" : "Enable chime sound"}
          >
            {chimeEnabled ? (
              <Volume2 className="mr-1 h-3.5 w-3.5" />
            ) : (
              <VolumeX className="mr-1 h-3.5 w-3.5 text-muted-foreground" />
            )}
            {chimeEnabled ? "Chime" : "Muted"}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {TARGET_PRESETS.map((mins) => (
          <Button
            key={mins}
            type="button"
            size="sm"
            variant={targetMinutes === mins ? "default" : "outline"}
            onClick={() => {
              if (mins > 0) setCustomMinutes(String(mins));
              void handleSelectAlert(mins, targetRepeat);
            }}
          >
            {formatPresetLabel(mins)}
          </Button>
        ))}

        <div
          className="flex w-full items-center gap-1.5 pt-0.5 sm:w-auto sm:pt-0 sm:pl-1"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleApplyCustomMinutes();
            }
          }}
        >
          <Input
            type="number"
            min={1}
            max={480}
            inputMode="numeric"
            value={customMinutes}
            onChange={(e) => {
              setCustomMinutes(e.target.value);
              if (customError) setCustomError(null);
            }}
            placeholder="Custom min (1–480)"
            className="h-9 min-w-0 flex-1 text-base sm:h-8 sm:w-28 sm:flex-none sm:text-xs"
            aria-label="Custom alert minutes"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9 shrink-0 sm:h-8"
            onClick={handleApplyCustomMinutes}
          >
            Set
          </Button>
        </div>
      </div>

      {customError && <p className="text-xs text-destructive">{customError}</p>}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Study Tracker</h1>
          <p className="text-sm text-muted-foreground">
            Timestamp-backed timer synced across devices ({initialData.timezone}
            ).
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          className="self-start sm:self-auto"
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
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <CardTitle>
                {activeSession ? "Active Session" : "Start a Study Session"}
              </CardTitle>
              <CardDescription className="wrap-break-word">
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
            <p className="font-mono text-4xl font-bold tracking-tight tabular-nums sm:text-6xl">
              {formatClockSeconds(displaySeconds)}
            </p>
            {activeSession ? (
              <div className="mt-2 space-y-1">
                <p className="text-xs text-muted-foreground">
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
                {nextAlertStatusText && (
                  <p className="text-xs font-medium text-primary tabular-nums">
                    {nextAlertStatusText}
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">
                Persisted in PostgreSQL — safe to refresh or continue on your
                phone.
              </p>
            )}
          </div>

          {activeSession ? (
            <div className="space-y-4">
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

              {renderAlertControls()}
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
                <div className="min-w-0 space-y-1.5">
                  <Label>Session Type</Label>
                  <Select
                    value={activityType}
                    onValueChange={(v) => {
                      if (v) setActivityType(v as StudyActivityType);
                    }}
                  >
                    <SelectTrigger className="w-full min-w-0">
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

                <div className="min-w-0 space-y-1.5">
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
                    <SelectTrigger className="w-full min-w-0">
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

                <div className="min-w-0 space-y-1.5">
                  <Label>Course (optional)</Label>
                  <Select
                    value={selectedCourseId}
                    onValueChange={(value) =>
                      setSelectedCourseId(value ?? "none")
                    }
                  >
                    <SelectTrigger className="w-full min-w-0">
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

              {renderAlertControls()}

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
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="wrap-break-word font-medium">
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

                    <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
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

      {/* Cancel confirmation */}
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
