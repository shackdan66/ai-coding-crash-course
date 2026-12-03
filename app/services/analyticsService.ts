import {
  and,
  asc,
  avg,
  count,
  countDistinct,
  eq,
  exists,
  gte,
  inArray,
  max,
  min,
  ne,
  or,
  sql,
  sum,
} from "drizzle-orm";
import { db } from "~/db";
import {
  CourseStatus,
  LessonProgressStatus,
  coupons,
  courseRatings,
  courses,
  enrollments,
  lessonProgress,
  lessons,
  modules,
  purchases,
  quizAttempts,
  quizzes,
  users,
} from "~/db/schema";
import { getUnansweredQuestions } from "./commentService";
import { getPeriodStart, type AnalyticsPeriod } from "~/lib/analytics-period";

// ─── Analytics Service ───
// Course performance as totals and averages, never named students.
//
// A period selects students by when they enrolled, then counts everything they
// have done since. Sales use the purchase date instead, and unanswered
// questions are always current.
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
  const lessonResults = getLessonResults(courseIds, students, period);
  const sales = getSales(courseIds, period);
  const ratings = getRatings(courseIds, period);
  const unanswered = getUnansweredCounts(instructorId);

  const summaries = visibleCourses
    .map((course) => {
      const courseLessons = lessonResults.filter(
        (lesson) => lesson.courseId === course.id
      );
      const progress = summarizeProgress(
        students.filter((s) => s.courseId === course.id),
        courseLessons.length
      );

      return {
        ...course,
        ...progress,
        weakLessonCount: countWeakLessons(progress.studentCount, courseLessons),
        ...(sales.get(course.id) ?? NO_SALES),
        ...(ratings.get(course.id) ?? NO_RATINGS),
        unansweredCount: unanswered.get(course.id) ?? 0,
      };
    })
    .sort(
      (a, b) =>
        b.studentCount - a.studentCount || a.title.localeCompare(b.title)
    );

  return {
    totalStudents: new Set(students.map((s) => s.userId)).size,
    salesTotal: summaries.reduce((total, c) => total + c.salesTotal, 0),
    purchaseCount: summaries.reduce((total, c) => total + c.purchaseCount, 0),
    seatCount: summaries.reduce((total, c) => total + c.seatCount, 0),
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
    .select({
      id: courses.id,
      title: courses.title,
      status: courses.status,
      instructorId: courses.instructorId,
    })
    .from(courses)
    .where(eq(courses.id, courseId))
    .get();

  if (!course) return null;

  const { instructorId, ...details } = course;

  const students = getStudents([courseId], period);
  const courseLessons = getLessonResults([courseId], students, period);

  return {
    ...details,
    ...summarizeProgress(students, courseLessons.length),
    weakLessonCount: countWeakLessons(students.length, courseLessons),
    ...(getSales([courseId], period).get(courseId) ?? NO_SALES),
    ...(getRatings([courseId], period).get(courseId) ?? NO_RATINGS),
    unansweredCount: getUnansweredCounts(instructorId).get(courseId) ?? 0,
    biggestDrops: courseLessons
      .filter((lesson) => lesson.isWeak)
      .sort((a, b) => b.drop - a.drop)
      .slice(0, 3),
    lessons: courseLessons,
    quizzes: getQuizResults(courseId, courseLessons, period),
  };
}

const NO_SALES = { salesTotal: 0, purchaseCount: 0, seatCount: 0 };

/**
 * Amounts paid (in cents), purchases, and team seats sold, by course. A team
 * purchase is one purchase; its seats are the coupons created for it. Seats are
 * counted separately so they don't multiply the amounts paid.
 */
function getSales(courseIds: number[], period: AnalyticsPeriod) {
  const start = getPeriodStart(period);
  const inPeriod = and(
    inArray(purchases.courseId, courseIds),
    start === null ? undefined : gte(purchases.createdAt, start)
  );

  const totals = db
    .select({
      courseId: purchases.courseId,
      salesTotal: sum(purchases.amountPaid).mapWith(Number),
      purchaseCount: count(),
    })
    .from(purchases)
    .where(inPeriod)
    .groupBy(purchases.courseId)
    .all();

  const seats = db
    .select({ courseId: purchases.courseId, seatCount: count() })
    .from(coupons)
    .innerJoin(purchases, eq(coupons.purchaseId, purchases.id))
    .where(inPeriod)
    .groupBy(purchases.courseId)
    .all();
  const seatCounts = new Map(seats.map((row) => [row.courseId, row.seatCount]));

  return new Map(
    totals.map(({ courseId, salesTotal, purchaseCount }) => [
      courseId,
      { salesTotal, purchaseCount, seatCount: seatCounts.get(courseId) ?? 0 },
    ])
  );
}

const NO_RATINGS = { averageRating: null, ratingCount: 0 };

/** Selected students' ratings, averaged to one decimal place, by course. */
function getRatings(courseIds: number[], period: AnalyticsPeriod) {
  const selected = selectStudents(courseIds, period);

  const rows = db
    .select({
      courseId: selected.courseId,
      average: avg(courseRatings.rating).mapWith(Number),
      ratingCount: count(),
    })
    .from(selected)
    .innerJoin(
      courseRatings,
      and(
        eq(courseRatings.courseId, selected.courseId),
        eq(courseRatings.userId, selected.userId)
      )
    )
    .groupBy(selected.courseId)
    .all();

  return new Map(
    rows.map(({ courseId, average, ratingCount }) => [
      courseId,
      { averageRating: Math.round(average * 10) / 10, ratingCount },
    ])
  );
}

/** Uses the Questions page's own rule, so the two always agree. */
function getUnansweredCounts(instructorId: number | null) {
  const counts = new Map<number, number>();
  for (const { courseId } of getUnansweredQuestions(instructorId)) {
    counts.set(courseId, (counts.get(courseId) ?? 0) + 1);
  }
  return counts;
}

/**
 * Each quiz in course order, counting every selected student who tried it once:
 * by their best score, and as passed if any attempt was recorded as passed.
 */
function getQuizResults(
  courseId: number,
  courseLessons: { id: number; title: string }[],
  period: AnalyticsPeriod
) {
  const selected = selectStudents([courseId], period);
  const courseQuizzes = db
    .select({
      id: quizzes.id,
      title: quizzes.title,
      lessonId: quizzes.lessonId,
    })
    .from(quizzes)
    .innerJoin(lessons, eq(quizzes.lessonId, lessons.id))
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(eq(modules.courseId, courseId))
    .orderBy(asc(quizzes.id))
    .all();

  const results = db
    .select({
      quizId: quizAttempts.quizId,
      bestScore: max(quizAttempts.score).mapWith(Number),
      hasPassed: max(quizAttempts.passed).mapWith(Boolean),
    })
    .from(quizAttempts)
    .innerJoin(selected, eq(selected.userId, quizAttempts.userId))
    .where(
      inArray(
        quizAttempts.quizId,
        courseQuizzes.map((quiz) => quiz.id)
      )
    )
    .groupBy(quizAttempts.quizId, quizAttempts.userId)
    .all();

  return courseLessons.flatMap((lesson) =>
    courseQuizzes
      .filter((quiz) => quiz.lessonId === lesson.id)
      .map(({ id, title }) => {
        const students = results.filter((result) => result.quizId === id);
        const triedCount = students.length;
        const passedCount = students.filter((s) => s.hasPassed).length;
        const bestScores = students.reduce((total, s) => total + s.bestScore, 0);

        return {
          id,
          title,
          lessonTitle: lesson.title,
          triedCount,
          passedCount,
          averageBestScore:
            triedCount === 0 ? null : toPercent(bestScores, triedCount),
          passRate: triedCount === 0 ? null : toPercent(passedCount, triedCount),
        };
      })
  );
}

// With fewer students, one person can swing a percentage too far.
const MIN_STUDENTS_TO_FLAG = 10;
const WEAK_LESSON_DROP_POINTS = 20;

/** Null when there are too few students, or no lessons, to tell. */
function countWeakLessons(
  studentCount: number,
  courseLessons: { isWeak: boolean }[]
) {
  if (studentCount < MIN_STUDENTS_TO_FLAG || courseLessons.length === 0) {
    return null;
  }
  return courseLessons.filter((lesson) => lesson.isWeak).length;
}

/**
 * Every lesson of the given courses, in course order, with how many selected
 * students opened and completed it. A lesson is weak when its completion rate
 * is at least 20 points below the lesson before it.
 */
function getLessonResults(
  courseIds: number[],
  students: { courseId: number }[],
  period: AnalyticsPeriod
) {
  const courseLessons = getLessons(courseIds);
  const counts = getLessonProgressCounts(courseIds, period);
  const completedBy = (lessonId: number) =>
    counts.get(lessonId)?.completedCount ?? 0;

  return courseLessons.map((lesson, index) => {
    const studentCount = students.filter(
      (s) => s.courseId === lesson.courseId
    ).length;
    const openedCount = counts.get(lesson.id)?.openedCount ?? 0;
    const completedCount = completedBy(lesson.id);
    const previous = courseLessons[index - 1];
    const drop =
      previous?.courseId === lesson.courseId
        ? completedBy(previous.id) - completedCount
        : 0;
    const percentOfStudents = (part: number) =>
      studentCount === 0 ? null : toPercent(part, studentCount);

    return {
      ...lesson,
      openedCount,
      openedPercent: percentOfStudents(openedCount),
      completedCount,
      completedPercent: percentOfStudents(completedCount),
      /** How many fewer students completed this than the lesson before it. */
      drop,
      dropPoints: studentCount === 0 ? 0 : Math.round((drop / studentCount) * 100),
      // Whole numbers, so a drop of exactly 20 points is never missed.
      isWeak:
        studentCount >= MIN_STUDENTS_TO_FLAG &&
        drop * 100 >= WEAK_LESSON_DROP_POINTS * studentCount,
    };
  });
}

/** Lessons by course, then module position, then lesson position. */
function getLessons(courseIds: number[]) {
  return db
    .select({
      id: lessons.id,
      courseId: modules.courseId,
      title: lessons.title,
      moduleTitle: modules.title,
    })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(inArray(modules.courseId, courseIds))
    .orderBy(
      asc(modules.courseId),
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
function getLessonProgressCounts(
  courseIds: number[],
  period: AnalyticsPeriod
) {
  const selected = selectStudents(courseIds, period);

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

/** Instructors with at least one visible course, by name. */
export function getAnalyticsInstructors() {
  const ids = db
    .select({ id: courses.instructorId })
    .from(courses)
    .where(isVisible())
    .all()
    .map((course) => course.id);

  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, ids))
    .orderBy(asc(users.name), asc(users.id))
    .all();
}

/**
 * Whose courses to show, from the URL's instructor filter. Instructors always
 * get their own. Admins get the chosen instructor, or null for everyone.
 */
export function resolveInstructorFilter(
  userId: number,
  isAdmin: boolean,
  filter: string | null
): number | null {
  if (!isAdmin) return userId;
  return (
    getAnalyticsInstructors().find(({ id }) => String(id) === filter)?.id ??
    null
  );
}

/** Published and archived courses, plus drafts with an enrollment or purchase. */
function isVisible() {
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

  return or(ne(courses.status, CourseStatus.Draft), hasEnrollment, hasPurchase);
}

/** Pass null for instructorId to span every course (admins). */
function getVisibleCourses(instructorId: number | null) {
  return db
    .select({ id: courses.id, title: courses.title, status: courses.status })
    .from(courses)
    .where(
      and(
        instructorId === null
          ? undefined
          : eq(courses.instructorId, instructorId),
        isVisible()
      )
    )
    .all();
}
