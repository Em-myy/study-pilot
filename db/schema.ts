import { relations, sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export type ScheduleSnapshotItem = {
  id?: string;
  courseId: string | null;
  moduleId: string | null;
  title: string;
  activityType:
    | "online_course"
    | "reading"
    | "documentation"
    | "research_paper"
    | "practical_exercise"
    | "project"
    | "break";
  scheduledStart: string; // ISO-8601 UTC
  scheduledEnd: string; // ISO-8601 UTC
  priority: "low" | "medium" | "high" | "critical";
  status: "pending" | "in_progress" | "completed" | "skipped" | "postponed";
};

// --- Enums ---

export const priorityEnum = pgEnum("priority", [
  "low",
  "medium",
  "high",
  "critical",
]);

export const courseStatusEnum = pgEnum("course_status", [
  "active",
  "paused",
  "completed",
  "archived",
]);

export const moduleStatusEnum = pgEnum("module_status", [
  "not_started",
  "in_progress",
  "completed",
]);

export const dailyPlanStatusEnum = pgEnum("daily_plan_status", [
  "draft",
  "active",
  "completed",
]);

export const activityTypeEnum = pgEnum("activity_type", [
  "online_course",
  "reading",
  "documentation",
  "research_paper",
  "practical_exercise",
  "project",
  "break",
]);

export const scheduledActivityStatusEnum = pgEnum("scheduled_activity_status", [
  "pending",
  "in_progress",
  "completed",
  "skipped",
  "postponed",
]);

export const sessionStatusEnum = pgEnum("session_status", [
  "running",
  "paused",
  "completed",
  "cancelled",
]);

export const breakStatusEnum = pgEnum("break_status", [
  "pending",
  "approved",
  "active",
  "completed",
  "cancelled",
]);

export const goalTypeEnum = pgEnum("goal_type", [
  "daily",
  "weekly",
  "course_milestone",
]);

export const goalStatusEnum = pgEnum("goal_status", [
  "active",
  "achieved",
  "missed",
  "cancelled",
]);

// --- Tables ---

export const appSettings = pgTable(
  "app_settings",
  {
    id: integer("id").primaryKey().default(1),
    timezone: text("timezone").notNull().default("Africa/Lagos"),
    preferredStartTime: time("preferred_start_time")
      .notNull()
      .default("09:00:00"),
    preferredEndTime: time("preferred_end_time").notNull().default("23:00:00"),
    dailyTargetDuration: integer("daily_target_duration")
      .notNull()
      .default(240), // minutes
    defaultBreakDuration: integer("default_break_duration")
      .notNull()
      .default(30), // minutes
    focusBlockDuration: integer("focus_block_duration").notNull().default(50), // minutes
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("app_settings_singleton_check", sql`${table.id} = 1`),
    check(
      "app_settings_daily_target_positive",
      sql`${table.dailyTargetDuration} > 0`,
    ),
    check(
      "app_settings_break_non_negative",
      sql`${table.defaultBreakDuration} >= 0`,
    ),
    check("app_settings_focus_positive", sql`${table.focusBlockDuration} > 0`),
    check(
      "app_settings_window_order",
      sql`${table.preferredEndTime} > ${table.preferredStartTime}`,
    ),
  ],
);

export const courses = pgTable(
  "courses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    platform: text("platform").notNull(),
    description: text("description"),
    priority: priorityEnum("priority").notNull().default("medium"),
    deadline: date("deadline"),
    estimatedDuration: integer("estimated_duration").notNull(), // minutes
    status: courseStatusEnum("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("courses_status_idx").on(table.status),
    index("courses_deadline_idx").on(table.deadline),
    check("courses_duration_positive", sql`${table.estimatedDuration} > 0`),
  ],
);

export const courseModules = pgTable(
  "course_modules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    orderIndex: integer("order_index").notNull().default(0),
    estimatedDuration: integer("estimated_duration").notNull(), // minutes
    postponedCount: integer("postponed_count").notNull().default(0),
    status: moduleStatusEnum("status").notNull().default("not_started"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    index("course_modules_course_idx").on(table.courseId),
    index("course_modules_course_status_idx").on(table.courseId, table.status),
    check(
      "course_modules_duration_positive",
      sql`${table.estimatedDuration} > 0`,
    ),
    check(
      "course_modules_postponed_non_negative",
      sql`${table.postponedCount} >= 0`,
    ),
  ],
);

export const dailyPlans = pgTable(
  "daily_plans",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    planDate: date("plan_date").notNull().unique(),
    availableStartTime: time("available_start_time").notNull(),
    availableEndTime: time("available_end_time").notNull(),
    targetDuration: integer("target_duration").notNull(), // minutes
    timezone: text("timezone").notNull().default("Africa/Lagos"),
    status: dailyPlanStatusEnum("status").notNull().default("draft"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("daily_plans_target_positive", sql`${table.targetDuration} > 0`),
    check(
      "daily_plans_window_order",
      sql`${table.availableEndTime} > ${table.availableStartTime}`,
    ),
  ],
);

export const scheduledActivities = pgTable(
  "scheduled_activities",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    dailyPlanId: uuid("daily_plan_id")
      .notNull()
      .references(() => dailyPlans.id, { onDelete: "cascade" }),
    courseId: uuid("course_id").references(() => courses.id, {
      onDelete: "set null",
    }),
    moduleId: uuid("module_id").references(() => courseModules.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    activityType: activityTypeEnum("activity_type").notNull(),
    scheduledStart: timestamp("scheduled_start", {
      withTimezone: true,
    }).notNull(),
    scheduledEnd: timestamp("scheduled_end", { withTimezone: true }).notNull(),
    priority: priorityEnum("priority").notNull().default("medium"),
    postponedCount: integer("postponed_count").notNull().default(0),
    status: scheduledActivityStatusEnum("status").notNull().default("pending"),
  },
  (table) => [
    index("scheduled_activities_plan_start_idx").on(
      table.dailyPlanId,
      table.scheduledStart,
    ),
    index("scheduled_activities_course_idx").on(table.courseId),
    index("scheduled_activities_module_idx").on(table.moduleId),
    index("scheduled_activities_status_idx").on(table.status),
    check(
      "scheduled_activities_time_order",
      sql`${table.scheduledEnd} > ${table.scheduledStart}`,
    ),
    check(
      "scheduled_activities_postponed_non_negative",
      sql`${table.postponedCount} >= 0`,
    ),
  ],
);

export const studySessions = pgTable(
  "study_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    scheduledActivityId: uuid("scheduled_activity_id").references(
      () => scheduledActivities.id,
      { onDelete: "set null" },
    ),
    courseId: uuid("course_id").references(() => courses.id, {
      onDelete: "set null",
    }),
    activityType: activityTypeEnum("activity_type").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    lastResumedAt: timestamp("last_resumed_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    durationSeconds: integer("duration_seconds").notNull().default(0),
    accumulatedSeconds: integer("accumulated_seconds").notNull().default(0),
    status: sessionStatusEnum("status").notNull().default("running"),
  },
  (table) => [
    // DB-level lock: prevents starting overlapping active/paused sessions across devices
    uniqueIndex("study_sessions_single_open_idx")
      .on(sql`(1)`)
      .where(sql`${table.status} IN ('running', 'paused')`),
    index("study_sessions_started_at_idx").on(table.startedAt),
    index("study_sessions_course_idx").on(table.courseId),
    index("study_sessions_activity_idx").on(table.scheduledActivityId),
    check(
      "study_sessions_duration_non_negative",
      sql`${table.durationSeconds} >= 0`,
    ),
    check(
      "study_sessions_accumulated_non_negative",
      sql`${table.accumulatedSeconds} >= 0`,
    ),
    check(
      "study_sessions_end_after_start",
      sql`${table.endedAt} IS NULL OR ${table.endedAt} >= ${table.startedAt}`,
    ),
  ],
);

export const breakRequests = pgTable(
  "break_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    dailyPlanId: uuid("daily_plan_id")
      .notNull()
      .references(() => dailyPlans.id, { onDelete: "cascade" }),
    startTime: timestamp("start_time", { withTimezone: true }).notNull(),
    endTime: timestamp("end_time", { withTimezone: true }).notNull(),
    reason: text("reason"),
    status: breakStatusEnum("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("break_requests_plan_time_idx").on(
      table.dailyPlanId,
      table.startTime,
    ),
    check(
      "break_requests_time_order",
      sql`${table.endTime} > ${table.startTime}`,
    ),
  ],
);

export const learningGoals = pgTable(
  "learning_goals",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    courseId: uuid("course_id").references(() => courses.id, {
      onDelete: "set null",
    }),

    title: text("title").notNull(),

    goalType: goalTypeEnum("goal_type").notNull(),

    description: text("description"),

    targetDuration: integer("target_duration").notNull(),

    startDate: date("start_date").notNull(),

    endDate: date("end_date").notNull(),

    status: goalStatusEnum("status").notNull().default("active"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),

    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("learning_goals_dates_idx").on(table.startDate, table.endDate),
    index("learning_goals_status_idx").on(table.status),
    check("learning_goals_target_positive", sql`${table.targetDuration} > 0`),
    check(
      "learning_goals_date_order",
      sql`${table.endDate} >= ${table.startDate}`,
    ),
  ],
);

export const scheduleRevisions = pgTable(
  "schedule_revisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    dailyPlanId: uuid("daily_plan_id")
      .notNull()
      .references(() => dailyPlans.id, { onDelete: "cascade" }),
    revisionNumber: integer("revision_number").notNull(),
    changeReason: text("change_reason").notNull(),
    previousSchedule: jsonb("previous_schedule")
      .$type<ScheduleSnapshotItem[]>()
      .notNull(),
    revisedSchedule: jsonb("revised_schedule")
      .$type<ScheduleSnapshotItem[]>()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("schedule_revisions_plan_number_uidx").on(
      table.dailyPlanId,
      table.revisionNumber,
    ),
  ],
);

// --- Relations ---

export const coursesRelations = relations(courses, ({ many }) => ({
  modules: many(courseModules),
  activities: many(scheduledActivities),
  sessions: many(studySessions),
  goals: many(learningGoals),
}));

export const courseModulesRelations = relations(
  courseModules,
  ({ one, many }) => ({
    course: one(courses, {
      fields: [courseModules.courseId],
      references: [courses.id],
    }),
    activities: many(scheduledActivities),
  }),
);

export const dailyPlansRelations = relations(dailyPlans, ({ many }) => ({
  activities: many(scheduledActivities),
  breaks: many(breakRequests),
  revisions: many(scheduleRevisions),
}));

export const scheduledActivitiesRelations = relations(
  scheduledActivities,
  ({ one, many }) => ({
    dailyPlan: one(dailyPlans, {
      fields: [scheduledActivities.dailyPlanId],
      references: [dailyPlans.id],
    }),
    course: one(courses, {
      fields: [scheduledActivities.courseId],
      references: [courses.id],
    }),
    module: one(courseModules, {
      fields: [scheduledActivities.moduleId],
      references: [courseModules.id],
    }),
    sessions: many(studySessions),
  }),
);

export const studySessionsRelations = relations(studySessions, ({ one }) => ({
  scheduledActivity: one(scheduledActivities, {
    fields: [studySessions.scheduledActivityId],
    references: [scheduledActivities.id],
  }),
  course: one(courses, {
    fields: [studySessions.courseId],
    references: [courses.id],
  }),
}));

export const breakRequestsRelations = relations(breakRequests, ({ one }) => ({
  dailyPlan: one(dailyPlans, {
    fields: [breakRequests.dailyPlanId],
    references: [dailyPlans.id],
  }),
}));

export const learningGoalsRelations = relations(learningGoals, ({ one }) => ({
  course: one(courses, {
    fields: [learningGoals.courseId],
    references: [courses.id],
  }),
}));

export const scheduleRevisionsRelations = relations(
  scheduleRevisions,
  ({ one }) => ({
    dailyPlan: one(dailyPlans, {
      fields: [scheduleRevisions.dailyPlanId],
      references: [dailyPlans.id],
    }),
  }),
);

export const goalPeriodTypeEnum = pgEnum("goal_period_type", [
  "daily",
  "weekly",
  "monthly",
  "custom",
]);

export interface ExpoReceiptRef {
  receiptId: string;
  subscriptionId: string;
}

export const pushChannelEnum = pgEnum("push_channel", ["web_push", "expo"]);

export const notificationTypeEnum = pgEnum("notification_type", [
  "study_block_reminder",
  "break_ending",
  "daily_digest",
  "goal_reminder",
  "custom",
]);

export const scheduledNotificationStatusEnum = pgEnum(
  "scheduled_notification_status",
  ["pending", "processing", "sent", "failed", "cancelled"],
);

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    channel: pushChannelEnum("channel").notNull(),
    platform: text("platform").notNull(), // "web" | "ios" | "android"
    // web_push: subscription.endpoint | expo: ExponentPushToken[...]
    target: text("target").notNull().unique(),
    // Required for web_push, null for expo
    p256dh: text("p256dh"),
    auth: text("auth"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("push_subscriptions_channel_idx").on(table.channel)],
);

export const scheduledNotifications = pgTable(
  "scheduled_notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    type: notificationTypeEnum("type").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    targetUrl: text("target_url").notNull().default("/dashboard"),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }).notNull(),
    status: scheduledNotificationStatusEnum("status")
      .notNull()
      .default("pending"),
    // Prevents duplicate alerts when daily plans are regenerated or crons overlap
    dedupeKey: text("dedupe_key").notNull().unique(),
    attempts: integer("attempts").notNull().default(0),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    lastError: text("last_error"),
    // Tracks Expo ticket receipt IDs so dead tokens are pruned on subsequent runs
    expoReceiptRefs: jsonb("expo_receipt_refs").$type<ExpoReceiptRef[]>(),
    receiptsCheckedAt: timestamp("receipts_checked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("scheduled_notifications_due_idx").on(
      table.status,
      table.scheduledFor,
    ),
    index("scheduled_notifications_receipts_idx").on(
      table.status,
      table.receiptsCheckedAt,
    ),
  ],
);
