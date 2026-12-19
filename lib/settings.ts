import { eq } from "drizzle-orm";
import { db } from "@/db";
import { appSettings } from "@/db/schema";

export interface AppSettingsData {
  id: number;
  timezone: string;
  preferredStartTime: string;
  preferredEndTime: string;
  dailyTargetDuration: number;
  defaultBreakDuration: number;
  focusBlockDuration: number;
}

export const DEFAULT_APP_SETTINGS: AppSettingsData = {
  id: 1,
  timezone: "Africa/Lagos",
  preferredStartTime: "09:00:00",
  preferredEndTime: "18:00:00",
  dailyTargetDuration: 240,
  defaultBreakDuration: 15,
  focusBlockDuration: 50,
};

export const getAppSettings = async (): Promise<AppSettingsData> => {
  const [row] = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);

  if (!row) return DEFAULT_APP_SETTINGS;

  return {
    id: row.id,
    timezone: row.timezone,
    preferredStartTime: row.preferredStartTime,
    preferredEndTime: row.preferredEndTime,
    dailyTargetDuration: row.dailyTargetDuration,
    defaultBreakDuration: row.defaultBreakDuration,
    focusBlockDuration: row.focusBlockDuration,
  };
};
