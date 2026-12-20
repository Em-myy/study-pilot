import ModuleManager from "@/components/courses/module-manager";
import { db } from "@/db";
import { courseModules, courses } from "@/db/schema";
import { uuidSchema } from "@/lib/validators";
import { asc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

const CourseDetailContent = async ({
  params,
}: {
  params: Promise<{ id: string }>;
}) => {
  await connection();
  const { id } = await params;

  if (!uuidSchema.safeParse(id).success) {
    notFound();
  }

  const [course] = await db
    .select()
    .from(courses)
    .where(eq(courses.id, id))
    .limit(1);

  if (!course) {
    notFound();
  }

  const modules = await db
    .select({
      id: courseModules.id,
      title: courseModules.title,
      description: courseModules.description,
      orderIndex: courseModules.orderIndex,
      estimatedDuration: courseModules.estimatedDuration,
      status: courseModules.status,
    })
    .from(courseModules)
    .where(eq(courseModules.courseId, id))
    .orderBy(asc(courseModules.orderIndex), asc(courseModules.title));

  return (
    <ModuleManager
      course={{
        id: course.id,
        name: course.name,
        platform: course.platform,
        description: course.description,
        priority: course.priority,
        deadline: course.deadline,
        estimatedDuration: course.estimatedDuration,
        status: course.status,
      }}
      modules={modules}
    />
  );
};

const CourseDetailPage = ({ params }: { params: Promise<{ id: string }> }) => {
  return (
    <Suspense
      fallback={<div className="h-64 animate-pulse rounded-xl bg-muted" />}
    >
      <CourseDetailContent params={params} />
    </Suspense>
  );
};

export default CourseDetailPage;
