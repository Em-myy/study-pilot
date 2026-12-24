"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Flame,
  Target,
  Timer,
  TrendingUp,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { AnalyticsPageData } from "@/lib/queries/analytics";
import { api, getApiErrorMessage } from "@/lib/api";
import {
  ACTIVITY_TYPE_LABELS,
  CHART_COLORS,
  formatMinutes,
  GOAL_TYPE_LABELS,
} from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn } from "cn";
import { AlertModal } from "../layout/confirm-dialog";
import { AnalyticsRange, shiftAnchorDate } from "@/lib/domain/analytics-math";

const RANGE_OPTIONS: Array<{ value: AnalyticsRange; label: string }> = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
];

const AnalyticsClient = ({
  initialData,
}: {
  initialData: AnalyticsPageData;
}) => {
  const [data, setData] = useState<AnalyticsPageData>(initialData);
  const [range, setRange] = useState<AnalyticsRange>(
    initialData.summary.bounds.range,
  );
  const [anchorDate, setAnchorDate] = useState(
    initialData.summary.bounds.anchorDate,
  );
  const [loading, setLoading] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const loadAnalytics = async (nextRange: AnalyticsRange, nextDate: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) return;
    setLoading(true);
    setRange(nextRange);
    setAnchorDate(nextDate);
    window.history.replaceState(
      null,
      "",
      `/analytics?range=${encodeURIComponent(nextRange)}&date=${encodeURIComponent(nextDate)}`,
    );

    try {
      const res = await api.get<AnalyticsPageData>("/analytics", {
        params: { range: nextRange, date: nextDate },
      });
      setData(res.data);
    } catch (err) {
      setErrorMessage(
        getApiErrorMessage(err, "Could not load analytics data."),
      );
    } finally {
      setLoading(false);
    }
  };

  const { totals, bounds, buckets, courseBreakdown, activityBreakdown } =
    data.summary;

  const pieData = courseBreakdown
    .filter((item) => item.actualMinutes > 0)
    .map((item, idx) => ({
      name: item.name,
      actualMinutes: item.actualMinutes,
      sharePercent: item.sharePercent,
      fill: CHART_COLORS[idx % CHART_COLORS.length],
    }));

  const activityChartData = activityBreakdown.map((item) => ({
    name: ACTIVITY_TYPE_LABELS[item.activityType],
    plannedMinutes: item.plannedMinutes,
    actualMinutes: item.actualMinutes,
  }));

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Study Analytics</h1>
          <p className="text-sm text-muted-foreground">
            {bounds.label} · Timezone: {data.timezone}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border bg-muted/40 p-0.5">
            {RANGE_OPTIONS.map((opt) => (
              <Button
                key={opt.value}
                type="button"
                size="sm"
                variant={range === opt.value ? "default" : "ghost"}
                onClick={() => loadAnalytics(opt.value, anchorDate)}
                disabled={loading}
              >
                {opt.label}
              </Button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Previous period"
              disabled={loading}
              onClick={() =>
                loadAnalytics(range, shiftAnchorDate(range, anchorDate, -1))
              }
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>

            <div className="relative flex items-center">
              <CalendarDays className="pointer-events-none absolute left-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                type="date"
                value={anchorDate}
                disabled={loading}
                onChange={(e) => loadAnalytics(range, e.target.value)}
                className="h-9 w-auto pl-8"
              />
            </div>

            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Next period"
              disabled={loading}
              onClick={() =>
                loadAnalytics(range, shiftAnchorDate(range, anchorDate, 1))
              }
            >
              <ChevronRight className="h-4 w-4" />
            </Button>

            {anchorDate !== data.todayDate && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading}
                onClick={() => loadAnalytics(range, data.todayDate)}
              >
                Today
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Actual Study</CardTitle>
            <Timer className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tabular-nums">
              {formatMinutes(totals.actualMinutes)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {totals.sessionCount} completed session(s)
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Planned Study</CardTitle>
            <CheckCircle2 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tabular-nums">
              {formatMinutes(totals.plannedMinutes)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {totals.completedActivities} / {totals.plannedActivities} blocks
              completed ({totals.completionPercent}%)
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">
              Time Adherence
            </CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tabular-nums">
              {totals.plannedMinutes > 0 ? `${totals.adherencePercent}%` : "—"}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Actual vs planned (excludes breaks &amp; postponed)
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
              {totals.currentStreak} day{totals.currentStreak === 1 ? "" : "s"}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Longest: {totals.longestStreak} day
              {totals.longestStreak === 1 ? "" : "s"}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Planned vs Actual Chart */}
      <Card>
        <CardHeader>
          <CardTitle>Planned vs Actual Study Time</CardTitle>
          <CardDescription>
            {range === "daily"
              ? "Hourly comparison for the selected day."
              : range === "weekly"
                ? "Daily totals across Monday–Sunday."
                : "Daily totals across the selected month."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="h-72 animate-pulse rounded-lg bg-muted" />
          ) : !mounted ? (
            <div className="h-72 rounded-lg bg-muted/30" />
          ) : buckets.every(
              (b) => b.plannedMinutes === 0 && b.actualMinutes === 0,
            ) ? (
            <p className="flex h-60 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">
              No planned blocks or completed study sessions in this period yet.
            </p>
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={buckets}
                  margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 12 }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 12 }}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v) => `${v}m`}
                    width={46}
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
                  <Legend
                    formatter={(value) =>
                      value === "plannedMinutes" ? "Planned" : "Actual"
                    }
                  />
                  <Bar
                    dataKey="plannedMinutes"
                    fill="#94a3b8"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={36}
                  />
                  <Bar
                    dataKey="actualMinutes"
                    fill="#2563eb"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={36}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Course Breakdown & Activity Type Breakdown */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Course Breakdown</CardTitle>
            <CardDescription>
              Actual study time distribution and planned comparison per course.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {loading ? (
              <div className="h-56 animate-pulse rounded-lg bg-muted" />
            ) : courseBreakdown.length === 0 ? (
              <p className="rounded-lg border border-dashed py-12 text-center text-sm text-muted-foreground">
                No course activity recorded in this period.
              </p>
            ) : (
              <>
                {mounted && pieData.length > 0 && (
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={pieData}
                          dataKey="actualMinutes"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={56}
                          outerRadius={88}
                          paddingAngle={2}
                        />
                        <Tooltip
                          formatter={(value) =>
                            formatMinutes(Number(value ?? 0))
                          }
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                )}

                <div className="space-y-3">
                  {courseBreakdown.map((item, idx) => {
                    const color = CHART_COLORS[idx % CHART_COLORS.length];
                    const barRatio =
                      item.plannedMinutes > 0
                        ? Math.min(
                            100,
                            Math.round(
                              (item.actualMinutes / item.plannedMinutes) * 100,
                            ),
                          )
                        : item.actualMinutes > 0
                          ? 100
                          : 0;
                    return (
                      <div
                        key={item.courseId ?? "unassigned"}
                        className="space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <span className="flex items-center gap-2 font-medium">
                            <span
                              className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: color }}
                            />
                            <span className="truncate">{item.name}</span>
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                            {formatMinutes(item.actualMinutes)} /{" "}
                            {formatMinutes(item.plannedMinutes)} (
                            {item.sharePercent}%)
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${barRatio}%`,
                              backgroundColor: color,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Activity Type Breakdown</CardTitle>
            <CardDescription>
              How your planned and actual time splits across study formats.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="h-64 animate-pulse rounded-lg bg-muted" />
            ) : !mounted ? (
              <div className="h-64 rounded-lg bg-muted/30" />
            ) : activityChartData.length === 0 ? (
              <p className="rounded-lg border border-dashed py-12 text-center text-sm text-muted-foreground">
                No study activity types recorded in this period.
              </p>
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={activityChartData}
                    layout="vertical"
                    margin={{ top: 4, right: 16, left: 16, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
                    <XAxis
                      type="number"
                      tick={{ fontSize: 12 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v) => `${v}m`}
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      tick={{ fontSize: 12 }}
                      tickLine={false}
                      axisLine={false}
                      width={105}
                    />
                    <Tooltip
                      formatter={(value, name) => [
                        formatMinutes(Number(value ?? 0)),
                        name === "plannedMinutes" ? "Planned" : "Actual",
                      ]}
                    />
                    <Legend
                      formatter={(value) =>
                        value === "plannedMinutes" ? "Planned" : "Actual"
                      }
                    />
                    <Bar
                      dataKey="plannedMinutes"
                      fill="#94a3b8"
                      radius={[0, 4, 4, 0]}
                      barSize={12}
                    />
                    <Bar
                      dataKey="actualMinutes"
                      fill="#10b981"
                      radius={[0, 4, 4, 0]}
                      barSize={12}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Active Goals Snapshot */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Target className="h-4 w-4 text-primary" />
              Active Learning Goals
            </CardTitle>
            <CardDescription>
              Live progress synced directly from completed study sessions.
            </CardDescription>
          </div>

          <Link
            href="/goals"
            className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
          >
            Manage Goals
            <ArrowRight className="ml-1.5 h-4 w-4" />
          </Link>
        </CardHeader>
        <CardContent>
          {data.activeGoals.length === 0 ? (
            <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
              No active learning goals yet.{" "}
              <Link
                href="/goals"
                className="font-medium text-primary underline"
              >
                Create one
              </Link>{" "}
              to track daily, weekly, or course milestone targets.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {data.activeGoals.map((goal) => (
                <div
                  key={goal.id}
                  className="space-y-2 rounded-lg border p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-0.5">
                      <p className="text-sm font-medium">{goal.displayName}</p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline">
                          {GOAL_TYPE_LABELS[goal.goalType]}
                        </Badge>
                      </div>
                    </div>
                    <span className="text-xs font-semibold tabular-nums">
                      {goal.progress.progressPercent}%
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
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
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <AlertModal
        open={errorMessage !== null}
        onOpenChange={(open) => {
          if (!open) setErrorMessage(null);
        }}
        title="Analytics Error"
        description={errorMessage ?? ""}
        tone="error"
      />
    </div>
  );
};

export default AnalyticsClient;
