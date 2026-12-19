import { desc, eq, inArray } from "drizzle-orm";
import { connection, NextResponse } from "next/server";
import { db } from "@/db";
import { courseModules, courses } from "@/db/schema";
import {
  courseStatusSchema,
  createCourseSchema,
  zodErrorMessage,
} from "@/lib/validators";

export const GET = async (req: Request) => {
  await connection();
  const { searchParams } = new URL(req.url);
  const statusParam = searchParams.get("status");

  let statusFilter = undefined;
  if (statusParam && statusParam !== "all") {
    const parsedStatus = courseStatusSchema.safeParse(statusParam);
    if (!parsedStatus.success) {
      return NextResponse.json(
        { error: "Invalid status filter." },
        { status: 400 },
      );
    }
    statusFilter = eq(courses.status, parsedStatus.data);
  }

  const courseRows = await db
    .select()
    .from(courses)
    .where(statusFilter)
    .orderBy(desc(courses.createdAt));

  if (courseRows.length === 0) {
    return NextResponse.json({ courses: [] });
  }

  const moduleRows = await db
    .select({
      courseId: courseModules.courseId,
      status: courseModules.status,
      estimatedDuration: courseModules.estimatedDuration,
    })
    .from(courseModules)
    .where(
      inArray(
        courseModules.courseId,
        courseRows.map((c) => c.id),
      ),
    );

  const stats = new Map<
    string,
    {
      total: number;
      completed: number;
      totalMinutes: number;
      completedMinutes: number;
    }
  >();

  for (const mod of moduleRows) {
    const current = stats.get(mod.courseId) ?? {
      total: 0,
      completed: 0,
      totalMinutes: 0,
      completedMinutes: 0,
    };
    current.total += 1;
    current.totalMinutes += mod.estimatedDuration;
    if (mod.status === "completed") {
      current.completed += 1;
      current.completedMinutes += mod.estimatedDuration;
    }
    stats.set(mod.courseId, current);
  }

  const enriched = courseRows.map((course) => {
    const s = stats.get(course.id) ?? {
      total: 0,
      completed: 0,
      totalMinutes: 0,
      completedMinutes: 0,
    };
    return {
      ...course,
      moduleCount: s.total,
      completedModules: s.completed,
      plannedMinutes: s.totalMinutes,
      completedMinutes: s.completedMinutes,
    };
  });

  return NextResponse.json({ courses: enriched });
};

export const POST = async (req: Request) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = createCourseSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: zodErrorMessage(parsed.error) },
      { status: 400 },
    );
  }

  const [created] = await db
    .insert(courses)
    .values({
      name: parsed.data.name,
      platform: parsed.data.platform,
      description: parsed.data.description || null,
      priority: parsed.data.priority,
      deadline: parsed.data.deadline || null,
      estimatedDuration: parsed.data.estimatedDuration,
      status: parsed.data.status,
    })
    .returning();

  return NextResponse.json({ course: created }, { status: 201 });
};
