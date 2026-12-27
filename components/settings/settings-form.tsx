"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Clock, Globe, RotateCcw, Save } from "lucide-react";
import { api, getApiErrorMessage } from "@/lib/api";
import { formatMinutes } from "@/lib/format";
import type { AppSettingsData } from "@/lib/queries/settings";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlertModal, ConfirmDialog } from "../layout/confirm-dialog";

const DEFAULT_SETTINGS = {
  timezone: "Africa/Lagos",
  preferredStartTime: "09:00",
  preferredEndTime: "18:00",
  dailyTargetDuration: 240,
  focusBlockDuration: 50,
  defaultBreakDuration: 15,
};

const isValidTimeZone = (tz: string): boolean => {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const toInputTime = (timeStr: string): string => {
  return timeStr.slice(0, 5);
};

const timeToMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

const SettingsForm = ({
  initialSettings,
}: {
  initialSettings: AppSettingsData;
}) => {
  const router = useRouter();

  const [savedSnapshot, setSavedSnapshot] = useState({
    timezone: initialSettings.timezone,
    preferredStartTime: toInputTime(initialSettings.preferredStartTime),
    preferredEndTime: toInputTime(initialSettings.preferredEndTime),
    dailyTargetDuration: initialSettings.dailyTargetDuration,
    focusBlockDuration: initialSettings.focusBlockDuration,
    defaultBreakDuration: initialSettings.defaultBreakDuration,
  });

  const [timezone, setTimezone] = useState(savedSnapshot.timezone);
  const [preferredStartTime, setPreferredStartTime] = useState(
    savedSnapshot.preferredStartTime,
  );
  const [preferredEndTime, setPreferredEndTime] = useState(
    savedSnapshot.preferredEndTime,
  );
  const [dailyTargetDuration, setDailyTargetDuration] = useState(
    String(savedSnapshot.dailyTargetDuration),
  );
  const [focusBlockDuration, setFocusBlockDuration] = useState(
    String(savedSnapshot.focusBlockDuration),
  );
  const [defaultBreakDuration, setDefaultBreakDuration] = useState(
    String(savedSnapshot.defaultBreakDuration),
  );

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [alertState, setAlertState] = useState<{
    title: string;
    description: string;
    tone: "info" | "error";
  } | null>(null);

  const effectiveTimezone = timezone.trim();

  const windowMinutes = useMemo(() => {
    if (!preferredStartTime || !preferredEndTime) return 0;
    return Math.max(
      0,
      timeToMinutes(preferredEndTime) - timeToMinutes(preferredStartTime),
    );
  }, [preferredStartTime, preferredEndTime]);

  const parsedTarget = Number(dailyTargetDuration || "0");
  const parsedFocus = Number(focusBlockDuration || "0");
  const parsedBreak = Number(defaultBreakDuration || "0");

  const isDirty =
    effectiveTimezone !== savedSnapshot.timezone ||
    preferredStartTime !== savedSnapshot.preferredStartTime ||
    preferredEndTime !== savedSnapshot.preferredEndTime ||
    parsedTarget !== savedSnapshot.dailyTargetDuration ||
    parsedFocus !== savedSnapshot.focusBlockDuration ||
    parsedBreak !== savedSnapshot.defaultBreakDuration;

  const estimatedBlocks =
    parsedTarget > 0 && parsedFocus > 0
      ? Math.ceil(parsedTarget / parsedFocus)
      : 0;

  const handleUseBrowserTimezone = () => {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!detected) return;
    setTimezone(detected);
    setFormError(null);
  };

  const applyResetToDefaults = () => {
    setTimezone(DEFAULT_SETTINGS.timezone);
    setPreferredStartTime(DEFAULT_SETTINGS.preferredStartTime);
    setPreferredEndTime(DEFAULT_SETTINGS.preferredEndTime);
    setDailyTargetDuration(String(DEFAULT_SETTINGS.dailyTargetDuration));
    setFocusBlockDuration(String(DEFAULT_SETTINGS.focusBlockDuration));
    setDefaultBreakDuration(String(DEFAULT_SETTINGS.defaultBreakDuration));
    setResetConfirmOpen(false);
    setFormError(null);
  };

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);

    if (!effectiveTimezone || !isValidTimeZone(effectiveTimezone)) {
      setFormError(
        "Enter a valid IANA timezone (e.g., Africa/Lagos or Europe/London).",
      );
      return;
    }

    if (
      !preferredStartTime ||
      !preferredEndTime ||
      timeToMinutes(preferredEndTime) <= timeToMinutes(preferredStartTime)
    ) {
      setFormError("Preferred end time must be after preferred start time.");
      return;
    }

    if (
      !Number.isInteger(parsedTarget) ||
      parsedTarget < 30 ||
      parsedTarget > 960
    ) {
      setFormError("Daily target must be between 30 and 960 minutes.");
      return;
    }

    if (
      !Number.isInteger(parsedFocus) ||
      parsedFocus < 15 ||
      parsedFocus > 180
    ) {
      setFormError("Focus block length must be between 15 and 180 minutes.");
      return;
    }

    if (!Number.isInteger(parsedBreak) || parsedBreak < 0 || parsedBreak > 60) {
      setFormError("Default break length must be between 0 and 60 minutes.");
      return;
    }

    setSaving(true);
    const payload = {
      timezone: effectiveTimezone,
      preferredStartTime,
      preferredEndTime,
      dailyTargetDuration: parsedTarget,
      focusBlockDuration: parsedFocus,
      defaultBreakDuration: parsedBreak,
    };

    try {
      const res = await api.patch<{ settings: AppSettingsData }>(
        "/settings",
        payload,
      );
      const updated = res.data.settings;
      const nextSnapshot = {
        timezone: updated.timezone,
        preferredStartTime: toInputTime(updated.preferredStartTime),
        preferredEndTime: toInputTime(updated.preferredEndTime),
        dailyTargetDuration: updated.dailyTargetDuration,
        focusBlockDuration: updated.focusBlockDuration,
        defaultBreakDuration: updated.defaultBreakDuration,
      };
      setSavedSnapshot(nextSnapshot);
      setTimezone(updated.timezone);
      setAlertState({
        title: "Settings Saved",
        description:
          "Your timezone and study preferences are updated. Future plans and analytics will use these defaults.",
        tone: "info",
      });
      router.refresh();
    } catch (err) {
      setFormError(getApiErrorMessage(err, "Could not save settings."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
          <p className="text-sm text-muted-foreground">
            Configure your timezone, preferred study window, and scheduler
            pacing.
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={saving}
          onClick={() => setResetConfirmOpen(true)}
        >
          <RotateCcw className="mr-1.5 h-4 w-4" />
          Load Defaults
        </Button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {formError && (
          <p className="rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {formError}
          </p>
        )}

        {/* Timezone Card */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Globe className="h-4 w-4 text-primary" />
              Timezone
            </CardTitle>
            <CardDescription>
              Used for daily plan dates, streak boundaries, and schedule display
              times.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="timezone">IANA Timezone</Label>
                <Input
                  id="timezone"
                  placeholder="e.g., Africa/Lagos"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                />
              </div>

              <Button
                type="button"
                variant="outline"
                onClick={handleUseBrowserTimezone}
              >
                Use Browser Zone
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Enter any standard IANA identifier (for example{" "}
              <code className="rounded bg-muted px-1 py-0.5">Africa/Lagos</code>
              ,{" "}
              <code className="rounded bg-muted px-1 py-0.5">
                Europe/London
              </code>
              , or <code className="rounded bg-muted px-1 py-0.5">UTC</code>).
            </p>
          </CardContent>
        </Card>

        {/* Study Window & Pacing Card */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Clock className="h-4 w-4 text-primary" />
              Study Hours &amp; Pacing
            </CardTitle>
            <CardDescription>
              Controls how scheduled blocks and break recalculations pack into
              your day.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="start-time">Preferred Start Time</Label>
                <Input
                  id="start-time"
                  type="time"
                  value={preferredStartTime}
                  onChange={(e) => setPreferredStartTime(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="end-time">Preferred End Time</Label>
                <Input
                  id="end-time"
                  type="time"
                  value={preferredEndTime}
                  onChange={(e) => setPreferredEndTime(e.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="daily-target">Daily Target (minutes)</Label>
                <Input
                  id="daily-target"
                  type="number"
                  min={30}
                  max={960}
                  step={5}
                  value={dailyTargetDuration}
                  onChange={(e) => setDailyTargetDuration(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  {parsedTarget > 0 ? formatMinutes(parsedTarget) : "—"} per day
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="focus-block">Focus Block (minutes)</Label>
                <Input
                  id="focus-block"
                  type="number"
                  min={15}
                  max={180}
                  step={5}
                  value={focusBlockDuration}
                  onChange={(e) => setFocusBlockDuration(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Max block slice before break
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="default-break">Short Break (minutes)</Label>
                <Input
                  id="default-break"
                  type="number"
                  min={0}
                  max={60}
                  step={5}
                  value={defaultBreakDuration}
                  onChange={(e) => setDefaultBreakDuration(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Auto-inserted between blocks
                </p>
              </div>
            </div>

            <div className="rounded-lg border bg-muted/40 px-4 py-3 text-sm">
              <p className="font-medium">Daily Pacing Preview</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {windowMinutes > 0
                  ? `${formatMinutes(windowMinutes)} available window (${preferredStartTime}–${preferredEndTime}) · ~${estimatedBlocks} focus block${estimatedBlocks === 1 ? "" : "s"} of ${parsedFocus || 0}m with ${parsedBreak || 0}m breaks.`
                  : "Pick an end time after your start time to preview your daily window."}
              </p>
            </div>
          </CardContent>
        </Card>

        <div className="flex items-center justify-end gap-3">
          {isDirty && (
            <span className="text-xs text-amber-600">Unsaved changes</span>
          )}
          <Button type="submit" disabled={saving || !isDirty}>
            <Save className="mr-1.5 h-4 w-4" />
            {saving ? "Saving..." : "Save Preferences"}
          </Button>
        </div>
      </form>

      <ConfirmDialog
        open={resetConfirmOpen}
        onOpenChange={setResetConfirmOpen}
        title="Load Recommended Defaults?"
        description="This fills the form with Africa/Lagos, 09:00–18:00 study hours, 240m daily target, 50m focus blocks, and 15m breaks. Nothing is persisted until you click Save Preferences."
        confirmLabel="Load Defaults"
        onConfirm={applyResetToDefaults}
      />

      <AlertModal
        open={alertState !== null}
        onOpenChange={(open) => {
          if (!open) setAlertState(null);
        }}
        title={alertState?.title ?? "Notice"}
        description={alertState?.description ?? ""}
        tone={alertState?.tone ?? "info"}
      />
    </div>
  );
};

export default SettingsForm;
