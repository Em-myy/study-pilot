import { timingSafeEqual } from "node:crypto";
import { connection, NextResponse } from "next/server";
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

  const dispatchSummary = await dispatchDueNotifications();

  let receiptResult = { checked: 0, pruned: 0 };
  try {
    receiptResult = await checkPendingExpoReceipts();
  } catch (err) {
    console.error("Expo receipt check failed:", err);
  }

  return NextResponse.json({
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
