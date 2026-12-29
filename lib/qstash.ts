import { Client } from "@upstash/qstash";

// Upstash QStash Free allows up to 7 days max delay (leave a 5-minute buffer)
const MAX_FREE_DELAY_SECONDS = 7 * 24 * 60 * 60 - 300;

let cachedClient: Client | null = null;
let cachedToken: string | null = null;
let cachedBaseUrl: string | null = null;

const isLocalHostUrl = (value: string): boolean => {
  try {
    const { hostname } = new URL(value);
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "[::1]"
    );
  } catch {
    return false;
  }
};

const getQStashClient = (): Client | null => {
  const token = process.env.QSTASH_TOKEN?.trim();
  if (!token) return null;

  const baseUrl = process.env.QSTASH_URL?.trim().replace(/\/$/, "") || null;

  if (!cachedClient || cachedToken !== token || cachedBaseUrl !== baseUrl) {
    cachedClient = new Client({
      token,
      ...(baseUrl ? { baseUrl } : {}),
    });
    cachedToken = token;
    cachedBaseUrl = baseUrl;
  }

  return cachedClient;
};

/**
 * Schedules a single exact-time call to POST /api/notifications/dispatch.
 * Zero idle calls — safe for Vercel Hobby and scale-to-zero Postgres free tiers.
 * Returns null if env vars are missing, APP_URL is localhost with cloud QStash,
 * or runAt is >7 days away (let the daily Vercel cron enqueue those later).
 */
export const scheduleDispatchAt = async (
  runAt: Date,
  tag: string,
): Promise<string | null> => {
  const client = getQStashClient();
  const baseUrl = process.env.APP_URL?.trim().replace(/\/$/, "");
  const cronSecret = process.env.CRON_SECRET?.trim();

  if (!client || !baseUrl || !cronSecret) {
    return null;
  }

  const qstashUrl = process.env.QSTASH_URL?.trim() ?? "";
  if (isLocalHostUrl(baseUrl) && !isLocalHostUrl(qstashUrl)) {
    return null;
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const notBefore = Math.floor(runAt.getTime() / 1000);
  const delaySeconds = notBefore - nowSeconds;

  if (delaySeconds > MAX_FREE_DELAY_SECONDS) {
    return null;
  }

  // Round key to the minute so re-saving the same alert deduplicates cleanly
  // within QStash's 10-minute deduplication window.
  const minuteBucket = Math.floor(notBefore / 60);
  const safeTag = tag.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "alert";

  try {
    const res = await client.publishJSON({
      url: `${baseUrl}/api/notifications/dispatch`,
      headers: {
        Authorization: `Bearer ${cronSecret}`,
      },
      body: { source: "qstash", tag: safeTag },
      // Deliver immediately if the timestamp just passed; otherwise fire at notBefore
      ...(delaySeconds > 0 ? { notBefore } : {}),
      retries: 2,
      deduplicationId: `dispatch-${safeTag}-${minuteBucket}`,
    });

    return res.messageId;
  } catch (err) {
    console.error("Failed to schedule QStash dispatch:", err);
    return null;
  }
};
