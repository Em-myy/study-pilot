import { and, eq, gte, inArray, like, lte, sql } from "drizzle-orm";
import {
  Expo,
  type ExpoPushMessage,
  type ExpoPushTicket,
} from "expo-server-sdk";
import * as webpush from "web-push";
import { db } from "@/db";
import {
  breakRequests,
  courses,
  dailyPlans,
  type ExpoReceiptRef,
  pushSubscriptions,
  scheduledActivities,
  scheduledNotifications,
  studySessions,
} from "@/db/schema";
import { computeElapsedSeconds } from "../domain/timer";
import {
  ACTIVITY_TYPE_LABELS,
  type ActivityType,
  formatMinutes,
} from "../format";
import { scheduleDispatchAt } from "../qstash";
import { formatTimeInZone } from "../timezone";

const MAX_ATTEMPTS = 3;
const BATCH_SIZE = 25;
const STUDY_REMINDER_LEAD_MS = 5 * 60_000;
const REPEAT_SESSION_KEY_RE = /^session:([^:]+):repeat:(\d+):(\d+)$/;

interface ClaimedNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  targetUrl: string;
  dedupeKey: string;
  attempts: number;
}

export interface DispatchSummary {
  claimed: number;
  sent: number;
  requeued: number;
  failed: number;
  prunedSubscriptions: number;
  receiptsChecked: number;
}

let vapidConfigured = false;
let expoClient: Expo | null = null;

const ensureVapidConfigured = (): boolean => {
  if (vapidConfigured) return true;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;

  if (!publicKey || !privateKey || !subject) {
    return false;
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);
  vapidConfigured = true;
  return true;
};

const getExpoClient = (): Expo => {
  if (!expoClient) {
    expoClient = new Expo(
      process.env.EXPO_ACCESS_TOKEN
        ? { accessToken: process.env.EXPO_ACCESS_TOKEN }
        : undefined,
    );
  }
  return expoClient;
};

const getHttpStatusCode = (err: unknown): number | null => {
  if (typeof err === "object" && err !== null && "statusCode" in err) {
    const code = (err as { statusCode?: unknown }).statusCode;
    return typeof code === "number" ? code : null;
  }
  return null;
};

const claimDueNotifications = async (): Promise<ClaimedNotification[]> => {
  const result = await db.execute(sql`
    WITH claimed AS (
      SELECT id
      FROM scheduled_notifications
      WHERE (
        (status = 'pending' AND scheduled_for <= now())
        OR (status = 'processing' AND updated_at < now() - interval '5 minutes')
      )
      AND attempts < ${MAX_ATTEMPTS}
      ORDER BY scheduled_for ASC
      LIMIT ${BATCH_SIZE}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE scheduled_notifications sn
    SET status = 'processing',
        attempts = sn.attempts + 1,
        updated_at = now()
    FROM claimed
    WHERE sn.id = claimed.id
    RETURNING
      sn.id,
      sn.type,
      sn.title,
      sn.body,
      sn.target_url,
      sn.dedupe_key,
      sn.attempts
  `);

  const rows = result.rows as Array<{
    id: string;
    type: string;
    title: string;
    body: string;
    target_url: string;
    dedupe_key: string;
    attempts: number;
  }>;

  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    targetUrl: row.target_url,
    dedupeKey: row.dedupe_key,
    attempts: Number(row.attempts),
  }));
};

const pruneSubscriptions = async (ids: Set<string>): Promise<number> => {
  if (ids.size === 0) return 0;
  const idList = Array.from(ids);
  await db
    .delete(pushSubscriptions)
    .where(inArray(pushSubscriptions.id, idList));
  return idList.length;
};

const resolveSessionNotificationLabel = async (
  session: typeof studySessions.$inferSelect,
): Promise<string> => {
  if (session.scheduledActivityId) {
    const [activity] = await db
      .select({ title: scheduledActivities.title })
      .from(scheduledActivities)
      .where(eq(scheduledActivities.id, session.scheduledActivityId))
      .limit(1);
    if (activity?.title) return activity.title;
  }

  if (session.courseId) {
    const [course] = await db
      .select({ name: courses.name })
      .from(courses)
      .where(eq(courses.id, session.courseId))
      .limit(1);
    if (course?.name) return course.name;
  }

  return ACTIVITY_TYPE_LABELS[
    session.activityType as Exclude<ActivityType, "break">
  ];
};

const scheduleNextRepeatingSessionAlert = async (dedupeKey: string) => {
  const match = REPEAT_SESSION_KEY_RE.exec(dedupeKey);
  if (!match) return;

  const sessionId = match[1];
  const intervalMinutes = Number(match[2]);
  const scheduledMs = Number(match[3]);
  if (!Number.isFinite(intervalMinutes) || intervalMinutes <= 0) return;

  // Never override if the user changed alert settings while this notification was sending
  const [existingPending] = await db
    .select({ id: scheduledNotifications.id })
    .from(scheduledNotifications)
    .where(
      and(
        eq(scheduledNotifications.status, "pending"),
        like(scheduledNotifications.dedupeKey, `session:${sessionId}:%`),
      ),
    )
    .limit(1);

  if (existingPending) return;

  const [session] = await db
    .select()
    .from(studySessions)
    .where(eq(studySessions.id, sessionId))
    .limit(1);

  if (!session || session.status !== "running") return;

  const referenceNow = new Date(
    Math.max(Date.now(), Number.isFinite(scheduledMs) ? scheduledMs : 0),
  );
  const elapsedSeconds = computeElapsedSeconds(session, referenceNow);
  const label = await resolveSessionNotificationLabel(session);

  await scheduleSessionTargetNotification({
    sessionId: session.id,
    label,
    targetMinutes: intervalMinutes,
    repeat: true,
    elapsedSeconds,
    now: referenceNow,
  });
};

export const dispatchDueNotifications = async (): Promise<DispatchSummary> => {
  const claimed = await claimDueNotifications();
  const summary: DispatchSummary = {
    claimed: claimed.length,
    sent: 0,
    requeued: 0,
    failed: 0,
    prunedSubscriptions: 0,
    receiptsChecked: 0,
  };

  if (claimed.length === 0) {
    return summary;
  }

  const subscriptions = await db.select().from(pushSubscriptions);
  const webSubs = subscriptions.filter((s) => s.channel === "web_push");
  const expoSubs = subscriptions.filter((s) => s.channel === "expo");
  const hasVapid = webSubs.length > 0 ? ensureVapidConfigured() : false;
  const expo = expoSubs.length > 0 ? getExpoClient() : null;
  const deadSubscriptionIds = new Set<string>();

  for (const notification of claimed) {
    if (subscriptions.length === 0) {
      await db
        .update(scheduledNotifications)
        .set({
          status: "sent",
          sentAt: new Date(),
          lastError: "No subscribed devices.",
          updatedAt: new Date(),
        })
        .where(eq(scheduledNotifications.id, notification.id));
      summary.sent += 1;
      try {
        await scheduleNextRepeatingSessionAlert(notification.dedupeKey);
      } catch (err) {
        console.error("Failed to queue next repeating session alert:", err);
      }
      continue;
    }

    let deliveredCount = 0;
    const errors: string[] = [];
    const expoReceiptRefs: ExpoReceiptRef[] = [];

    // 1. Send to PWA Web Push subscribers
    if (webSubs.length > 0) {
      if (!hasVapid) {
        errors.push("VAPID environment variables are missing.");
      } else {
        const payload = JSON.stringify({
          title: notification.title,
          body: notification.body,
          url: notification.targetUrl,
          tag: notification.type,
        });

        await Promise.all(
          webSubs.map(async (sub) => {
            if (!sub.p256dh || !sub.auth) {
              deadSubscriptionIds.add(sub.id);
              return;
            }
            try {
              await webpush.sendNotification(
                {
                  endpoint: sub.target,
                  keys: { p256dh: sub.p256dh, auth: sub.auth },
                },
                payload,
                { TTL: 3600 },
              );
              deliveredCount += 1;
            } catch (err) {
              const statusCode = getHttpStatusCode(err);
              if (statusCode === 404 || statusCode === 410) {
                deadSubscriptionIds.add(sub.id);
              } else {
                const msg =
                  err instanceof Error ? err.message : "Unknown Web Push error";
                errors.push(`WebPush(${sub.id}): ${msg}`);
              }
            }
          }),
        );
      }
    }

    // 2. Send to Expo mobile app subscribers (batched in chunks of 100)
    if (expo && expoSubs.length > 0) {
      const validExpoSubs = expoSubs.filter((sub) => {
        if (!Expo.isExpoPushToken(sub.target)) {
          deadSubscriptionIds.add(sub.id);
          return false;
        }
        return true;
      });

      const messages: ExpoPushMessage[] = validExpoSubs.map((sub) => ({
        to: sub.target,
        sound: "default",
        priority: "high",
        title: notification.title,
        body: notification.body,
        data: {
          url: notification.targetUrl,
          type: notification.type,
        },
      }));

      const chunks = expo.chunkPushNotifications(messages);
      let offset = 0;

      for (const chunk of chunks) {
        const chunkSubs = validExpoSubs.slice(offset, offset + chunk.length);
        offset += chunk.length;

        try {
          const tickets: ExpoPushTicket[] =
            await expo.sendPushNotificationsAsync(chunk);

          for (let i = 0; i < tickets.length; i += 1) {
            const ticket = tickets[i];
            const sub = chunkSubs[i];
            if (ticket.status === "ok") {
              deliveredCount += 1;
              expoReceiptRefs.push({
                receiptId: ticket.id,
                subscriptionId: sub.id,
              });
            } else if (ticket.details?.error === "DeviceNotRegistered") {
              deadSubscriptionIds.add(sub.id);
            } else {
              errors.push(`Expo(${sub.id}): ${ticket.message}`);
            }
          }
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : "Unknown Expo send error";
          errors.push(`ExpoBatch: ${msg}`);
        }
      }
    }

    // 3. Persist notification outcome
    if (deliveredCount > 0) {
      await db
        .update(scheduledNotifications)
        .set({
          status: "sent",
          sentAt: new Date(),
          expoReceiptRefs: expoReceiptRefs.length > 0 ? expoReceiptRefs : null,
          lastError:
            errors.length > 0 ? errors.join("; ").slice(0, 1000) : null,
          updatedAt: new Date(),
        })
        .where(eq(scheduledNotifications.id, notification.id));
      summary.sent += 1;

      try {
        await scheduleNextRepeatingSessionAlert(notification.dedupeKey);
      } catch (err) {
        console.error("Failed to queue next repeating session alert:", err);
      }
    } else {
      const shouldFail = notification.attempts >= MAX_ATTEMPTS;
      await db
        .update(scheduledNotifications)
        .set({
          status: shouldFail ? "failed" : "pending",
          lastError:
            errors.length > 0
              ? errors.join("; ").slice(0, 1000)
              : "No reachable subscriptions.",
          updatedAt: new Date(),
        })
        .where(eq(scheduledNotifications.id, notification.id));

      if (shouldFail) {
        summary.failed += 1;
      } else {
        summary.requeued += 1;
        await scheduleDispatchAt(
          new Date(Date.now() + 60_000),
          `${notification.id}-r${notification.attempts}`,
        );
      }
    }
  }

  summary.prunedSubscriptions = await pruneSubscriptions(deadSubscriptionIds);
  return summary;
};

export const checkPendingExpoReceipts = async (): Promise<{
  checked: number;
  pruned: number;
}> => {
  const result = await db.execute(sql`
    SELECT id, expo_receipt_refs
    FROM scheduled_notifications
    WHERE status = 'sent'
      AND receipts_checked_at IS NULL
      AND expo_receipt_refs IS NOT NULL
      AND sent_at <= now() - interval '15 seconds'
    LIMIT 25
  `);

  const rows = result.rows as Array<{
    id: string;
    expo_receipt_refs: ExpoReceiptRef[] | null;
  }>;

  if (rows.length === 0) {
    return { checked: 0, pruned: 0 };
  }

  const receiptToSub = new Map<string, string>();
  const rowIds: string[] = [];

  for (const row of rows) {
    rowIds.push(row.id);
    if (!Array.isArray(row.expo_receipt_refs)) continue;
    for (const ref of row.expo_receipt_refs) {
      receiptToSub.set(ref.receiptId, ref.subscriptionId);
    }
  }

  const receiptIds = Array.from(receiptToSub.keys());
  const deadSubIds = new Set<string>();

  if (receiptIds.length > 0) {
    const expo = getExpoClient();
    const chunks = expo.chunkPushNotificationReceiptIds(receiptIds);

    for (const chunk of chunks) {
      const receipts = await expo.getPushNotificationReceiptsAsync(chunk);
      for (const [receiptId, receipt] of Object.entries(receipts)) {
        if (
          receipt.status === "error" &&
          receipt.details?.error === "DeviceNotRegistered"
        ) {
          const subId = receiptToSub.get(receiptId);
          if (subId) deadSubIds.add(subId);
        }
      }
    }
  }

  const pruned = await pruneSubscriptions(deadSubIds);

  await db
    .update(scheduledNotifications)
    .set({
      receiptsCheckedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(inArray(scheduledNotifications.id, rowIds));

  return { checked: receiptIds.length, pruned };
};

/**
 * Convenience helper to enqueue a reminder from planner/break API routes.
 */
export const enqueueNotification = async (params: {
  type:
    | "study_block_reminder"
    | "break_ending"
    | "daily_digest"
    | "goal_reminder"
    | "custom";
  title: string;
  body: string;
  targetUrl?: string;
  scheduledFor: Date;
  dedupeKey: string;
}) => {
  const inserted = await db
    .insert(scheduledNotifications)
    .values({
      type: params.type,
      title: params.title,
      body: params.body,
      targetUrl: params.targetUrl ?? "/dashboard",
      scheduledFor: params.scheduledFor,
      dedupeKey: params.dedupeKey,
    })
    .onConflictDoNothing({ target: scheduledNotifications.dedupeKey })
    .returning({ id: scheduledNotifications.id });

  if (inserted.length > 0) {
    await scheduleDispatchAt(params.scheduledFor, inserted[0].id);
  }
};

export const cancelPlanNotifications = async (dailyPlanId: string) => {
  await db
    .delete(scheduledNotifications)
    .where(
      and(
        eq(scheduledNotifications.status, "pending"),
        like(scheduledNotifications.dedupeKey, `plan:${dailyPlanId}:%`),
      ),
    );
};

export const syncPlanNotifications = async (
  dailyPlanId: string,
): Promise<{ scheduled: number }> => {
  const [plan] = await db
    .select({
      id: dailyPlans.id,
      timezone: dailyPlans.timezone,
    })
    .from(dailyPlans)
    .where(eq(dailyPlans.id, dailyPlanId))
    .limit(1);

  if (!plan) {
    return { scheduled: 0 };
  }

  // Clear stale pending alerts for this plan before queueing the updated schedule
  await cancelPlanNotifications(dailyPlanId);

  const [activities, breaks] = await Promise.all([
    db
      .select({
        id: scheduledActivities.id,
        title: scheduledActivities.title,
        activityType: scheduledActivities.activityType,
        scheduledStart: scheduledActivities.scheduledStart,
        scheduledEnd: scheduledActivities.scheduledEnd,
        status: scheduledActivities.status,
      })
      .from(scheduledActivities)
      .where(eq(scheduledActivities.dailyPlanId, dailyPlanId)),
    db
      .select({
        id: breakRequests.id,
        startTime: breakRequests.startTime,
        endTime: breakRequests.endTime,
        reason: breakRequests.reason,
        status: breakRequests.status,
      })
      .from(breakRequests)
      .where(
        and(
          eq(breakRequests.dailyPlanId, dailyPlanId),
          inArray(breakRequests.status, ["pending", "approved", "active"]),
        ),
      ),
  ]);

  const nowMs = Date.now();
  const scheduledKeys = new Set<string>();
  const breakStartTimes = new Set<number>();
  let scheduled = 0;

  const queueBreakAlerts = async (
    label: string,
    startTime: Date,
    endTime: Date,
  ) => {
    const startMs = startTime.getTime();
    const endMs = endTime.getTime();
    breakStartTimes.add(startMs);

    const startKey = `plan:${dailyPlanId}:break-start:${startMs}`;
    if (startMs > nowMs && !scheduledKeys.has(startKey)) {
      scheduledKeys.add(startKey);
      await enqueueNotification({
        type: "custom",
        title: "Break started",
        body: `${label} runs until ${formatTimeInZone(endTime, plan.timezone)}.`,
        targetUrl: "/breaks",
        scheduledFor: startTime,
        dedupeKey: startKey,
      });
      scheduled += 1;
    }

    const endKey = `plan:${dailyPlanId}:break-end:${endMs}`;
    if (endMs > nowMs && !scheduledKeys.has(endKey)) {
      scheduledKeys.add(endKey);
      await enqueueNotification({
        type: "break_ending",
        title: "Break is over",
        body: `${label} ended at ${formatTimeInZone(endTime, plan.timezone)}. Ready to get back on track?`,
        targetUrl: "/tracker",
        scheduledFor: endTime,
        dedupeKey: endKey,
      });
      scheduled += 1;
    }
  };

  // Queue alerts for break activities in the daily plan
  for (const activity of activities) {
    if (activity.activityType !== "break") continue;
    if (activity.status !== "pending" && activity.status !== "in_progress") {
      continue;
    }
    await queueBreakAlerts(
      `"${activity.title}"`,
      activity.scheduledStart,
      activity.scheduledEnd,
    );
  }

  // Queue alerts for break_requests (including "Save Break Only" rows not in scheduled_activities)
  for (const br of breaks) {
    const label = br.reason ? `"${br.reason}"` : "Scheduled break";
    await queueBreakAlerts(label, br.startTime, br.endTime);
  }

  // Queue reminders & completion alerts for study blocks
  for (const activity of activities) {
    if (activity.activityType === "break") continue;

    const startMs = activity.scheduledStart.getTime();
    const endMs = activity.scheduledEnd.getTime();

    if (activity.status === "pending" && startMs > nowMs) {
      const leadMs = startMs - STUDY_REMINDER_LEAD_MS;
      const triggerAt = new Date(leadMs > nowMs ? leadMs : startMs);
      const startLabel = formatTimeInZone(
        activity.scheduledStart,
        plan.timezone,
      );

      await enqueueNotification({
        type: "study_block_reminder",
        title: leadMs > nowMs ? "Up next in 5 minutes" : "Study block starting",
        body: `${activity.title} starts at ${startLabel}.`,
        targetUrl: "/tracker",
        scheduledFor: triggerAt,
        dedupeKey: `plan:${dailyPlanId}:block:${activity.id}:${triggerAt.getTime()}`,
      });
      scheduled += 1;
    }

    if (
      (activity.status === "pending" || activity.status === "in_progress") &&
      endMs > nowMs &&
      !breakStartTimes.has(endMs)
    ) {
      const endLabel = formatTimeInZone(activity.scheduledEnd, plan.timezone);
      await enqueueNotification({
        type: "custom",
        title: "Study block finished",
        body: `"${activity.title}" reached its end time (${endLabel}). Mark it completed or take a break.`,
        targetUrl: "/tracker",
        scheduledFor: activity.scheduledEnd,
        dedupeKey: `plan:${dailyPlanId}:block-end:${activity.id}:${endMs}`,
      });
      scheduled += 1;
    }
  }

  return { scheduled };
};

export const cancelSessionNotifications = async (sessionId: string) => {
  await db
    .delete(scheduledNotifications)
    .where(
      and(
        eq(scheduledNotifications.status, "pending"),
        like(scheduledNotifications.dedupeKey, `session:${sessionId}:%`),
      ),
    );
};

export const scheduleSessionTargetNotification = async (params: {
  sessionId: string;
  label: string;
  targetMinutes: number;
  repeat?: boolean;
  elapsedSeconds?: number;
  now?: Date;
}) => {
  await cancelSessionNotifications(params.sessionId);

  const now = params.now ?? new Date();
  const repeat = Boolean(params.repeat);
  const intervalSeconds = params.targetMinutes * 60;
  const elapsed = Math.max(0, Math.floor(params.elapsedSeconds ?? 0));

  let scheduledFor: Date;
  let milestoneMinutes: number;

  if (repeat) {
    const nextIndex = Math.floor(elapsed / intervalSeconds) + 1;
    const remainingSeconds = nextIndex * intervalSeconds - elapsed;
    scheduledFor = new Date(now.getTime() + remainingSeconds * 1000);
    milestoneMinutes = nextIndex * params.targetMinutes;
  } else {
    const remainingSeconds = intervalSeconds - elapsed;
    if (remainingSeconds <= 0) {
      return null;
    }
    scheduledFor = new Date(now.getTime() + remainingSeconds * 1000);
    milestoneMinutes = params.targetMinutes;
  }

  if (scheduledFor.getTime() <= now.getTime()) {
    return null;
  }

  const kind = repeat ? "repeat" : "target";
  const dedupeKey = `session:${params.sessionId}:${kind}:${params.targetMinutes}:${scheduledFor.getTime()}`;

  await enqueueNotification({
    type: "custom",
    title: repeat
      ? `Check-in: ${formatMinutes(milestoneMinutes)} reached`
      : "Session target reached",
    body: repeat
      ? `You hit ${formatMinutes(milestoneMinutes)} on ${params.label}. Stretch, hydrate, or take a quick break — timer keeps running.`
      : `You reached ${formatMinutes(milestoneMinutes)} on ${params.label}. Pause for a break or keep studying.`,
    targetUrl: "/tracker",
    scheduledFor,
    dedupeKey,
  });

  return scheduledFor;
};

export const enqueueUpcomingNotificationsForQStash =
  async (): Promise<number> => {
    const nowMs = Date.now();
    // 5d 22h to 6d 23h 55m covers a full 24h+ Vercel cron cycle with jitter
    const windowStart = new Date(nowMs + (5 * 24 + 22) * 60 * 60 * 1000);
    const windowEnd = new Date(nowMs + (7 * 24 * 60 - 5) * 60 * 1000);

    const upcoming = await db
      .select({
        id: scheduledNotifications.id,
        scheduledFor: scheduledNotifications.scheduledFor,
      })
      .from(scheduledNotifications)
      .where(
        and(
          eq(scheduledNotifications.status, "pending"),
          gte(scheduledNotifications.scheduledFor, windowStart),
          lte(scheduledNotifications.scheduledFor, windowEnd),
        ),
      );

    let enqueued = 0;
    for (const row of upcoming) {
      const messageId = await scheduleDispatchAt(row.scheduledFor, row.id);
      if (messageId) enqueued += 1;
    }

    return enqueued;
  };
