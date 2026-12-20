"use client";

import { api, getApiErrorMessage } from "@/lib/api";
import { formatMinutes, formatTimeShort } from "@/lib/format";
import { AppSettingsData } from "@/lib/settings";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../ui/card";
import { Label } from "../ui/label";
import { Input } from "../ui/input";
import { Button } from "../ui/button";
import { Save } from "lucide-react";

const SettingsForm = ({ initial }: { initial: AppSettingsData }) => {
  const router = useRouter();
  const [timezone, setTimezone] = useState(initial.timezone);
  const [preferredStartTime, setPreferredStartTime] = useState(
    formatTimeShort(initial.preferredStartTime),
  );
  const [preferredEndTime, setPreferredEndTime] = useState(
    formatTimeShort(initial.preferredEndTime),
  );
  const [dailyTargetDuration, setDailyTargetDuration] = useState(
    String(initial.dailyTargetDuration),
  );
  const [focusBlockDuration, setFocusBlockDuration] = useState(
    String(initial.focusBlockDuration),
  );
  const [defaultBreakDuration, setDefaultBreakDuration] = useState(
    String(initial.defaultBreakDuration),
  );

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const handleSubmit = async (e: React.ChangeEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);

    try {
      await api.patch("/settings", {
        timezone,
        preferredStartTime,
        preferredEndTime,
        dailyTargetDuration: Number(dailyTargetDuration),
        focusBlockDuration: Number(focusBlockDuration),
        defaultBreakDuration: Number(defaultBreakDuration),
      });
      setFeedback({
        type: "success",
        text: "Settings saved to Neon PostgreSQL.",
      });
      router.refresh();
    } catch (err) {
      setFeedback({
        type: "error",
        text: getApiErrorMessage(err, "Failed to save settings."),
      });
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Defaults used by the scheduling engine and daily study plans.
        </p>
      </div>

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>Study Schedule Defaults</CardTitle>
          <CardDescription>
            Timezone defaults to Africa/Lagos so daily plans align with your
            local day.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {feedback && (
            <p
              className={
                feedback.type === "success"
                  ? "rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-700"
                  : "rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
              }
            >
              {feedback.text}
            </p>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="timezone">Timezone (IANA)</Label>
            <Input
              id="timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              placeholder="Africa/Lagos"
              required
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="start-time">Preferred Start Time</Label>
              <Input
                id="start-time"
                type="time"
                value={preferredStartTime}
                onChange={(e) => setPreferredStartTime(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="end-time">Preferred End Time</Label>
              <Input
                id="end-time"
                type="time"
                value={preferredEndTime}
                onChange={(e) => setPreferredEndTime(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="daily-target">Daily Target (min)</Label>
              <Input
                id="daily-target"
                type="number"
                min={15}
                max={960}
                value={dailyTargetDuration}
                onChange={(e) => setDailyTargetDuration(e.target.value)}
                required
              />
              <p className="text-xs text-muted-foreground">
                {formatMinutes(Number(dailyTargetDuration) || 0)}
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="focus-block">Focus Block (min)</Label>
              <Input
                id="focus-block"
                type="number"
                min={15}
                max={180}
                value={focusBlockDuration}
                onChange={(e) => setFocusBlockDuration(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="break-duration">Default Break (min)</Label>
              <Input
                id="break-duration"
                type="number"
                min={0}
                max={120}
                value={defaultBreakDuration}
                onChange={(e) => setDefaultBreakDuration(e.target.value)}
                required
              />
            </div>
          </div>

          <Button type="submit" disabled={saving}>
            <Save className="mr-2 h-4 w-4" />
            {saving ? "Saving..." : "Save Settings"}
          </Button>
        </CardContent>
      </Card>
    </form>
  );
};

export default SettingsForm;
