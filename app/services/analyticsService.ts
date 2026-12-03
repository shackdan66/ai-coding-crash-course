import {
  and,
  asc,
  countDistinct,
  eq,
  exists,
  gte,
  inArray,
  min,
  ne,
  or,
  sql,
} from "drizzle-orm";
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
import { getPeriodStart, type AnalyticsPeriod } from "~/lib/analytics-period";

// ─── Analytics Service ───
// Course performance as totals and averages, never named students.
//
// A period selects students by when they enrolled, then counts everything they
// have done since.
// Uses positional parameters (project convention).

/**
 * Every visible course, most students first. Pass null for instructorId to
 * span every course (admins).
 */
export function getAnalyticsSummary(
  instructorId: number | null,
  period: AnalyticsPeriod = "all"
) {
  const visibleCourses = getVisibleCourses(instructorId);
  const courseIds = visibleCourses.map((course) => course.id);
  const students = getStudents(courseIds, period);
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
 * One course's progress, with every lesson in course order. Returns null when
 * the course does not exist.
 */
export function getCourseAnalytics(
  courseId: number,
  period: AnalyticsPeriod = "all"
) {
  const course = db
    .select({ id: courses.id, title: courses.title, status: courses.status })
    .from(courses)
    .where(eq(courses.id, courseId))
    .get();

  if (!course) return null;

  const courseLessons = getLessons(courseId);
  const progress = summarizeProgress(
    getStudents([courseId], period),
    courseLessons.length
  );
  const counts = getLessonProgressCounts(courseId, period);

  return {
    ...course,
    ...progress,
    lessons: courseLessons.map((lesson) => {
      const { openedCount, completedCount } = counts.get(lesson.id) ?? {
        openedCount: 0,
        completedCount: 0,
      };
      const percentOfStudents = (part: number) =>
        progress.studentCount === 0
          ? null
          : toPercent(part, progress.studentCount);

      return {
        ...lesson,
        openedCount,
        openedPercent: percentOfStudents(openedCount),
        completedCount,
        completedPercent: percentOfStudents(completedCount),
      };
    }),
  };
}

/** A course's lessons, by module position and then lesson position. */
function getLessons(courseId: number) {
  return db
    .select({
      id: lessons.id,
      title: lessons.title,
      moduleTitle: modules.title,
    })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(eq(modules.courseId, courseId))
    .orderBy(
      asc(modules.position),
      asc(modules.id),
      asc(lessons.position),
      asc(lessons.id)
    )
    .all();
}

/**
 * How many students opened and completed each lesson, each counted once.
 * Opened means in progress or completed.
 */
function getLessonProgressCounts(courseId: number, period: AnalyticsPeriod) {
  const selected = selectStudents([courseId], period);

  const rows = db
    .select({
      lessonId: lessonProgress.lessonId,
      openedCount: countDistinct(lessonProgress.userId),
      completedCount: countDistinct(
        sql`case when ${lessonProgress.status} = ${LessonProgressStatus.Completed} then ${lessonProgress.userId} end`
      ),
    })
    .from(lessonProgress)
    .innerJoin(lessons, eq(lessonProgress.lessonId, lessons.id))
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .innerJoin(
      selected,
      and(
        eq(selected.courseId, modules.courseId),
        eq(selected.userId, lessonProgress.userId)
      )
    )
    .where(ne(lessonProgress.status, LessonProgressStatus.NotStarted))
    .groupBy(lessonProgress.lessonId)
    .all();

  return new Map(rows.map((row) => [row.lessonId, row]));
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
 * The students a period covers, as a subquery to join: one row per student per
 * course, dated by their earliest enrollment. The course's owner is not a
 * student.
 */
function selectStudents(courseIds: number[], period: AnalyticsPeriod) {
  const start = getPeriodStart(period);

  return db
    .select({ courseId: enrollments.courseId, userId: enrollments.userId })
    .from(enrollments)
    .innerJoin(courses, eq(enrollments.courseId, courses.id))
    .where(
      and(
        inArray(enrollments.courseId, courseIds),
        ne(enrollments.userId, courses.instructorId)
      )
    )
    .groupBy(enrollments.courseId, enrollments.userId)
    .having(start === null ? undefined : gte(min(enrollments.enrolledAt), start))
    .as("selected_students");
}

/**
 * The selected students, with how many of the course's current lessons each has
 * completed. Counting distinct lessons keeps duplicate progress rows from
 * inflating results.
 */
function getStudents(courseIds: number[], period: AnalyticsPeriod) {
  const selected = selectStudents(courseIds, period);

  return db
    .select({
      courseId: selected.courseId,
      userId: selected.userId,
      completedLessons: countDistinct(lessonProgress.lessonId),
    })
    .from(selected)
    .leftJoin(modules, eq(modules.courseId, selected.courseId))
    .leftJoin(lessons, eq(lessons.moduleId, modules.id))
    .leftJoin(
      lessonProgress,
      and(
        eq(lessonProgress.lessonId, lessons.id),
        eq(lessonProgress.userId, selected.userId),
        eq(lessonProgress.status, LessonProgressStatus.Completed)
      )
    )
    .groupBy(selected.courseId, selected.userId)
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
