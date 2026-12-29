import { z } from "zod";

export const uuidSchema = z.uuid("Invalid ID format.");

export const prioritySchema = z.enum(["low", "medium", "high", "critical"]);

export const courseStatusSchema = z.enum([
  "active",
  "paused",
  "completed",
  "archived",
]);
export const moduleStatusSchema = z.enum([
  "not_started",
  "in_progress",
  "completed",
]);

export const dateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format.");

const timeStringSchema = z
  .string()
  .regex(/^\d{2}:\d{2}(:\d{2})?$/, "Use HH:mm or HH:mm:ss format.");

const isValidTimeZone = (tz: string) => {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export const normalizeTimeForDb = (value: string): string => {
  return value.length === 5 ? `${value}:00` : value;
};

export const zodErrorMessage = (error: z.ZodError): string => {
  const first = error.issues[0];
  if (!first) return "Invalid request data.";
  const path = first.path.length > 0 ? `${first.path.join(".")}: ` : "";
  return `${path}${first.message}`;
};

export const createCourseSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters.")
    .max(160),
  platform: z.string().trim().min(1, "Platform is required.").max(80),
  description: z.string().trim().max(2000).nullable().optional(),
  priority: prioritySchema.default("medium"),
  deadline: dateStringSchema.nullable().optional(),
  estimatedDuration: z.coerce.number().int().min(5).max(100_000),
  status: courseStatusSchema.default("active"),
});

export const updateCourseSchema = createCourseSchema.partial();

export const createModuleSchema = z.object({
  courseId: uuidSchema,
  title: z
    .string()
    .trim()
    .min(2, "Title must be at least 2 characters.")
    .max(200),
  description: z.string().trim().max(2000).nullable().optional(),
  orderIndex: z.coerce.number().int().min(0).default(0),
  estimatedDuration: z.coerce.number().int().min(5).max(10_000),
  status: moduleStatusSchema.default("not_started"),
});

export const updateModuleSchema = createModuleSchema
  .omit({ courseId: true })
  .partial();

export const appSettingsSchema = z
  .object({
    timezone: z
      .string()
      .trim()
      .refine(isValidTimeZone, "Invalid IANA timezone (e.g. Africa/Lagos)."),
    preferredStartTime: timeStringSchema.transform(normalizeTimeForDb),
    preferredEndTime: timeStringSchema.transform(normalizeTimeForDb),
    dailyTargetDuration: z.coerce.number().int().min(15).max(960),
    defaultBreakDuration: z.coerce.number().int().min(0).max(120),
    focusBlockDuration: z.coerce.number().int().min(15).max(180),
  })
  .refine((v) => v.preferredEndTime > v.preferredStartTime, {
    message: "Preferred end time must be after start time.",
    path: ["preferredEndTime"],
  });

export const activityTypeSchema = z.enum([
  "online_course",
  "reading",
  "documentation",
  "research_paper",
  "practical_exercise",
  "project",
  "break",
]);

export const scheduledActivityStatusSchema = z.enum([
  "pending",
  "in_progress",
  "completed",
  "skipped",
  "postponed",
]);

export const plannerQueryDateSchema = dateStringSchema;

export const generateDailyPlanSchema = z
  .object({
    planDate: dateStringSchema,
    availableStartTime: timeStringSchema.transform(normalizeTimeForDb),
    availableEndTime: timeStringSchema.transform(normalizeTimeForDb),
    targetDuration: z.coerce.number().int().min(15).max(960),
    focusBlockDuration: z.coerce.number().int().min(15).max(180).optional(),
    defaultBreakDuration: z.coerce.number().int().min(0).max(180).optional(),
    replaceExisting: z.boolean().optional().default(false),
    courseIds: z
      .array(uuidSchema)
      .min(1, "Select at least one course to generate a schedule.")
      .optional(),
  })
  .refine((v) => v.availableEndTime > v.availableStartTime, {
    message: "End time must be after start time.",
    path: ["availableEndTime"],
  });

export const createScheduledActivitySchema = z
  .object({
    dailyPlanId: uuidSchema.optional(),
    planDate: dateStringSchema,
    courseId: uuidSchema.nullable().optional(),
    moduleId: uuidSchema.nullable().optional(),
    title: z
      .string()
      .trim()
      .min(2, "Title must be at least 2 characters.")
      .max(200),
    activityType: activityTypeSchema,
    startTime: timeStringSchema.transform(normalizeTimeForDb),
    endTime: timeStringSchema.transform(normalizeTimeForDb),
    priority: prioritySchema.default("medium"),
  })
  .refine((v) => v.endTime > v.startTime, {
    message: "End time must be after start time.",
    path: ["endTime"],
  });

export const updateScheduledActivitySchema = z
  .object({
    title: z.string().trim().min(2).max(200).optional(),
    activityType: activityTypeSchema.optional(),
    startTime: timeStringSchema.transform(normalizeTimeForDb).optional(),
    endTime: timeStringSchema.transform(normalizeTimeForDb).optional(),
    priority: prioritySchema.optional(),
    status: scheduledActivityStatusSchema.optional(),
  })
  .refine((v) => !v.startTime || !v.endTime || v.endTime > v.startTime, {
    message: "End time must be after start time.",
    path: ["endTime"],
  });

export const studyActivityTypeSchema = activityTypeSchema.exclude(["break"]);

export const breakStatusSchema = z.enum([
  "pending",
  "approved",
  "active",
  "completed",
  "cancelled",
]);

export const startSessionSchema = z.object({
  scheduledActivityId: uuidSchema.nullable().optional(),
  courseId: uuidSchema.nullable().optional(),
  activityType: studyActivityTypeSchema,
  targetMinutes: z.coerce.number().int().min(1).max(480).nullable().optional(),
  targetRepeat: z.boolean().optional().default(false),
});

export const sessionActionSchema = z.object({
  action: z.enum(["pause", "resume", "stop", "cancel", "set_target"]),
  markActivityCompleted: z.boolean().optional(),
  targetMinutes: z.coerce.number().int().min(1).max(480).nullable().optional(),
  targetRepeat: z.boolean().optional().default(false),
});

export const createBreakSchema = z
  .object({
    planDate: dateStringSchema,
    startTime: timeStringSchema.transform(normalizeTimeForDb),
    endTime: timeStringSchema.transform(normalizeTimeForDb),
    reason: z.string().trim().max(300).nullable().optional(),
    status: z.enum(["pending", "approved"]).optional().default("pending"),
  })
  .refine((v) => v.endTime > v.startTime, {
    message: "Break end time must be after start time.",
    path: ["endTime"],
  });

export const updateBreakSchema = z
  .object({
    startTime: timeStringSchema.transform(normalizeTimeForDb).optional(),
    endTime: timeStringSchema.transform(normalizeTimeForDb).optional(),
    reason: z.string().trim().max(300).nullable().optional(),
    status: breakStatusSchema.optional(),
  })
  .refine((v) => !v.startTime || !v.endTime || v.endTime > v.startTime, {
    message: "Break end time must be after start time.",
    path: ["endTime"],
  });

export const breakRescheduleSchema = z
  .object({
    planDate: dateStringSchema,
    startTime: timeStringSchema.transform(normalizeTimeForDb),
    endTime: timeStringSchema.transform(normalizeTimeForDb),
    reason: z.string().trim().max(300).nullable().optional(),
    breakRequestId: uuidSchema.nullable().optional(),
  })
  .refine((v) => v.endTime > v.startTime, {
    message: "Break end time must be after start time.",
    path: ["endTime"],
  });

export const analyticsRangeSchema = z.enum(["daily", "weekly", "monthly"]);

export const goalTypeSchema = z.enum(["daily", "weekly", "course_milestone"]);

export const goalStatusSchema = z.enum([
  "active",
  "achieved",
  "missed",
  "cancelled",
]);

export const createGoalSchema = z
  .object({
    courseId: uuidSchema.nullable().optional(),
    goalType: goalTypeSchema,
    targetDuration: z
      .number()
      .int()
      .min(15, "Target must be at least 15 minutes.")
      .max(60_000, "Target cannot exceed 1,000 hours."),
    startDate: dateStringSchema.nullable().optional(),
    endDate: dateStringSchema.nullable().optional(),
    status: goalStatusSchema.optional().default("active"),
  })
  .refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, {
    message: "End date must be on or after start date.",
    path: ["endDate"],
  });

export const updateGoalSchema = z
  .object({
    courseId: uuidSchema.nullable().optional(),
    goalType: goalTypeSchema.optional(),
    targetDuration: z.number().int().min(15).max(60_000).optional(),
    startDate: dateStringSchema.nullable().optional(),
    endDate: dateStringSchema.nullable().optional(),
    status: goalStatusSchema.optional(),
  })
  .refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, {
    message: "End date must be on or after start date.",
    path: ["endDate"],
  });

export const subscribePushSchema = z.discriminatedUnion("channel", [
  z.object({
    channel: z.literal("web_push"),
    platform: z.enum(["web", "ios", "android"]).default("web"),
    target: z
      .url("Push endpoint must be a valid URL.")
      .refine(
        (url) =>
          url.startsWith("https://") || url.startsWith("http://localhost"),
        "Push endpoint must use HTTPS.",
      ),
    p256dh: z.string().min(1, "Missing p256dh encryption key."),
    auth: z.string().min(1, "Missing auth secret."),
  }),
  z.object({
    channel: z.literal("expo"),
    platform: z.enum(["ios", "android"]),
    target: z.string().min(1, "Missing Expo push token."),
    p256dh: z.string().nullable().optional(),
    auth: z.string().nullable().optional(),
  }),
]);

export const unsubscribePushSchema = z.object({
  target: z.string().min(1, "Missing subscription target."),
});
