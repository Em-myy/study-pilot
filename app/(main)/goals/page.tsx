import { Suspense } from "react";
import { connection } from "next/server";
import { getGoalsPageData } from "@/lib/queries/goals";
import GoalsClient from "@/components/goals/goals-client";

const GoalsContent = async () => {
  await connection();
  const initialData = await getGoalsPageData();
  return <GoalsClient initialData={initialData} />;
};

const GoalsPage = () => {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <div className="h-8 w-44 animate-pulse rounded bg-muted" />
          <div className="grid gap-4 md:grid-cols-2">
            <div className="h-44 animate-pulse rounded-xl bg-muted" />
            <div className="h-44 animate-pulse rounded-xl bg-muted" />
          </div>
        </div>
      }
    >
      <GoalsContent />
    </Suspense>
  );
};

export default GoalsPage;
