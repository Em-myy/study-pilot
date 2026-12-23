import { Suspense } from "react";
import { connection } from "next/server";
import { getAnalyticsData } from "@/lib/queries/analytics";
import { analyticsRangeSchema } from "@/lib/validators";
import AnalyticsClient from "@/components/analytics/analytics-client";

interface AnalyticsPageProps {
  searchParams: Promise<{ range?: string; date?: string }>;
}

const AnalyticsContent = async ({ searchParams }: AnalyticsPageProps) => {
  await connection();
  const params = await searchParams;
  const parsedRange = analyticsRangeSchema.safeParse(params.range ?? "weekly");
  const range = parsedRange.success ? parsedRange.data : "weekly";

  const initialData = await getAnalyticsData({
    range,
    date: params.date ?? null,
  });

  return <AnalyticsClient initialData={initialData} />;
};

const AnalyticsPage = ({ searchParams }: AnalyticsPageProps) => {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <div className="h-8 w-52 animate-pulse rounded bg-muted" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="h-24 animate-pulse rounded-xl bg-muted" />
            <div className="h-24 animate-pulse rounded-xl bg-muted" />
            <div className="h-24 animate-pulse rounded-xl bg-muted" />
            <div className="h-24 animate-pulse rounded-xl bg-muted" />
          </div>
          <div className="h-80 animate-pulse rounded-xl bg-muted" />
        </div>
      }
    >
      <AnalyticsContent searchParams={searchParams} />
    </Suspense>
  );
};

export default AnalyticsPage;
