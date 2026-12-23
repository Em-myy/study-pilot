import { connection, NextResponse } from "next/server";
import { getAnalyticsData } from "@/lib/queries/analytics";
import { analyticsRangeSchema, dateStringSchema } from "@/lib/validators";

export const GET = async (req: Request) => {
  await connection();
  const { searchParams } = new URL(req.url);

  const rangeParam = searchParams.get("range") ?? "weekly";
  const parsedRange = analyticsRangeSchema.safeParse(rangeParam);
  if (!parsedRange.success) {
    return NextResponse.json(
      { error: "Invalid range. Use daily, weekly, or monthly." },
      { status: 400 },
    );
  }

  const dateParam = searchParams.get("date");
  if (dateParam) {
    const parsedDate = dateStringSchema.safeParse(dateParam);
    if (!parsedDate.success) {
      return NextResponse.json(
        { error: "Invalid date format. Use YYYY-MM-DD." },
        { status: 400 },
      );
    }
  }

  const data = await getAnalyticsData({
    range: parsedRange.data,
    date: dateParam,
  });

  return NextResponse.json(data);
};
