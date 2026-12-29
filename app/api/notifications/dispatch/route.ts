import { timingSafeEqual } from "node:crypto";
import { connection, NextResponse } from "next/server";
import { reconcileBreakStatuses } from "@/lib/queries/breaks";
import {
  checkPendingExpoReceipts,
  dispatchDueNotifications,
  enqueueUpcomingNotificationsForQStash,
} from "@/lib/queries/notifications";

const isAuthorized = (req: Request): boolean => {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;

  const authHeader = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const actualBuf = Buffer.from(authHeader);
  const expectedBuf = Buffer.from(expected);

  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }

  return timingSafeEqual(actualBuf, expectedBuf);
};

const shouldCheckReceipts = (req: Request): boolean => {
  // Vercel Cron automatically attaches x-vercel-cron-schedule
  if (req.headers.get("x-vercel-cron-schedule")) {
    return true;
  }
  const url = new URL(req.url);
  return url.searchParams.get("receipts") === "1";
};

const runDispatch = async (req: Request) => {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let reconciledBreaks = {
    startedBreaks: 0,
    completedBreaks: 0,
    startedActivities: 0,
    completedActivities: 0,
  };
  try {
    reconciledBreaks = await reconcileBreakStatuses();
  } catch (err) {
    console.error("Break reconciliation failed:", err);
  }

  const dispatchSummary = await dispatchDueNotifications();

  let receiptResult = { checked: 0, pruned: 0 };
  let lookaheadEnqueued = 0;
  if (shouldCheckReceipts(req)) {
    try {
      receiptResult = await checkPendingExpoReceipts();
    } catch (err) {
      console.error("Expo receipt check failed:", err);
    }
    try {
      lookaheadEnqueued = await enqueueUpcomingNotificationsForQStash();
    } catch (err) {
      console.error("QStash lookahead enqueue failed:", err);
    }
  }

  return NextResponse.json({
    reconciledBreaks,
    ...dispatchSummary,
    receiptsChecked: receiptResult.checked,
    lookaheadEnqueued,
    prunedSubscriptions:
      dispatchSummary.prunedSubscriptions + receiptResult.pruned,
  });
};

export const GET = async (req: Request) => {
  await connection();
  return runDispatch(req);
};

export const POST = async (req: Request) => {
  return runDispatch(req);
};
