import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { courseModules, courses } from "@/db/schema";
import { createModuleSchema, zodErrorMessage } from "@/lib/validators";

export const POST = async (req: Request) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = createModuleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: zodErrorMessage(parsed.error) },
      { status: 400 },
    );
  }

  const [parent] = await db
    .select({ id: courses.id })
    .from(courses)
    .where(eq(courses.id, parsed.data.courseId))
    .limit(1);

  if (!parent) {
    return NextResponse.json({ error: "Course not found." }, { status: 404 });
  }

  const [created] = await db
    .insert(courseModules)
    .values({
      courseId: parsed.data.courseId,
      title: parsed.data.title,
      description: parsed.data.description || null,
      orderIndex: parsed.data.orderIndex,
      estimatedDuration: parsed.data.estimatedDuration,
      status: parsed.data.status,
      completedAt: parsed.data.status === "completed" ? new Date() : null,
    })
    .returning();

  return NextResponse.json({ module: created }, { status: 201 });
};
