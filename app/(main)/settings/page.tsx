import SettingsForm from "@/components/settings/settings-form";
import { getAppSettings } from "@/lib/settings";
import { connection } from "next/server";
import { Suspense } from "react";

const SettingsContent = async () => {
  await connection();
  const settings = await getAppSettings();
  return <SettingsForm initial={settings} />;
};

const SettingsPage = () => {
  return (
    <Suspense
      fallback={
        <div className="h-64 max-w-2xl animate-pulse rounded-xl bg-muted" />
      }
    >
      <SettingsContent />
    </Suspense>
  );
};

export default SettingsPage;
