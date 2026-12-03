import { and, countDistinct, eq, exists, inArray, ne, or } from "drizzle-orm";
import { db } from "~/db";
import {
  CourseStatus,
  LessonProgressStatus,
  courses,
  enrollments,
  lessonProgress,
  lessons,
  modules,
  purchases,
} from "~/db/schema";

// ─── Analytics Service ───
// Course performance as totals and averages, never named students.
// Uses positional parameters (project convention).

/**
 * Every visible course, most students first. Pass null for instructorId to
 * span every course (admins).
 */
export function getAnalyticsSummary(instructorId: number | null) {
  const visibleCourses = getVisibleCourses(instructorId);
  const courseIds = visibleCourses.map((course) => course.id);
  const students = getStudents(courseIds);
  const lessonCounts = getLessonCounts(courseIds);

  const summaries = visibleCourses
    .map((course) => ({
      ...course,
      ...summarizeProgress(
        students.filter((s) => s.courseId === course.id),
        lessonCounts.get(course.id) ?? 0
      ),
    }))
    .sort(
      (a, b) =>
        b.studentCount - a.studentCount || a.title.localeCompare(b.title)
    );

  return {
    totalStudents: new Set(students.map((s) => s.userId)).size,
    courses: summaries,
  };
}

/**
 * Finished means every current lesson is completed. The enrollment's
 * completedAt is not used, because the app never sets it. Values are null when
 * there are no students or no lessons to measure.
 */
function summarizeProgress(
  students: { completedLessons: number }[],
  lessonCount: number
) {
  const studentCount = students.length;

  if (studentCount === 0 || lessonCount === 0) {
    return {
      studentCount,
      finishedCount: null,
      finishedPercent: null,
      averageProgress: null,
    };
  }

  const finishedCount = students.filter(
    (s) => s.completedLessons === lessonCount
  ).length;
  const completedLessons = students.reduce(
    (sum, s) => sum + s.completedLessons,
    0
  );

  return {
    studentCount,
    finishedCount,
    finishedPercent: toPercent(finishedCount, studentCount),
    averageProgress: toPercent(completedLessons, studentCount * lessonCount),
  };
}

/** A whole percentage that only reaches 100 when nothing is left to do. */
function toPercent(part: number, whole: number) {
  const percent = Math.round((part / whole) * 100);
  return part < whole ? Math.min(percent, 99) : percent;
}

/**
 * One row per student per course, with how many of its current lessons they
 * have completed. The course's owner is not a student. Counting distinct
 * lessons keeps duplicate enrollment and progress rows from inflating results.
 */
function getStudents(courseIds: number[]) {
  return db
    .select({
      courseId: enrollments.courseId,
      userId: enrollments.userId,
      completedLessons: countDistinct(lessonProgress.lessonId),
    })
    .from(enrollments)
    .innerJoin(courses, eq(enrollments.courseId, courses.id))
    .leftJoin(modules, eq(modules.courseId, courses.id))
    .leftJoin(lessons, eq(lessons.moduleId, modules.id))
    .leftJoin(
      lessonProgress,
      and(
        eq(lessonProgress.lessonId, lessons.id),
        eq(lessonProgress.userId, enrollments.userId),
        eq(lessonProgress.status, LessonProgressStatus.Completed)
      )
    )
    .where(
      and(
        inArray(enrollments.courseId, courseIds),
        ne(enrollments.userId, courses.instructorId)
      )
    )
    .groupBy(enrollments.courseId, enrollments.userId)
    .all();
}

function getLessonCounts(courseIds: number[]) {
  const rows = db
    .select({ courseId: modules.courseId, total: countDistinct(lessons.id) })
    .from(modules)
    .innerJoin(lessons, eq(lessons.moduleId, modules.id))
    .where(inArray(modules.courseId, courseIds))
    .groupBy(modules.courseId)
    .all();

  return new Map(rows.map((row) => [row.courseId, row.total]));
}

/**
 * Published and archived courses, plus drafts that have an enrollment or a
 * purchase. Pass null for instructorId to span every course (admins).
 */
function getVisibleCourses(instructorId: number | null) {
  const hasEnrollment = exists(
    db
      .select({ id: enrollments.id })
      .from(enrollments)
      .where(eq(enrollments.courseId, courses.id))
  );
  const hasPurchase = exists(
    db
      .select({ id: purchases.id })
      .from(purchases)
      .where(eq(purchases.courseId, courses.id))
  );

  return db
    .select({ id: courses.id, title: courses.title, status: courses.status })
    .from(courses)
    .where(
      and(
        instructorId === null
          ? undefined
          : eq(courses.instructorId, instructorId),
        or(ne(courses.status, CourseStatus.Draft), hasEnrollment, hasPurchase)
      )
    )
    .all();
}
