export type TimerSessionStatus =
  | "running"
  | "paused"
  | "completed"
  | "cancelled";

export interface TimerSessionLike {
  status: TimerSessionStatus;
  startedAt: Date;
  lastResumedAt: Date | null;
  accumulatedSeconds: number;
  durationSeconds?: number;
}

export const computeElapsedSeconds: (
  session: TimerSessionLike,
  now?: Date,
) => number = (session, now = new Date()) => {
  const base = Math.max(0, Math.floor(session.accumulatedSeconds));

  if (session.status === "running") {
    const anchor = session.lastResumedAt ?? session.startedAt;
    const runningDelta = Math.max(
      0,
      Math.floor((now.getTime() - anchor.getTime()) / 1000),
    );
    return base + runningDelta;
  }

  if (session.status === "paused") {
    return base;
  }

  return Math.max(0, Math.floor(session.durationSeconds ?? base));
};

export const buildPausePatch = (
  session: TimerSessionLike,
  now: Date = new Date(),
) => {
  if (session.status !== "running") {
    throw new Error("Only a running session can be paused.");
  }

  const accumulatedSeconds = computeElapsedSeconds(session, now);
  return {
    status: "paused" as const,
    lastResumedAt: null,
    accumulatedSeconds,
  };
};

export const buildResumePatch = (
  session: TimerSessionLike,
  now: Date = new Date(),
) => {
  if (session.status !== "paused") {
    throw new Error("Only a paused session can be resumed.");
  }

  return {
    status: "running" as const,
    lastResumedAt: now,
  };
};

export const buildStopPatch = (
  session: TimerSessionLike,
  now: Date = new Date(),
) => {
  if (session.status !== "running" && session.status !== "paused") {
    throw new Error("Session is already closed.");
  }

  const totalSeconds = computeElapsedSeconds(session, now);
  return {
    status: "completed" as const,
    endedAt: now,
    lastResumedAt: null,
    accumulatedSeconds: totalSeconds,
    durationSeconds: totalSeconds,
  };
};
