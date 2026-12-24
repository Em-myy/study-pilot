import { Suspense } from "react";
import { connection } from "next/server";
import StudyTrackerClient from "@/components/tracker/study-tracker-client";
import { getTrackerInitialData } from "@/lib/queries/sessions";

interface TrackerPageProps {
  searchParams: Promise<{ activityId?: string }>;
}

const TrackerContent = async ({ searchParams }: TrackerPageProps) => {
  await connection();
  const params = await searchParams;
  const initialData = await getTrackerInitialData();

  return (
    <StudyTrackerClient
      initialData={initialData}
      preselectedActivityId={params.activityId ?? null}
    />
  );
};

const TrackerPage = ({ searchParams }: TrackerPageProps) => {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <div className="h-8 w-44 animate-pulse rounded bg-muted" />
          <div className="h-72 animate-pulse rounded-xl bg-muted" />
        </div>
      }
    >
      <TrackerContent searchParams={searchParams} />
    </Suspense>
  );
};

export default TrackerPage;
