import { and, eq, inArray, like, sql } from "drizzle-orm";
import {
  Expo,
  type ExpoPushMessage,
  type ExpoPushTicket,
} from "expo-server-sdk";
import * as webpush from "web-push";
import { db } from "@/db";
import {
  dailyPlans,
  type ExpoReceiptRef,
  pushSubscriptions,
  scheduledActivities,
  scheduledNotifications,
} from "@/db/schema";
import { formatTimeInZone } from "../timezone";

const MAX_ATTEMPTS = 3;
const BATCH_SIZE = 25;
const STUDY_REMINDER_LEAD_MS = 5 * 60_000;

interface ClaimedNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  targetUrl: string;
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
      sn.attempts
  `);

  const rows = result.rows as Array<{
    id: string;
    type: string;
    title: string;
    body: string;
    target_url: string;
    attempts: number;
  }>;

  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    targetUrl: row.target_url,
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
  await db
    .insert(scheduledNotifications)
    .values({
      type: params.type,
      title: params.title,
      body: params.body,
      targetUrl: params.targetUrl ?? "/dashboard",
      scheduledFor: params.scheduledFor,
      dedupeKey: params.dedupeKey,
    })
    .onConflictDoNothing({ target: scheduledNotifications.dedupeKey });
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

  const activities = await db
    .select({
      id: scheduledActivities.id,
      title: scheduledActivities.title,
      activityType: scheduledActivities.activityType,
      scheduledStart: scheduledActivities.scheduledStart,
      scheduledEnd: scheduledActivities.scheduledEnd,
      status: scheduledActivities.status,
    })
    .from(scheduledActivities)
    .where(eq(scheduledActivities.dailyPlanId, dailyPlanId));

  const nowMs = Date.now();
  let scheduled = 0;

  for (const activity of activities) {
    if (activity.activityType === "break") {
      if (activity.status !== "pending" && activity.status !== "in_progress") {
        continue;
      }

      const endMs = activity.scheduledEnd.getTime();
      if (endMs <= nowMs) continue;

      await enqueueNotification({
        type: "break_ending",
        title: "Break is over",
        body: `"${activity.title}" ended at ${formatTimeInZone(activity.scheduledEnd, plan.timezone)}. Ready to get back on track?`,
        targetUrl: "/tracker",
        scheduledFor: activity.scheduledEnd,
        dedupeKey: `plan:${dailyPlanId}:break:${activity.id}:${endMs}`,
      });
      scheduled += 1;
      continue;
    }

    if (activity.status !== "pending") continue;

    const startMs = activity.scheduledStart.getTime();
    if (startMs <= nowMs) continue;

    const leadMs = startMs - STUDY_REMINDER_LEAD_MS;
    const triggerAt = new Date(leadMs > nowMs ? leadMs : startMs);
    const startLabel = formatTimeInZone(activity.scheduledStart, plan.timezone);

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

  return { scheduled };
};
