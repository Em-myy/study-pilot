"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Coffee,
  Flame,
  PauseCircle,
  Play,
  RefreshCw,
  Settings,
  Target,
  Timer,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, getApiErrorMessage } from "@/lib/api";
import type { DashboardData } from "@/lib/queries/dashboard";
import {
  ACTIVITY_STATUS_STYLES,
  ACTIVITY_TYPE_LABELS,
  formatClockSeconds,
  formatMinutes,
  GOAL_TYPE_LABELS,
  PRIORITY_STYLES,
} from "@/lib/format";
import { formatDisplayDate, formatTimeInZone } from "@/lib/timezone";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "cn";
import { AlertModal } from "../layout/confirm-dialog";

const DashboardClient = ({ initialData }: { initialData: DashboardData }) => {
  const [data, setData] = useState<DashboardData>(initialData);
  const [fetchedAtMs, setFetchedAtMs] = useState<number>(() => Date.now());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [refreshing, setRefreshing] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (data.activeSession?.status !== "running") return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [data.activeSession?.status, data.activeSession?.id]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await api.get<DashboardData>("/dashboard");
      const stamp = Date.now();
      setData(res.data);
      setFetchedAtMs(stamp);
      setNowMs(stamp);
    } catch (err) {
      setErrorMessage(
        getApiErrorMessage(err, "Could not refresh dashboard data."),
      );
    } finally {
      setRefreshing(false);
    }
  };

  const { todaySummary, activeSession } = data;
  const targetProgressPercent =
    todaySummary.dailyTargetMinutes > 0
      ? Math.min(
          100,
          Math.round(
            (todaySummary.actualMinutes / todaySummary.dailyTargetMinutes) *
              100,
          ),
        )
      : 0;

  const liveElapsedSeconds = activeSession
    ? activeSession.status === "running"
      ? activeSession.elapsedSeconds +
        Math.max(0, Math.floor((nowMs - fetchedAtMs) / 1000))
      : activeSession.elapsedSeconds
    : 0;

  return (
    <div className="space-y-6">
      {/* Header & Quick Actions */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
          <p className="text-sm text-muted-foreground">
            {formatDisplayDate(data.todayDate, {
              weekday: "long",
              month: "long",
              day: "numeric",
              year: "numeric",
            })}{" "}
            · {data.timezone}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={handleRefresh}
          >
            <RefreshCw
              className={`mr-1.5 h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
            />
            Refresh
          </Button>

          <Link
            href="/breaks"
            className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
          >
            <Coffee className="mr-1.5 h-4 w-4" />
            Request Break
            {todaySummary.pendingBreaksCount > 0 && (
              <Badge variant="secondary" className="ml-1.5">
                {todaySummary.pendingBreaksCount}
              </Badge>
            )}
          </Link>

          <Link
            href="/planner"
            className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
          >
            <CalendarClock className="mr-1.5 h-4 w-4" />
            Planner
          </Link>

          <Link href="/tracker" className={cn(buttonVariants({ size: "sm" }))}>
            <Play className="mr-1.5 h-4 w-4" />
            {activeSession ? "Open Timer" : "Start Session"}
          </Link>
        </div>
      </div>

      {/* Live Active Session Banner */}
      {activeSession && (
        <Card className="border-primary/40 bg-primary/5">
          <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              {activeSession.status === "running" ? (
                <Timer className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              ) : (
                <PauseCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              )}
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold">{activeSession.title}</p>
                  <Badge
                    variant={
                      activeSession.status === "running"
                        ? "default"
                        : "secondary"
                    }
                  >
                    {activeSession.status === "running" ? "Running" : "Paused"}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {activeSession.courseName ?? "General"} ·{" "}
                  {ACTIVITY_TYPE_LABELS[activeSession.activityType]} · Started{" "}
                  {formatTimeInZone(activeSession.startedAt, data.timezone)}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="font-mono text-2xl font-bold tabular-nums">
                {mounted
                  ? formatClockSeconds(liveElapsedSeconds)
                  : formatClockSeconds(activeSession.elapsedSeconds)}
              </span>

              <Link
                href="/tracker"
                className={cn(buttonVariants({ size: "sm" }))}
              >
                Resume View
                <ArrowRight className="ml-1.5 h-4 w-4" />
              </Link>
            </div>
          </CardContent>
        </Card>
      )}

      {/* KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">
              Today&apos;s Study
            </CardTitle>
            <Timer className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-2xl font-bold tabular-nums">
                {formatMinutes(todaySummary.actualMinutes)}
              </p>
              <span className="text-xs text-muted-foreground tabular-nums">
                / {formatMinutes(todaySummary.dailyTargetMinutes)}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${targetProgressPercent}%` }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {targetProgressPercent}% of daily target
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">
              Today&apos;s Blocks
            </CardTitle>
            <CheckCircle2 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tabular-nums">
              {todaySummary.completedBlocks} / {todaySummary.plannedBlocks}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {todaySummary.hasPlan
                ? `${formatMinutes(todaySummary.plannedMinutes)} scheduled`
                : "No daily plan generated yet"}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Study Streak</CardTitle>
            <Flame className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tabular-nums">
              {data.currentStreak} day{data.currentStreak === 1 ? "" : "s"}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Longest: {data.longestStreak} day
              {data.longestStreak === 1 ? "" : "s"}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">
              Active Courses
            </CardTitle>
            <BookOpen className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tabular-nums">
              {data.activeCourses.length}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {todaySummary.pendingBreaksCount > 0
                ? `${todaySummary.pendingBreaksCount} pending break request(s)`
                : "No pending break requests"}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Today's Schedule + Weekly Mini Chart */}
      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle>Today&apos;s Schedule</CardTitle>
              <CardDescription>
                Window: {data.settings.preferredStartTime.slice(0, 5)} –{" "}
                {data.settings.preferredEndTime.slice(0, 5)} ({data.timezone})
              </CardDescription>
            </div>

            <Link
              href="/planner"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              Manage
              <ArrowRight className="ml-1.5 h-4 w-4" />
            </Link>
          </CardHeader>
          <CardContent>
            {data.todaySchedule.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-lg border border-dashed py-10 text-center">
                <CalendarClock className="mb-2 h-7 w-7 text-muted-foreground" />
                <p className="text-sm font-medium">No blocks scheduled today</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Generate your daily plan to pack priority courses into your
                  available hours.
                </p>

                <Link
                  href="/planner"
                  className={`${cn(buttonVariants({ size: "sm" }))} mt-4`}
                >
                  Generate Today&apos;s Plan
                </Link>
              </div>
            ) : (
              <div className="space-y-2.5">
                {data.todaySchedule.slice(0, 8).map((item) => {
                  const statusStyle = ACTIVITY_STATUS_STYLES[item.status];
                  const durationMins = Math.max(
                    1,
                    Math.round(
                      (new Date(item.scheduledEnd).getTime() -
                        new Date(item.scheduledStart).getTime()) /
                        60_000,
                    ),
                  );
                  return (
                    <div
                      key={item.id}
                      className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="truncate text-sm font-medium">
                          {item.title}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {formatTimeInZone(item.scheduledStart, data.timezone)}{" "}
                          – {formatTimeInZone(item.scheduledEnd, data.timezone)}{" "}
                          · {formatMinutes(durationMins)}
                          {item.courseName ? ` · ${item.courseName}` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        <Badge variant="outline">
                          {ACTIVITY_TYPE_LABELS[item.activityType]}
                        </Badge>
                        <Badge className={statusStyle.className}>
                          {statusStyle.label}
                        </Badge>
                      </div>
                    </div>
                  );
                })}
                {data.todaySchedule.length > 8 && (
                  <p className="pt-1 text-center text-xs text-muted-foreground">
                    Showing 8 of {data.todaySchedule.length} blocks.{" "}
                    <Link
                      href="/planner"
                      className="font-medium text-primary underline"
                    >
                      View full plan
                    </Link>
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle>This Week</CardTitle>
              <CardDescription>
                {formatMinutes(data.weeklyActualMinutes)} logged so far
              </CardDescription>
            </div>

            <Link
              href="/analytics"
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
            >
              Analytics
              <ArrowRight className="ml-1 h-4 w-4" />
            </Link>
          </CardHeader>
          <CardContent>
            {!mounted ? (
              <div className="h-56 rounded-lg bg-muted/30" />
            ) : data.weeklyBuckets.every(
                (b) => b.plannedMinutes === 0 && b.actualMinutes === 0,
              ) ? (
              <p className="flex h-56 items-center justify-center rounded-lg border border-dashed text-center text-sm text-muted-foreground">
                No study activity logged this week yet.
              </p>
            ) : (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.weeklyBuckets}
                    margin={{ top: 8, right: 6, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 12 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v) => `${v}m`}
                    />
                    <Tooltip
                      formatter={(value, name) => [
                        formatMinutes(Number(value ?? 0)),
                        name === "plannedMinutes" ? "Planned" : "Actual",
                      ]}
                      labelFormatter={(label, payload) => {
                        const first = payload?.[0]?.payload as
                          | { sublabel?: string }
                          | undefined;
                        return first?.sublabel
                          ? `${String(label ?? "")} (${first.sublabel})`
                          : String(label ?? "");
                      }}
                    />
                    <Bar
                      dataKey="plannedMinutes"
                      fill="#94a3b8"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={24}
                    />
                    <Bar
                      dataKey="actualMinutes"
                      fill="#2563eb"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={24}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Active Courses & Learning Goals */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle>Active Courses</CardTitle>
              <CardDescription>
                Module progress and upcoming deadlines.
              </CardDescription>
            </div>

            <Link
              href="/learning"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              Manage
              <ArrowRight className="ml-1.5 h-4 w-4" />
            </Link>
          </CardHeader>
          <CardContent>
            {data.activeCourses.length === 0 ? (
              <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
                No active courses yet.{" "}
                <Link
                  href="/learning"
                  className="font-medium text-primary underline"
                >
                  Add a course
                </Link>{" "}
                to start generating schedules.
              </p>
            ) : (
              <div className="space-y-3">
                {data.activeCourses.slice(0, 5).map((course) => {
                  const priorityStyle = PRIORITY_STYLES[course.priority];
                  return (
                    <div
                      key={course.id}
                      className="space-y-2 rounded-lg border p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">
                            {course.name}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {course.platform || "Self-paced"}
                            {course.deadline
                              ? ` · Due ${formatDisplayDate(course.deadline)}`
                              : ""}
                          </p>
                        </div>
                        <Badge className={priorityStyle.className}>
                          {priorityStyle.label}
                        </Badge>
                      </div>
                      <div className="space-y-1">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-emerald-600 transition-all"
                            style={{ width: `${course.progressPercent}%` }}
                          />
                        </div>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {course.completedModules} / {course.totalModules}{" "}
                          modules completed ({course.progressPercent}%)
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Target className="h-4 w-4 text-primary" />
                Active Learning Goals
              </CardTitle>
              <CardDescription>
                Live progress synced with completed study sessions.
              </CardDescription>
            </div>

            <Link
              href="/goals"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              Manage
              <ArrowRight className="ml-1.5 h-4 w-4" />
            </Link>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.activeGoals.length === 0 ? (
              <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
                No active goals yet.{" "}
                <Link
                  href="/goals"
                  className="font-medium text-primary underline"
                >
                  Create one
                </Link>{" "}
                to track daily, weekly, or milestone targets.
              </p>
            ) : (
              data.activeGoals.map((goal) => (
                <div
                  key={goal.id}
                  className="space-y-1.5 rounded-lg border p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-medium">
                        {goal.displayName}
                      </span>
                      <Badge variant="outline">
                        {GOAL_TYPE_LABELS[goal.goalType]}
                      </Badge>
                    </div>
                    <span className="text-xs font-semibold tabular-nums">
                      {goal.progress.progressPercent}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={
                        goal.progress.isMet
                          ? "h-full rounded-full bg-emerald-600 transition-all"
                          : "h-full rounded-full bg-primary transition-all"
                      }
                      style={{ width: `${goal.progress.progressPercent}%` }}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {formatMinutes(goal.progress.actualMinutes)} /{" "}
                    {formatMinutes(goal.targetDuration)}
                  </p>
                </div>
              ))
            )}

            <div className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <span>
                Focus: {data.settings.focusBlockDuration}m · Break:{" "}
                {data.settings.defaultBreakDuration}m
              </span>
              <Link
                href="/settings"
                className="inline-flex items-center gap-1 font-medium text-foreground hover:underline"
              >
                <Settings className="h-3.5 w-3.5" />
                Edit preferences
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>

      <AlertModal
        open={errorMessage !== null}
        onOpenChange={(open) => {
          if (!open) setErrorMessage(null);
        }}
        title="Dashboard Error"
        description={errorMessage ?? ""}
        tone="error"
      />
    </div>
  );
};

export default DashboardClient;
