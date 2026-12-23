# StudyPilot

A full-stack personal study planning, time tracking, and analytics web application built with **Next.js (App Router)**, **TypeScript**, **Neon PostgreSQL**, and **Drizzle ORM**.

StudyPilot turns a backlog of courses and modules into realistic daily schedules, keeps session timers accurate across devices using server timestamps, dynamically recalculates schedules around mid-day breaks, and tracks planned-vs-actual adherence against live learning goals.

---

## Features

- **Dashboard Overview (`/dashboard`)** — Today's study progress vs. daily target, live ticking active-session banner, block schedule summary, active course completion bars, study streak, weekly bar chart, and top active goals.
- **Learning Catalog (`/learning`)** — Create, edit, archive, and organize courses and ordered modules (`order_index`) with priorities, deadlines, estimated durations, and status tracking.
- **Intelligent Daily Planner (`/planner`)** — Generates daily study blocks inside your preferred window using a decoupled scheduling engine that ranks work by priority, deadline urgency, postponed count, and module `order_index`, automatically inserting short breaks and deferring overflow past `windowEnd`.
- **Server-Timestamped Study Timer (`/tracker`)** — Start, pause, resume, and stop sessions without timer drift across tab switches, reloads, or devices (`accumulated_seconds` + `last_resumed_at` server math).
- **Dynamic Break Rescheduling (`/breaks`)** — Request breaks overlapping scheduled work; the engine preserves locked/completed blocks, repacks affected pending items into remaining free slots, and defers overflow atomically on approval.
- **Analytics & Learning Goals (`/analytics`, `/goals`)** — Daily, weekly, and monthly planned-vs-actual charts, course share donut chart, activity-type breakdown, streak tracking, and `daily`, `weekly`, and `course_milestone` goal tracking synced directly from completed sessions.
- **Preferences (`/settings`)** — Database-backed singleton settings for IANA timezone (with browser auto-detect), preferred study window, daily target, focus block length, and default short break duration.

---

## Tech Stack

| Layer             | Technology                                                                    |
| ----------------- | ----------------------------------------------------------------------------- |
| Framework         | Next.js 16.5.3 (App Router, Turbopack, Cache Components, Partial Prefetching) |
| Language          | TypeScript (strict mode)                                                      |
| Styling & UI      | Tailwind CSS v4, shadcn/ui, Lucide icons                                      |
| HTTP & Validation | Axios (`src/lib/api.ts`), Zod (`src/lib/validators.ts`)                       |
| Charts            | Recharts                                                                      |
| Database & ORM    | Neon Serverless PostgreSQL, Drizzle ORM, `drizzle-kit`                        |
| Testing           | Node.js built-in test runner (`node:test` + `node:assert/strict`)             |
| Deployment        | Vercel + Neon                                                                 |

---

## Architecture

Domain logic is kept pure and decoupled from Next.js components and database queries so core math can be unit tested directly and reused across routes:

- **`src/lib/scheduler/engine.ts`** — Pure interval arithmetic, priority scoring, `generateDailySchedule` (Phase 3), and `recalculateForBreak` (Phase 4).
- **`src/lib/timer.ts`** — Pure server-timestamp elapsed calculation (`computeElapsedSeconds`) and strict state-transition patch builders (`buildPausePatch`, `buildResumePatch`, `buildStopPatch`).
- **`src/lib/analytics-math.ts`** — Timezone-aware date bucketing, Mon–Sun weekly bounds, streak calculation, planned-vs-actual aggregation, and goal progress math.
- **`src/lib/api.ts`** — Centralized Axios instance (`baseURL: "/api"`) and `getApiErrorMessage` error parser.
- **`src/components/confirm-dialog.tsx`** — Custom `ConfirmDialog` and `AlertModal` components replacing native browser `alert()` / `confirm()` dialogs.

### Application Routes

| Route        | Purpose                                                               |
| ------------ | --------------------------------------------------------------------- |
| `/`          | Redirects (`307`) to `/dashboard` via `next.config.ts`                |
| `/dashboard` | Live daily summary, active timer banner, weekly trend, courses, goals |
| `/learning`  | Courses and ordered module management                                 |
| `/planner`   | Daily schedule generation and block management                        |
| `/tracker`   | Live session timer and history                                        |
| `/breaks`    | Break requests and reschedule preview/approval                        |
| `/analytics` | Daily/weekly/monthly planned-vs-actual charts & streaks               |
| `/goals`     | Learning goal creation, editing, and status lifecycle                 |
| `/settings`  | IANA timezone, study hours, and focus/break defaults                  |

### Project Structure

```text
src/
├── app/
│   ├── (main)/
│   │   ├── analytics/page.tsx
│   │   ├── breaks/page.tsx
│   │   ├── dashboard/page.tsx
│   │   ├── goals/page.tsx
│   │   ├── learning/page.tsx
│   │   ├── planner/page.tsx
│   │   ├── settings/page.tsx
│   │   ├── tracker/page.tsx
│   │   └── error.tsx
│   ├── api/
│   │   ├── analytics/route.ts
│   │   ├── breaks/
│   │   ├── courses/
│   │   ├── dashboard/route.ts
│   │   ├── goals/
│   │   ├── planner/
│   │   ├── sessions/
│   │   └── settings/route.ts
│   └── not-found.tsx
├── components/
│   ├── analytics/
│   ├── dashboard/
│   ├── goals/
│   ├── settings/
│   ├── tracker/
│   ├── ui/
│   └── confirm-dialog.tsx
├── db/
│   ├── index.ts
│   └── schema.ts
└── lib/
    ├── scheduler/engine.ts
    ├── analytics-math.ts
    ├── analytics.ts
    ├── api.ts
    ├── breaks.ts
    ├── dashboard.ts
    ├── format.ts
    ├── goals.ts
    ├── planner.ts
    ├── sessions.ts
    ├── settings.ts
    ├── timer.ts
    ├── timezone.ts
    └── validators.ts
tests/
├── analytics.test.ts
├── scheduler.test.ts
└── timer.test.ts
```

---

## Database Schema

Managed with Drizzle ORM (`src/db/schema.ts`) on Neon PostgreSQL:

| Table                  | Role                                                                                                                                                                                                             |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `courses`              | Courses with platform, category, priority, deadline (`date`), estimated duration, and status (`active`, `paused`, `completed`, `archived`)                                                                       |
| `course_modules`       | Ordered learning units (`order_index`) linked to a course with estimated duration, `postponed_count`, and status (`not_started`, `in_progress`, `completed`)                                                     |
| `daily_plans`          | One plan per `plan_date` storing available window, target duration, timezone, and status                                                                                                                         |
| `scheduled_activities` | Individual study or break blocks tied to a `daily_plan`, with optional course/module links, priority, `postponed_count`, `is_manual`, and status (`pending`, `in_progress`, `completed`, `skipped`, `postponed`) |
| `study_sessions`       | Persisted timer sessions tracking `started_at`, `last_resumed_at`, `ended_at`, `accumulated_seconds`, `duration_seconds`, and status (`running`, `paused`, `completed`, `cancelled`)                             |
| `break_requests`       | Break intervals tied to a `daily_plan` with reason and approval status (`pending`, `approved`, `active`, `completed`, `cancelled`)                                                                               |
| `learning_goals`       | `daily`, `weekly`, or `course_milestone` duration targets with `start_date`, `end_date`, optional `course_id`, `title`, and status (`active`, `achieved`, `missed`, `cancelled`)                                 |
| `app_settings`         | Singleton (`id = 1`) holding default timezone, preferred study window, daily target, focus block length, and break duration                                                                                      |

---

## Getting Started

### Prerequisites

- Node.js 20+
- A [Neon](https://neon.tech) PostgreSQL database (or local PostgreSQL instance)

### Local Setup

1. Clone the repository and install dependencies:

   ```bash
   git clone [https://github.com/Em-myy/study-pilot.git](https://github.com/Em-myy/study-pilot.git)
   cd study-pilot
   npm install
   ```

2. Create `.env.local` in the project root:

   ```env
   DATABASE_URL="postgresql://<user>:<password>@<host>/<db>?sslmode=require"
   ```

3. Push the Drizzle schema to PostgreSQL:

   ```bash
   npx drizzle-kit push
   ```

4. Start the development server:
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) (redirects to `/dashboard`).

---

## Verification & Testing

```bash
npx tsc --noEmit   # Strict TypeScript check
npm test           # Unit tests (scheduler, timer, analytics math)
npm run lint       # ESLint check
npm run build      # Production build (Next.js Cache Components)
npm run start      # Serve production build locally
```

---

## Deployment (Vercel + Neon)

1. Push the repository to GitHub and import it into **Vercel**.
2. Add the environment variable `DATABASE_URL` using your **Neon pooled connection string** (`-pooler` hostname with `?sslmode=require`).
3. Ensure `npx drizzle-kit push` has been run against your production Neon branch.
4. Keep the `/` to `/dashboard` redirect in `next.config.ts` (rather than throwing `redirect()` in a root `page.tsx`) so Next.js Cache Components prerender cleanly.
5. Trigger a Vercel deployment and verify `/dashboard`, `/planner`, `/tracker`, `/breaks`, `/analytics`, `/goals`, and `/settings`.
