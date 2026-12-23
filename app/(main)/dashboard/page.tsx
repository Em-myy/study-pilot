import { Suspense } from "react";
import { connection } from "next/server";
import { getDashboardData } from "@/lib/queries/dashboard";
import DashboardClient from "@/components/dashboard/dashboard-client";

async function DashboardContent() {
  await connection();
  const initialData = await getDashboardData();
  return <DashboardClient initialData={initialData} />;
}

const DashboardPage = () => {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <div className="h-8 w-44 animate-pulse rounded bg-muted" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="h-28 animate-pulse rounded-xl bg-muted" />
            <div className="h-28 animate-pulse rounded-xl bg-muted" />
            <div className="h-28 animate-pulse rounded-xl bg-muted" />
            <div className="h-28 animate-pulse rounded-xl bg-muted" />
          </div>
          <div className="grid gap-6 lg:grid-cols-5">
            <div className="h-72 animate-pulse rounded-xl bg-muted lg:col-span-3" />
            <div className="h-72 animate-pulse rounded-xl bg-muted lg:col-span-2" />
          </div>
        </div>
      }
    >
      <DashboardContent />
    </Suspense>
  );
};

export default DashboardPage;
