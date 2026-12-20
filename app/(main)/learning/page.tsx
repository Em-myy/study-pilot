import { CourseManager } from "@/components/courses/course-manager";
import { db } from "@/db";
import { courseModules, courses } from "@/db/schema";
import { desc, inArray } from "drizzle-orm";
import { connection } from "next/server";
import { Suspense } from "react";

const LearningContent = async () => {
  await connection();
  const courseRows = await db
    .select()
    .from(courses)
    .orderBy(desc(courses.createdAt));

  const moduleRows =
    courseRows.length > 0
      ? await db
          .select({
            courseId: courseModules.courseId,
            status: courseModules.status,
          })
          .from(courseModules)
          .where(
            inArray(
              courseModules.courseId,
              courseRows.map((c) => c.id),
            ),
          )
      : [];

  const initialCourses = courseRows.map((c) => {
    const mods = moduleRows.filter((m) => m.courseId === c.id);
    return {
      id: c.id,
      name: c.name,
      platform: c.platform,
      description: c.description,
      priority: c.priority,
      deadline: c.deadline,
      estimatedDuration: c.estimatedDuration,
      status: c.status,
      moduleCount: mods.length,
      completedModules: mods.filter((m) => m.status === "completed").length,
    };
  });

  return <CourseManager initialCourses={initialCourses} />;
};

const LearningPage = () => {
  return (
    <Suspense
      fallback={<div className="h-64 animate-pulse rounded-xl bg-muted" />}
    >
      <LearningContent />
    </Suspense>
  );
};

export default LearningPage;
