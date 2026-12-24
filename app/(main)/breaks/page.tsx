import { Suspense } from "react";
import { connection } from "next/server";
import { getAppSettings } from "@/lib/queries/settings";
import { getTodayInTimeZone } from "@/lib/timezone";
import BreaksClient from "@/components/breaks/breaks-client";
import { getBreaksPageData } from "@/lib/queries/breaks";

interface BreaksPageProps {
  searchParams: Promise<{ date?: string }>;
}

const BreaksContent = async ({ searchParams }: BreaksPageProps) => {
  await connection();
  const params = await searchParams;
  const settings = await getAppSettings();
  const selectedDate =
    params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date)
      ? params.date
      : getTodayInTimeZone(settings.timezone);

  const initialData = await getBreaksPageData(selectedDate);
  return <BreaksClient initialData={initialData} />;
};

const BreaksPage = ({ searchParams }: BreaksPageProps) => {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <div className="h-8 w-52 animate-pulse rounded bg-muted" />
          <div className="h-52 animate-pulse rounded-xl bg-muted" />
        </div>
      }
    >
      <BreaksContent searchParams={searchParams} />
    </Suspense>
  );
};

export default BreaksPage;
