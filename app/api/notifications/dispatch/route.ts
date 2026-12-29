import { timingSafeEqual } from "node:crypto";
import { connection, NextResponse } from "next/server";
import { reconcileBreakStatuses } from "@/lib/queries/breaks";
import {
  checkPendingExpoReceipts,
  dispatchDueNotifications,
} from "@/lib/queries/notifications";

const isAuthorized = (req: Request): boolean => {
  const secret = process.env.CRON_SECRET;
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
  try {
    receiptResult = await checkPendingExpoReceipts();
  } catch (err) {
    console.error("Expo receipt check failed:", err);
  }

  return NextResponse.json({
    reconciledBreaks,
    ...dispatchSummary,
    receiptsChecked: receiptResult.checked,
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
