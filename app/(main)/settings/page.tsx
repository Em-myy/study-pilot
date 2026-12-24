import PushNotificationsCard from "@/components/settings/push-notifications-card";
import SettingsForm from "@/components/settings/settings-form";
import { getAppSettings } from "@/lib/queries/settings";
import { connection } from "next/server";
import { Suspense } from "react";

const SettingsContent = async () => {
  await connection();
  const initialSettings = await getAppSettings();
  return (
    <div className="space-y-6">
      <SettingsForm initialSettings={initialSettings} />
      <PushNotificationsCard />
    </div>
  );
};

const SettingsPage = () => {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <div className="h-8 w-36 animate-pulse rounded bg-muted" />
          <div className="h-40 animate-pulse rounded-xl bg-muted" />
          <div className="h-64 animate-pulse rounded-xl bg-muted" />
        </div>
      }
    >
      <SettingsContent />
    </Suspense>
  );
};

export default SettingsPage;
