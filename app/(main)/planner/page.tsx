import PlannerClient from "@/components/planner/planner-client";
import { getPlannerData } from "@/lib/queries/planner";
import { getAppSettings } from "@/lib/queries/settings";
import { getTodayInTimeZone, getWeekDates } from "@/lib/timezone";
import { connection } from "next/server";
import { Suspense } from "react";

interface PlannerPageProps {
  searchParams: Promise<{ date?: string; view?: string }>;
}

const PlannerContent = async ({ searchParams }: PlannerPageProps) => {
  await connection();
  const params = await searchParams;
  const settings = await getAppSettings();

  const initialDate =
    params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date)
      ? params.date
      : getTodayInTimeZone(settings.timezone);
  const initialView: "day" | "week" = params.view === "week" ? "week" : "day";

  const weekDates = getWeekDates(initialDate);
  const initialData = await getPlannerData(weekDates[0], weekDates[6]);

  return (
    <PlannerClient
      initialData={initialData}
      initialDate={initialDate}
      initialView={initialView}
    />
  );
};

const PlannerPage = ({ searchParams }: PlannerPageProps) => {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <div className="h-9 w-56 animate-pulse rounded bg-muted" />
          <div className="h-14 animate-pulse rounded-lg bg-muted" />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-24 animate-pulse rounded-xl bg-muted" />
            ))}
          </div>
        </div>
      }
    >
      <PlannerContent searchParams={searchParams} />
    </Suspense>
  );
};

export default PlannerPage;
