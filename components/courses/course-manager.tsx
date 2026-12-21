"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Calendar, Clock, Pencil, Plus, Trash2 } from "lucide-react";
import { api, getApiErrorMessage } from "@/lib/api";
import {
  COURSE_STATUS_LABELS,
  type CourseStatus,
  formatMinutes,
  type Priority,
  PRIORITY_STYLES,
} from "@/lib/format";
import { AlertModal, ConfirmDialog } from "@/components/layout/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "cn";

export interface CourseListItem {
  id: string;
  name: string;
  platform: string;
  description: string | null;
  priority: Priority;
  deadline: string | null;
  estimatedDuration: number;
  status: CourseStatus;
  moduleCount: number;
  completedModules: number;
}

const FILTER_OPTIONS: Array<{ value: "all" | CourseStatus; label: string }> = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "completed", label: "Completed" },
  { value: "archived", label: "Archived" },
];

export const CourseManager = ({
  initialCourses,
}: {
  initialCourses: CourseListItem[];
}) => {
  const router = useRouter();
  const [filter, setFilter] = useState<"all" | CourseStatus>("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<CourseListItem | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [courseToDelete, setCourseToDelete] = useState<CourseListItem | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);
  const [alertState, setAlertState] = useState<{
    title: string;
    description: string;
  } | null>(null);

  const [name, setName] = useState("");
  const [platform, setPlatform] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<Priority>("medium");
  const [deadline, setDeadline] = useState("");
  const [estimatedDuration, setEstimatedDuration] = useState("180");
  const [status, setStatus] = useState<CourseStatus>("active");

  const visibleCourses =
    filter === "all"
      ? initialCourses
      : initialCourses.filter((c) => c.status === filter);

  const openCreate = () => {
    setEditing(null);
    setName("");
    setPlatform("");
    setDescription("");
    setPriority("medium");
    setDeadline("");
    setEstimatedDuration("180");
    setStatus("active");
    setError(null);
    setDialogOpen(true);
  };

  const openEdit = (course: CourseListItem) => {
    setEditing(course);
    setName(course.name);
    setPlatform(course.platform);
    setDescription(course.description ?? "");
    setPriority(course.priority);
    setDeadline(course.deadline ?? "");
    setEstimatedDuration(String(course.estimatedDuration));
    setStatus(course.status);
    setError(null);
    setDialogOpen(true);
  };

  const handleSubmit = async (e: React.ChangeEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    const payload = {
      name,
      platform,
      description: description.trim() || null,
      priority,
      deadline: deadline || null,
      estimatedDuration: Number(estimatedDuration),
      status,
    };

    try {
      if (editing) {
        await api.patch(`/courses/${editing.id}`, payload);
      } else {
        await api.post("/courses", payload);
      }
      setDialogOpen(false);
      router.refresh();
    } catch (err) {
      setError(getApiErrorMessage(err, "Failed to save course."));
    } finally {
      setSubmitting(false);
    }
  };

  const confirmDelete = async () => {
    if (!courseToDelete) return;
    setDeleting(true);

    try {
      await api.delete(`/courses/${courseToDelete.id}`);
      setCourseToDelete(null);
      router.refresh();
    } catch (err) {
      setCourseToDelete(null);
      setAlertState({
        title: "Could Not Delete Course",
        description: getApiErrorMessage(err, "Could not delete course."),
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">My Learning</h1>
          <p className="text-sm text-muted-foreground">
            Manage courses, priorities, deadlines, and learning modules.
          </p>
        </div>
        <Button onClick={openCreate}>
          <Plus className="mr-2 h-4 w-4" />
          Add Course
        </Button>
      </div>

      {/* Status filter pills */}
      <div className="flex flex-wrap gap-2">
        {FILTER_OPTIONS.map((opt) => (
          <Button
            key={opt.value}
            size="sm"
            variant={filter === opt.value ? "default" : "outline"}
            onClick={() => setFilter(opt.value)}
          >
            {opt.label}
          </Button>
        ))}
      </div>

      {visibleCourses.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="py-12 text-center">
            <p className="text-sm text-muted-foreground">
              {initialCourses.length === 0
                ? "You haven't added any courses yet."
                : "No courses match this filter."}
            </p>
            {initialCourses.length === 0 && (
              <Button className="mt-4" onClick={openCreate}>
                <Plus className="mr-2 h-4 w-4" />
                Add Your First Course
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visibleCourses.map((course) => {
            const pct =
              course.moduleCount > 0
                ? Math.round(
                    (course.completedModules / course.moduleCount) * 100,
                  )
                : 0;
            const priorityBadge = PRIORITY_STYLES[course.priority];

            return (
              <Card key={course.id} className="flex flex-col">
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <Badge className={priorityBadge.className}>
                      {priorityBadge.label}
                    </Badge>
                    <Badge variant="outline">
                      {COURSE_STATUS_LABELS[course.status]}
                    </Badge>
                  </div>
                  <CardTitle className="mt-2 line-clamp-2 text-base">
                    <Link
                      href={`/learning/${course.id}`}
                      className="hover:underline"
                    >
                      {course.name}
                    </Link>
                  </CardTitle>
                  <CardDescription>{course.platform}</CardDescription>
                </CardHeader>

                <CardContent className="flex-1 space-y-3 text-xs text-muted-foreground">
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      {formatMinutes(course.estimatedDuration)}
                    </span>
                    {course.deadline && (
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5" />
                        Due {course.deadline}
                      </span>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between">
                      <span>Module progress</span>
                      <span className="tabular-nums">
                        {course.completedModules}/{course.moduleCount} ({pct}%)
                      </span>
                    </div>
                    <Progress value={pct} className="h-1.5" />
                  </div>
                </CardContent>

                <CardFooter className="flex items-center justify-between gap-2 border-t pt-3">
                  <Link
                    href={`/learning/${course.id}`}
                    className={cn(
                      buttonVariants({ variant: "secondary", size: "sm" }),
                    )}
                  >
                    Open Modules
                  </Link>

                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => openEdit(course)}
                      aria-label={`Edit ${course.name}`}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setCourseToDelete(course)}
                      aria-label={`Delete ${course.name}`}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </CardFooter>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editing ? "Edit Course" : "Add New Course"}
            </DialogTitle>
            <DialogDescription>
              Set the priority, deadline, and estimated duration (in minutes)
              used by the scheduler.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {error}
              </p>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="course-name">Course Name</Label>
              <Input
                id="course-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Designing Data-Intensive Applications"
                required
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="course-platform">Platform</Label>
                <Input
                  id="course-platform"
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value)}
                  placeholder="Coursera, Book, Docs..."
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="course-duration">Est. Duration (minutes)</Label>
                <Input
                  id="course-duration"
                  type="number"
                  min={5}
                  value={estimatedDuration}
                  onChange={(e) => setEstimatedDuration(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label>Priority</Label>
                <Select
                  value={priority}
                  onValueChange={(v) => setPriority(v as Priority)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">Low</SelectItem>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="high">High</SelectItem>
                    <SelectItem value="critical">Critical</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Status</Label>
                <Select
                  value={status}
                  onValueChange={(v) => setStatus(v as CourseStatus)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="paused">Paused</SelectItem>
                    <SelectItem value="completed">Completed</SelectItem>
                    <SelectItem value="archived">Archived</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="course-deadline">Deadline</Label>
                <Input
                  id="course-deadline"
                  type="date"
                  value={deadline}
                  onChange={(e) => setDeadline(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="course-desc">Description (optional)</Label>
              <Textarea
                id="course-desc"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Key objectives or notes about this course..."
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting
                  ? "Saving..."
                  : editing
                    ? "Save Changes"
                    : "Create Course"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={courseToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setCourseToDelete(null);
        }}
        title="Delete Course"
        description={
          courseToDelete
            ? `Delete "${courseToDelete.name}" and all its modules? This action cannot be undone.`
            : ""
        }
        confirmLabel="Delete Course"
        variant="destructive"
        loading={deleting}
        onConfirm={confirmDelete}
      />

      <AlertModal
        open={alertState !== null}
        onOpenChange={(open) => {
          if (!open) setAlertState(null);
        }}
        title={alertState?.title ?? "Error"}
        description={alertState?.description ?? ""}
        tone="error"
      />
    </div>
  );
};
