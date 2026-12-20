import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { db } from "@/db";
import { courseModules, courses } from "@/db/schema";
import { formatMinutes, formatTimeShort, PRIORITY_STYLES } from "@/lib/format";
import { getAppSettings } from "@/lib/settings";
import { cn } from "cn";
import { desc, inArray } from "drizzle-orm";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Target,
} from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

const DashboardContent = async () => {
  await connection();
  const [settings, allCourses] = await Promise.all([
    getAppSettings(),
    db.select().from(courses).orderBy(desc(courses.createdAt)),
  ]);

  const activeCourses = allCourses.filter((c) => c.status === "active");
  const allCourseIds = allCourses.map((c) => c.id);

  const moduleRows =
    allCourseIds.length > 0
      ? await db
          .select({
            courseId: courseModules.courseId,
            status: courseModules.status,
            estimatedDuration: courseModules.estimatedDuration,
          })
          .from(courseModules)
          .where(inArray(courseModules.courseId, allCourseIds))
      : [];

  const totalModules = moduleRows.length;
  const completedModules = moduleRows.filter(
    (m) => m.status === "completed",
  ).length;
  const remainingMinutes = moduleRows
    .filter((m) => m.status !== "completed")
    .reduce((sum, m) => sum + m.estimatedDuration, 0);

  const completionPct =
    totalModules > 0 ? Math.round((completedModules / totalModules) * 100) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
          <p className="text-sm text-muted-foreground">
            Study window: {formatTimeShort(settings.preferredStartTime)} –{" "}
            {formatTimeShort(settings.preferredEndTime)} ({settings.timezone})
          </p>
        </div>

        <Link href="/learning" className={cn(buttonVariants())}>
          Manage Courses
          <ArrowRight className="ml-2 h-4 w-4" />
        </Link>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Active Courses
            </CardTitle>
            <BookOpen className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">{activeCourses.length}</p>
            <p className="text-xs text-muted-foreground">
              {allCourses.length} total tracked
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Daily Target
            </CardTitle>
            <Target className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">
              {formatMinutes(settings.dailyTargetDuration)}
            </p>
            <p className="text-xs text-muted-foreground">
              {settings.focusBlockDuration}m focus /{" "}
              {settings.defaultBreakDuration}m break
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Modules Completed
            </CardTitle>
            <CheckCircle2 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">
              {completedModules} / {totalModules}
            </p>
            <Progress value={completionPct} className="mt-2 h-1.5" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Remaining Workload
            </CardTitle>
            <Clock className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">
              {formatMinutes(remainingMinutes)}
            </p>
            <p className="text-xs text-muted-foreground">
              Across unfinished modules
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Active Courses + Next Phase Slots */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Active Courses</CardTitle>
              <CardDescription>
                Jump into a course to add or complete modules.
              </CardDescription>
            </div>

            <Link
              href="/learning"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              View all
            </Link>
          </CardHeader>
          <CardContent className="space-y-3">
            {activeCourses.length === 0 ? (
              <div className="rounded-lg border border-dashed p-6 text-center">
                <p className="text-sm text-muted-foreground">
                  No active courses yet. Add your first course to feed the
                  scheduling engine.
                </p>

                <Link
                  href="/learning"
                  className={`${cn(buttonVariants({ size: "sm" }))} "mt-3"`}
                >
                  Add Course
                </Link>
              </div>
            ) : (
              activeCourses.slice(0, 5).map((course) => {
                const mods = moduleRows.filter((m) => m.courseId === course.id);
                const done = mods.filter(
                  (m) => m.status === "completed",
                ).length;
                const pct =
                  mods.length > 0 ? Math.round((done / mods.length) * 100) : 0;
                const badge = PRIORITY_STYLES[course.priority];
                return (
                  <Link
                    key={course.id}
                    href={`/learning/${course.id}`}
                    className="block rounded-lg border p-3.5 transition-colors hover:bg-muted/50"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-medium leading-snug">
                          {course.name}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {course.platform}
                          {course.deadline ? ` · Due ${course.deadline}` : ""}
                        </p>
                      </div>
                      <Badge className={badge.className}>{badge.label}</Badge>
                    </div>
                    <div className="mt-3 flex items-center gap-3">
                      <Progress value={pct} className="h-1.5 flex-1" />
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {done}/{mods.length} modules
                      </span>
                    </div>
                  </Link>
                );
              })
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Upcoming Modules</CardTitle>
            <CardDescription>Ready to plug into Phases 3–5</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="rounded-lg border border-dashed p-3">
              <p className="font-medium">Daily Planner (Phase 3)</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Generates prioritized blocks inside your configured study
                window.
              </p>
            </div>
            <div className="rounded-lg border border-dashed p-3">
              <p className="font-medium">Cross-Device Timer (Phase 4)</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Persisted Postgres timestamps for focus, reading, and practical
                sessions.
              </p>
            </div>
            <div className="rounded-lg border border-dashed p-3">
              <p className="font-medium">Break Rescheduler (Phase 4)</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Recalculates remaining blocks without silently dropping tasks.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

const DashboardPage = () => {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <div className="h-8 w-44 animate-pulse rounded bg-muted" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-xl bg-muted" />
            ))}
          </div>
        </div>
      }
    >
      <DashboardContent />
    </Suspense>
  );
};

export default DashboardPage;
