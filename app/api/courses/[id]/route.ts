import { asc, eq } from "drizzle-orm";
import { connection, NextResponse } from "next/server";
import { db } from "@/db";
import { courseModules, courses } from "@/db/schema";
import {
  updateCourseSchema,
  uuidSchema,
  zodErrorMessage,
} from "@/lib/validators";

type RouteContext = { params: Promise<{ id: string }> };

export const GET = async (_req: Request, context: RouteContext) => {
  await connection();
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid course ID." }, { status: 400 });
  }

  const [course] = await db
    .select()
    .from(courses)
    .where(eq(courses.id, id))
    .limit(1);

  if (!course) {
    return NextResponse.json({ error: "Course not found." }, { status: 404 });
  }

  const modules = await db
    .select()
    .from(courseModules)
    .where(eq(courseModules.courseId, id))
    .orderBy(asc(courseModules.orderIndex), asc(courseModules.title));

  return NextResponse.json({ course, modules });
};

export const PATCH = async (req: Request, context: RouteContext) => {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid course ID." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = updateCourseSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: zodErrorMessage(parsed.error) },
      { status: 400 },
    );
  }

  if (Object.keys(parsed.data).length === 0) {
    return NextResponse.json(
      { error: "No fields provided to update." },
      { status: 400 },
    );
  }

  const [updated] = await db
    .update(courses)
    .set({
      ...parsed.data,
      updatedAt: new Date(),
    })
    .where(eq(courses.id, id))
    .returning();

  if (!updated) {
    return NextResponse.json({ error: "Course not found." }, { status: 404 });
  }

  return NextResponse.json({ course: updated });
};

export const DELETE = async (_req: Request, context: RouteContext) => {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid course ID." }, { status: 400 });
  }

  const [deleted] = await db
    .delete(courses)
    .where(eq(courses.id, id))
    .returning({ id: courses.id });

  if (!deleted) {
    return NextResponse.json({ error: "Course not found." }, { status: 404 });
  }

  return NextResponse.json({ deletedId: deleted.id });
};
