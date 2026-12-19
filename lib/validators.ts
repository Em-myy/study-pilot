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

const dateStringSchema = z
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
