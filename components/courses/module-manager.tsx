"use client";

import { api, getApiErrorMessage } from "@/lib/api";
import {
  COURSE_STATUS_LABELS,
  CourseStatus,
  formatMinutes,
  MODULE_STATUS_LABELS,
  ModuleStatus,
  Priority,
  PRIORITY_STYLES,
} from "@/lib/format";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, buttonVariants } from "../ui/button";
import Link from "next/link";
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../ui/card";
import { Badge } from "../ui/badge";
import { Progress } from "../ui/progress";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { Label } from "../ui/label";
import { Input } from "../ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { Textarea } from "../ui/textarea";
import { AlertModal, ConfirmDialog } from "../layout/confirm-dialog";
import { cn } from "cn";

export interface ModuleItem {
  id: string;
  title: string;
  description: string | null;
  orderIndex: number;
  estimatedDuration: number;
  status: ModuleStatus;
}

export interface CourseDetail {
  id: string;
  name: string;
  platform: string;
  description: string | null;
  priority: Priority;
  deadline: string | null;
  estimatedDuration: number;
  status: CourseStatus;
}

const ModuleManager = ({
  course,
  modules,
}: {
  course: CourseDetail;
  modules: ModuleItem[];
}) => {
  const router = useRouter();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ModuleItem | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [moduleToDelete, setModuleToDelete] = useState<ModuleItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [alertState, setAlertState] = useState<{
    title: string;
    description: string;
  } | null>(null);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [estimatedDuration, setEstimatedDuration] = useState("45");
  const [orderIndex, setOrderIndex] = useState("0");
  const [status, setStatus] = useState<ModuleStatus>("not_started");

  const completedCount = modules.filter((m) => m.status === "completed").length;
  const totalModuleMinutes = modules.reduce(
    (s, m) => s + m.estimatedDuration,
    0,
  );
  const progressPct =
    modules.length > 0
      ? Math.round((completedCount / modules.length) * 100)
      : 0;
  const priorityBadge = PRIORITY_STYLES[course.priority];

  const openCreate = () => {
    setEditing(null);
    setTitle("");
    setDescription("");
    setEstimatedDuration("45");
    setOrderIndex(String(modules.length));
    setStatus("not_started");
    setError(null);
    setDialogOpen(true);
  };

  const openEdit = (mod: ModuleItem) => {
    setEditing(mod);
    setTitle(mod.title);
    setDescription(mod.description ?? "");
    setEstimatedDuration(String(mod.estimatedDuration));
    setOrderIndex(String(mod.orderIndex));
    setStatus(mod.status);
    setError(null);
    setDialogOpen(true);
  };

  const handleSubmit = async (e: React.ChangeEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    const basePayload = {
      title,
      description: description.trim() || null,
      estimatedDuration: Number(estimatedDuration),
      orderIndex: Number(orderIndex),
      status,
    };

    try {
      if (editing) {
        await api.patch(`/modules/${editing.id}`, basePayload);
      } else {
        await api.post("/modules", { ...basePayload, courseId: course.id });
      }
      setDialogOpen(false);
      router.refresh();
    } catch (err) {
      setError(getApiErrorMessage(err, "Failed to save module."));
    } finally {
      setSubmitting(false);
    }
  };

  const toggleComplete = async (mod: ModuleItem) => {
    if (togglingId === mod.id) return;
    setTogglingId(mod.id);
    const nextStatus: ModuleStatus =
      mod.status === "completed" ? "not_started" : "completed";

    try {
      await api.patch(`/modules/${mod.id}`, { status: nextStatus });
      router.refresh();
    } catch (err) {
      setAlertState({
        title: "Could Not Update Module",
        description: getApiErrorMessage(err, "Could not update module status."),
      });
    } finally {
      setTogglingId(null);
    }
  };

  const confirmDelete = async () => {
    if (!moduleToDelete) return;
    setDeleting(true);

    try {
      await api.delete(`/modules/${moduleToDelete.id}`);
      setModuleToDelete(null);
      router.refresh();
    } catch (err) {
      setModuleToDelete(null);
      setAlertState({
        title: "Could Not Delete Module",
        description: getApiErrorMessage(err, "Could not delete module."),
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/learning"
          className={`${cn(buttonVariants({ variant: "ghost", size: "sm" }))} -ml-2 mb-2`}
        >
          <ArrowLeft className="mr-1.5 h-4 w-4" />
          Back to Courses
        </Link>

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center gap-2">
              <Badge className={priorityBadge.className}>
                {priorityBadge.label}
              </Badge>
              <Badge variant="outline">
                {COURSE_STATUS_LABELS[course.status]}
              </Badge>
              <span className="text-xs text-muted-foreground">
                {course.platform}
              </span>
            </div>
            <CardTitle className="mt-2 text-2xl">{course.name}</CardTitle>
            {course.description && (
              <CardDescription>{course.description}</CardDescription>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-4 w-4" />
                Course est: {formatMinutes(
                  course.estimatedDuration,
                )} (modules: {formatMinutes(totalModuleMinutes)})
              </span>
              {course.deadline && (
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="h-4 w-4" />
                  Due {course.deadline}
                </span>
              )}
            </div>
            <div className="space-y-1.5">
              <div className="flex justify-between text-sm">
                <span className="font-medium">Completion</span>
                <span className="tabular-nums text-muted-foreground">
                  {completedCount}/{modules.length} modules ({progressPct}%)
                </span>
              </div>
              <Progress value={progressPct} className="h-2" />
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Modules & Topics</h2>
        <Button onClick={openCreate}>
          <Plus className="mr-2 h-4 w-4" />
          Add Module
        </Button>
      </div>

      {modules.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            Break this course into modules so the planner can schedule
            manageable blocks.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2.5">
          {modules.map((mod) => {
            const done = mod.status === "completed";
            return (
              <Card key={mod.id}>
                <CardContent className="flex items-start justify-between gap-3 py-4">
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      disabled={togglingId === mod.id}
                      onClick={() => toggleComplete(mod)}
                      className="mt-0.5 text-muted-foreground transition-colors hover:text-primary disabled:opacity-50"
                      aria-label={done ? "Mark incomplete" : "Mark complete"}
                    >
                      {done ? (
                        <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                      ) : (
                        <Circle className="h-5 w-5" />
                      )}
                    </button>
                    <div>
                      <p
                        className={
                          done
                            ? "font-medium line-through text-muted-foreground"
                            : "font-medium"
                        }
                      >
                        {mod.title}
                      </p>
                      {mod.description && (
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {mod.description}
                        </p>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <Badge variant="outline">
                          {MODULE_STATUS_LABELS[mod.status]}
                        </Badge>
                        <span>{formatMinutes(mod.estimatedDuration)}</span>
                        <span>Order #{mod.orderIndex + 1}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => openEdit(mod)}
                      aria-label={`Edit ${mod.title}`}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setModuleToDelete(mod)}
                      aria-label={`Delete ${mod.title}`}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Module" : "Add Module"}</DialogTitle>
            <DialogDescription>
              Keep modules scoped to realistic chunks for daily scheduling.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {error}
              </p>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="mod-title">Module Title</Label>
              <Input
                id="mod-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Week 1: Replication & Partitioning"
                required
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="mod-duration">Duration (min)</Label>
                <Input
                  id="mod-duration"
                  type="number"
                  min={5}
                  value={estimatedDuration}
                  onChange={(e) => setEstimatedDuration(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="mod-order">Order</Label>
                <Input
                  id="mod-order"
                  type="number"
                  min={0}
                  value={orderIndex}
                  onChange={(e) => setOrderIndex(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label>Status</Label>
                <Select
                  value={status}
                  onValueChange={(v) => setStatus(v as ModuleStatus)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="not_started">Not started</SelectItem>
                    <SelectItem value="in_progress">In progress</SelectItem>
                    <SelectItem value="completed">Completed</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mod-desc">Notes (optional)</Label>
              <Textarea
                id="mod-desc"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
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
                    : "Add Module"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={moduleToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setModuleToDelete(null);
        }}
        title="Delete Module"
        description={
          moduleToDelete
            ? `Delete module "${moduleToDelete.title}"? This action cannot be undone.`
            : ""
        }
        confirmLabel="Delete Module"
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

export default ModuleManager;
