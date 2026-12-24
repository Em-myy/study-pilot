import { NextResponse } from "next/server";
import { db } from "@/db";
import { breakRescheduleSchema, zodErrorMessage } from "@/lib/validators";
import { computeBreakReschedule } from "@/lib/queries/breaks";

export const POST = async (req: Request) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = breakRescheduleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: zodErrorMessage(parsed.error) },
      { status: 400 },
    );
  }

  const result = await computeBreakReschedule(db, {
    planDate: parsed.data.planDate,
    startTime: parsed.data.startTime,
    endTime: parsed.data.endTime,
    reason: parsed.data.reason ?? null,
    breakRequestId: parsed.data.breakRequestId ?? null,
  });

  if ("error" in result) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }

  return NextResponse.json({ preview: result.preview });
};
