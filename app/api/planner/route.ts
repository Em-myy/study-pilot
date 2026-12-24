import { connection, NextResponse } from "next/server";
import { getAppSettings } from "@/lib/queries/settings";
import { getTodayInTimeZone } from "@/lib/timezone";
import { plannerQueryDateSchema } from "@/lib/validators";
import { getPlannerData } from "@/lib/queries/planner";

const daysBetween = (start: string, end: string): number => {
  const s = new Date(`${start}T12:00:00Z`).getTime();
  const e = new Date(`${end}T12:00:00Z`).getTime();
  return Math.round((e - s) / 86_400_000);
};

export const GET = async (req: Request) => {
  await connection();
  const { searchParams } = new URL(req.url);
  const dateParam = searchParams.get("date");
  const startParam = searchParams.get("start");
  const endParam = searchParams.get("end");

  if (startParam || endParam) {
    if (!startParam || !endParam) {
      return NextResponse.json(
        { error: "Provide both start and end dates (YYYY-MM-DD)." },
        { status: 400 },
      );
    }
    const validStart = plannerQueryDateSchema.safeParse(startParam);
    const validEnd = plannerQueryDateSchema.safeParse(endParam);
    if (!validStart.success || !validEnd.success) {
      return NextResponse.json(
        { error: "Invalid date format. Use YYYY-MM-DD." },
        { status: 400 },
      );
    }
    const span = daysBetween(validStart.data, validEnd.data);
    if (span < 0 || span > 31) {
      return NextResponse.json(
        { error: "Date range must be between 1 and 32 days." },
        { status: 400 },
      );
    }
    const data = await getPlannerData(validStart.data, validEnd.data);
    return NextResponse.json(data);
  }

  let targetDate = dateParam;
  if (targetDate) {
    const parsed = plannerQueryDateSchema.safeParse(targetDate);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid date format. Use YYYY-MM-DD." },
        { status: 400 },
      );
    }
    targetDate = parsed.data;
  } else {
    const settings = await getAppSettings();
    targetDate = getTodayInTimeZone(settings.timezone);
  }

  const data = await getPlannerData(targetDate, targetDate);
  return NextResponse.json(data);
};
