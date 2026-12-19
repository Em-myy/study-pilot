import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { courseModules } from "@/db/schema";
import {
  updateModuleSchema,
  uuidSchema,
  zodErrorMessage,
} from "@/lib/validators";

type RouteContext = { params: Promise<{ id: string }> };

export const PATCH = async (req: Request, context: RouteContext) => {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid module ID." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = updateModuleSchema.safeParse(body);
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

  const patch: Partial<typeof courseModules.$inferInsert> = { ...parsed.data };

  // Only update completedAt when status explicitly changes
  if (parsed.data.status !== undefined) {
    patch.completedAt = parsed.data.status === "completed" ? new Date() : null;
  }

  const [updated] = await db
    .update(courseModules)
    .set(patch)
    .where(eq(courseModules.id, id))
    .returning();

  if (!updated) {
    return NextResponse.json({ error: "Module not found." }, { status: 404 });
  }

  return NextResponse.json({ module: updated });
};

export const DELETE = async (_req: Request, context: RouteContext) => {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid module ID." }, { status: 400 });
  }

  const [deleted] = await db
    .delete(courseModules)
    .where(eq(courseModules.id, id))
    .returning({ id: courseModules.id });

  if (!deleted) {
    return NextResponse.json({ error: "Module not found." }, { status: 404 });
  }

  return NextResponse.json({ deletedId: deleted.id });
};
