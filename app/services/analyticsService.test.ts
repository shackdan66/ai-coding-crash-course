import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

// Import after mock so the module picks up our test db
import {
  getAnalyticsInstructors,
  getAnalyticsSummary,
  getCourseAnalytics,
  resolveInstructorFilter,
} from "./analyticsService";

let nextId = 0;

function createUser(role = schema.UserRole.Student) {
  nextId++;
  return testDb
    .insert(schema.users)
    .values({ name: `User ${nextId}`, email: `u${nextId}@example.com`, role })
    .returning()
    .get();
}

function createCourse(
  title: string,
  instructorId = base.instructor.id,
  status = schema.CourseStatus.Published
) {
  nextId++;
  return testDb
    .insert(schema.courses)
    .values({
      title,
      slug: `course-${nextId}`,
      description: "A course",
      salesCopy: "Sales copy.",
      instructorId,
      categoryId: base.category.id,
      status,
    })
    .returning()
    .get();
}

function enroll(userId: number, courseId: number, enrolledAt?: string) {
  testDb
    .insert(schema.enrollments)
    .values({ userId, courseId, enrolledAt })
    .run();
}

function createLessons(courseId: number, howMany: number) {
  const mod = testDb
    .insert(schema.modules)
    .values({ courseId, title: "Module", position: 1 })
    .returning()
    .get();
  return Array.from({ length: howMany }, (_, i) =>
    testDb
      .insert(schema.lessons)
      .values({ moduleId: mod.id, title: `Lesson ${i + 1}`, position: i + 1 })
      .returning()
      .get()
  );
}

function setProgress(
  userId: number,
  lessonId: number,
  status = schema.LessonProgressStatus.Completed
) {
  testDb.insert(schema.lessonProgress).values({ userId, lessonId, status }).run();
}

function firstCourse() {
  return getAnalyticsSummary(base.instructor.id).courses[0];
}

function titles(instructorId: number | null) {
  return getAnalyticsSummary(instructorId).courses.map((c) => c.title);
}

describe("analyticsService", () => {
  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
  });

  describe("which courses are included", () => {
    it("shows instructors only the courses they own", () => {
      const other = createUser(schema.UserRole.Instructor);
      createCourse("Someone else's", other.id);

      expect(titles(base.instructor.id)).toEqual(["Test Course"]);
    });

    it("shows every course when there is no instructor limit", () => {
      const other = createUser(schema.UserRole.Instructor);
      createCourse("Someone else's", other.id);

      expect(titles(null).sort()).toEqual(["Someone else's", "Test Course"]);
    });

    it("includes archived courses and gives their status", () => {
      createCourse("Old", base.instructor.id, schema.CourseStatus.Archived);

      expect(
        getAnalyticsSummary(base.instructor.id).courses.find(
          (c) => c.title === "Old"
        )?.status
      ).toBe("archived");
    });

    it("includes a draft only if it has an enrollment or a purchase", () => {
      const draft = schema.CourseStatus.Draft;
      createCourse("Empty draft", base.instructor.id, draft);
      const enrolled = createCourse("Enrolled draft", base.instructor.id, draft);
      const bought = createCourse("Bought draft", base.instructor.id, draft);
      enroll(base.user.id, enrolled.id);
      testDb
        .insert(schema.purchases)
        .values({ userId: base.user.id, courseId: bought.id, amountPaid: 100 })
        .run();

      expect(titles(base.instructor.id).sort()).toEqual([
        "Bought draft",
        "Enrolled draft",
        "Test Course",
      ]);
    });

    it("returns nothing for an instructor with no courses", () => {
      const other = createUser(schema.UserRole.Instructor);

      expect(getAnalyticsSummary(other.id)).toEqual({
        totalStudents: 0,
        salesTotal: 0,
        purchaseCount: 0,
        seatCount: 0,
        courses: [],
      });
    });
  });

  describe("student counts", () => {
    it("counts each student once per course and once in the total", () => {
      const second = createCourse("Second");
      const friend = createUser();
      enroll(base.user.id, base.course.id);
      enroll(base.user.id, base.course.id);
      enroll(friend.id, base.course.id);
      enroll(base.user.id, second.id);

      const summary = getAnalyticsSummary(base.instructor.id);

      expect(summary.totalStudents).toBe(2);
      expect(
        summary.courses.map((c) => [c.title, c.studentCount])
      ).toEqual([
        ["Test Course", 2],
        ["Second", 1],
      ]);
    });

    it("leaves out the course owner", () => {
      enroll(base.instructor.id, base.course.id);

      const summary = getAnalyticsSummary(base.instructor.id);

      expect(summary.totalStudents).toBe(0);
      expect(summary.courses[0].studentCount).toBe(0);
    });

    it("counts an instructor taking someone else's course", () => {
      const other = createUser(schema.UserRole.Instructor);
      enroll(other.id, base.course.id);

      expect(getAnalyticsSummary(null).totalStudents).toBe(1);
    });

    it("leaves students of other instructors out of the total", () => {
      const other = createUser(schema.UserRole.Instructor);
      enroll(base.user.id, createCourse("Theirs", other.id).id);

      expect(getAnalyticsSummary(base.instructor.id).totalStudents).toBe(0);
    });

    it("puts the courses with the most students first", () => {
      const big = createCourse("A bigger course");
      enroll(base.user.id, big.id);
      enroll(createUser().id, big.id);
      enroll(base.user.id, base.course.id);
      createCourse("Empty");

      expect(titles(base.instructor.id)).toEqual([
        "A bigger course",
        "Test Course",
        "Empty",
      ]);
    });
  });

  describe("progress", () => {
    it("averages progress across students and counts those who finished", () => {
      const lessons = createLessons(base.course.id, 4);
      const halfway = createUser();
      const notStarted = createUser();
      for (const u of [base.user, halfway, notStarted]) {
        enroll(u.id, base.course.id);
      }
      for (const lesson of lessons) setProgress(base.user.id, lesson.id);
      setProgress(halfway.id, lessons[0].id);
      setProgress(halfway.id, lessons[1].id);

      // (100% + 50% + 0%) / 3 = 50%
      expect(firstCourse()).toMatchObject({
        finishedCount: 1,
        finishedPercent: 33,
        averageProgress: 50,
      });
    });

    it("does not count lessons that are only in progress", () => {
      const [lesson] = createLessons(base.course.id, 1);
      enroll(base.user.id, base.course.id);
      setProgress(
        base.user.id,
        lesson.id,
        schema.LessonProgressStatus.InProgress
      );

      expect(firstCourse()).toMatchObject({
        finishedCount: 0,
        averageProgress: 0,
      });
    });

    it("ignores the enrollment's completion date", () => {
      createLessons(base.course.id, 2);
      testDb
        .insert(schema.enrollments)
        .values({
          userId: base.user.id,
          courseId: base.course.id,
          completedAt: new Date().toISOString(),
        })
        .run();

      expect(firstCourse().finishedCount).toBe(0);
    });

    it("makes a student unfinished when a lesson is added", () => {
      const [lesson] = createLessons(base.course.id, 1);
      enroll(base.user.id, base.course.id);
      setProgress(base.user.id, lesson.id);
      expect(firstCourse().finishedCount).toBe(1);

      createLessons(base.course.id, 1);

      expect(firstCourse()).toMatchObject({
        finishedCount: 0,
        averageProgress: 50,
      });
    });

    it("is not changed by duplicate enrollment or progress rows", () => {
      const lessons = createLessons(base.course.id, 2);
      enroll(base.user.id, base.course.id);
      enroll(base.user.id, base.course.id);
      setProgress(base.user.id, lessons[0].id);
      setProgress(base.user.id, lessons[0].id);

      expect(firstCourse()).toMatchObject({
        studentCount: 1,
        finishedCount: 0,
        averageProgress: 50,
      });
    });

    it("ignores progress by the owner and people who aren't enrolled", () => {
      const [lesson] = createLessons(base.course.id, 1);
      enroll(base.user.id, base.course.id);
      enroll(base.instructor.id, base.course.id);
      setProgress(base.instructor.id, lesson.id);
      setProgress(createUser().id, lesson.id);

      expect(firstCourse()).toMatchObject({
        studentCount: 1,
        finishedCount: 0,
        averageProgress: 0,
      });
    });

    it("keeps each course's progress separate", () => {
      const second = createCourse("Second");
      createLessons(base.course.id, 1);
      const [lesson] = createLessons(second.id, 1);
      enroll(base.user.id, base.course.id);
      enroll(base.user.id, second.id);
      setProgress(base.user.id, lesson.id);

      expect(
        getAnalyticsSummary(base.instructor.id).courses.map((c) => [
          c.title,
          c.averageProgress,
        ])
      ).toEqual([
        ["Second", 100],
        ["Test Course", 0],
      ]);
    });

    it("never rounds up to 100% while someone is unfinished", () => {
      const lessons = createLessons(base.course.id, 300);
      enroll(base.user.id, base.course.id);
      for (const lesson of lessons.slice(1)) {
        setProgress(base.user.id, lesson.id);
      }

      expect(firstCourse().averageProgress).toBe(99);
    });

    it.each(["no students", "no lessons"])("has no values with %s", (which) => {
      if (which === "no students") createLessons(base.course.id, 2);
      else enroll(base.user.id, base.course.id);

      expect(firstCourse()).toMatchObject({
        finishedCount: null,
        finishedPercent: null,
        averageProgress: null,
      });
    });
  });

  it("does not expose student names", () => {
    enroll(base.user.id, base.course.id);

    expect(JSON.stringify(getAnalyticsSummary(null))).not.toContain(
      base.user.name
    );
  });

  describe("course details", () => {
    const { InProgress, NotStarted } = schema.LessonProgressStatus;

    function lessonRows(courseId = base.course.id) {
      return getCourseAnalytics(courseId)!.lessons;
    }

    it("returns nothing for a course that does not exist", () => {
      expect(getCourseAnalytics(9999)).toBeNull();
    });

    it("gives the same progress numbers as the summary", () => {
      const lessons = createLessons(base.course.id, 2);
      enroll(base.user.id, base.course.id);
      enroll(createUser().id, base.course.id);
      for (const lesson of lessons) setProgress(base.user.id, lesson.id);

      expect(getCourseAnalytics(base.course.id)).toMatchObject({
        title: "Test Course",
        status: "published",
        studentCount: 2,
        finishedCount: 1,
        finishedPercent: 50,
        averageProgress: 50,
      });
      expect(getCourseAnalytics(base.course.id)).toMatchObject(firstCourse());
    });

    it("lists lessons by module position, then lesson position", () => {
      const add = (title: string, position: number) =>
        testDb
          .insert(schema.modules)
          .values({ courseId: base.course.id, title, position })
          .returning()
          .get();
      const addLesson = (moduleId: number, title: string, position: number) =>
        testDb
          .insert(schema.lessons)
          .values({ moduleId, title, position })
          .run();
      const last = add("Last", 2);
      const first = add("First", 1);
      addLesson(last.id, "D", 2);
      addLesson(last.id, "C", 1);
      addLesson(first.id, "B", 2);
      addLesson(first.id, "A", 1);

      expect(lessonRows().map((l) => [l.moduleTitle, l.title])).toEqual([
        ["First", "A"],
        ["First", "B"],
        ["Last", "C"],
        ["Last", "D"],
      ]);
    });

    it("counts who opened and who completed each lesson", () => {
      const [one, two, three] = createLessons(base.course.id, 3);
      const friend = createUser();
      enroll(base.user.id, base.course.id);
      enroll(friend.id, base.course.id);
      setProgress(base.user.id, one.id);
      setProgress(friend.id, one.id, InProgress);
      setProgress(base.user.id, two.id, InProgress);
      setProgress(base.user.id, three.id, NotStarted);

      expect(lessonRows()).toMatchObject([
        { openedCount: 2, openedPercent: 100, completedCount: 1, completedPercent: 50 },
        { openedCount: 1, openedPercent: 50, completedCount: 0, completedPercent: 0 },
        { openedCount: 0, openedPercent: 0, completedCount: 0, completedPercent: 0 },
      ]);
    });

    it("counts each student once when rows are duplicated", () => {
      const [lesson] = createLessons(base.course.id, 1);
      enroll(base.user.id, base.course.id);
      enroll(base.user.id, base.course.id);
      setProgress(base.user.id, lesson.id, InProgress);
      setProgress(base.user.id, lesson.id);
      setProgress(base.user.id, lesson.id);

      expect(lessonRows()).toMatchObject([
        { openedCount: 1, completedCount: 1, completedPercent: 100 },
      ]);
    });

    it("ignores the owner and people who aren't enrolled in this course", () => {
      const [lesson] = createLessons(base.course.id, 1);
      const elsewhere = createUser();
      enroll(base.user.id, base.course.id);
      enroll(base.instructor.id, base.course.id);
      enroll(elsewhere.id, createCourse("Second").id);
      setProgress(base.instructor.id, lesson.id);
      setProgress(elsewhere.id, lesson.id);

      expect(lessonRows()).toMatchObject([
        { openedCount: 0, completedCount: 0 },
      ]);
    });

    it("has no lesson percentages when there are no students", () => {
      createLessons(base.course.id, 1);

      expect(lessonRows()).toMatchObject([
        { openedCount: 0, openedPercent: null, completedPercent: null },
      ]);
    });

    it("has no lessons and no progress values when the course is empty", () => {
      enroll(base.user.id, base.course.id);

      expect(getCourseAnalytics(base.course.id)).toMatchObject({
        studentCount: 1,
        finishedPercent: null,
        averageProgress: null,
        lessons: [],
      });
    });

    it("does not expose student names", () => {
      createLessons(base.course.id, 1);
      enroll(base.user.id, base.course.id);

      expect(JSON.stringify(getCourseAnalytics(base.course.id))).not.toContain(
        base.user.name
      );
    });
  });

  describe("time periods", () => {
    const at = (iso: string) => new Date(iso).toISOString();

    beforeEach(() => {
      vi.useFakeTimers({ now: new Date("2026-06-30T12:00:00Z") });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    function counts(period: "30d" | "90d" | "all") {
      const summary = getAnalyticsSummary(base.instructor.id, period);
      return [summary.totalStudents, summary.courses[0].studentCount];
    }

    it("includes students from the exact start of the period onwards", () => {
      enroll(createUser().id, base.course.id, at("2026-05-31T12:00:00Z"));
      enroll(createUser().id, base.course.id, at("2026-05-31T11:59:59Z"));
      enroll(createUser().id, base.course.id, at("2026-04-01T12:00:00Z"));
      enroll(createUser().id, base.course.id, at("2026-04-01T11:59:59Z"));

      expect(counts("30d")).toEqual([1, 1]);
      expect(counts("90d")).toEqual([3, 3]);
      expect(counts("all")).toEqual([4, 4]);
    });

    it("uses a student's earliest enrollment when rows are duplicated", () => {
      enroll(base.user.id, base.course.id, at("2026-06-29T12:00:00Z"));
      enroll(base.user.id, base.course.id, at("2026-01-01T12:00:00Z"));

      expect(counts("30d")).toEqual([0, 0]);
      expect(counts("all")).toEqual([1, 1]);
    });

    it("measures progress and lessons for the selected students only", () => {
      const lessons = createLessons(base.course.id, 2);
      const older = createUser();
      enroll(base.user.id, base.course.id, at("2026-06-20T12:00:00Z"));
      enroll(older.id, base.course.id, at("2026-01-01T12:00:00Z"));
      for (const lesson of lessons) setProgress(older.id, lesson.id);
      setProgress(base.user.id, lessons[0].id);

      const recent = { studentCount: 1, finishedCount: 0, averageProgress: 50 };
      expect(
        getAnalyticsSummary(base.instructor.id, "30d").courses[0]
      ).toMatchObject(recent);
      expect(getCourseAnalytics(base.course.id, "30d")).toMatchObject({
        ...recent,
        lessons: [
          { openedCount: 1, completedCount: 1, completedPercent: 100 },
          { openedCount: 0, completedCount: 0, completedPercent: 0 },
        ],
      });
    });

    it("lists the same courses in every period", () => {
      createCourse("Draft", base.instructor.id, schema.CourseStatus.Draft);
      const oldDraft = createCourse(
        "Old draft",
        base.instructor.id,
        schema.CourseStatus.Draft
      );
      enroll(base.user.id, oldDraft.id, at("2025-01-01T12:00:00Z"));

      const list = (period: "30d" | "all") =>
        getAnalyticsSummary(base.instructor.id, period)
          .courses.map((c) => c.title)
          .sort();
      expect(list("30d")).toEqual(["Old draft", "Test Course"]);
      expect(list("30d")).toEqual(list("all"));
    });
  });

  describe("weak lessons", () => {
    /** Enrolls students and has the first N of them complete each lesson. */
    function completions(
      students: number,
      perLesson: number[],
      lessons = createLessons(base.course.id, perLesson.length)
    ) {
      const users = Array.from({ length: students }, () => createUser());
      for (const user of users) enroll(user.id, base.course.id);
      perLesson.forEach((howMany, i) => {
        for (const user of users.slice(0, howMany)) {
          setProgress(user.id, lessons[i].id);
        }
      });
    }

    function flags() {
      return getCourseAnalytics(base.course.id)!.lessons.map((l) => l.isWeak);
    }

    it("flags a drop of exactly 20 points but not a smaller one", () => {
      completions(20, [20, 16, 13]); // 100% -> 80% -> 65%

      expect(flags()).toEqual([false, true, false]);
    });

    it("uses exact counts, not rounded percentages", () => {
      completions(24, [24, 20, 15]); // drops of 16.7 and 20.8 points

      expect(flags()).toEqual([false, false, true]);
    });

    it("never flags the first lesson", () => {
      completions(10, [0, 0]);

      expect(flags()).toEqual([false, false]);
    });

    it("flags nothing with 9 students and starts at 10", () => {
      completions(9, [9, 0]);
      expect(flags()).toEqual([false, false]);

      enroll(createUser().id, base.course.id);
      expect(flags()).toEqual([false, true]);
    });

    it("compares with the last lesson of the previous module", () => {
      const first = createLessons(base.course.id, 2);
      const second = testDb
        .insert(schema.modules)
        .values({ courseId: base.course.id, title: "Second", position: 2 })
        .returning()
        .get();
      const next = testDb
        .insert(schema.lessons)
        .values({ moduleId: second.id, title: "Next", position: 1 })
        .returning()
        .get();
      completions(10, [10, 10, 5], [...first, next]);

      expect(flags()).toEqual([false, false, true]);
    });

    it("does not flag a lesson that more students completed", () => {
      completions(10, [2, 10]);

      expect(flags()).toEqual([false, false]);
    });

    it("gives the three biggest drops, largest first", () => {
      completions(20, [20, 16, 11, 5, 1]); // drops of 4, 5, 6, 4 students

      expect(
        getCourseAnalytics(base.course.id)!.biggestDrops.map((l) => [
          l.title,
          l.dropPoints,
        ])
      ).toEqual([
        ["Lesson 4", 30],
        ["Lesson 3", 25],
        ["Lesson 2", 20],
      ]);
    });

    it("counts each course's weak lessons in the summary", () => {
      completions(10, [10, 5, 1]);
      createLessons(createCourse("Second").id, 2);

      expect(
        getAnalyticsSummary(base.instructor.id).courses.map((c) => [
          c.title,
          c.weakLessonCount,
        ])
      ).toEqual([
        ["Test Course", 2],
        ["Second", null],
      ]);
    });

    it("counts null weak lessons when there are too few students to tell", () => {
      completions(9, [9, 0]);

      expect(firstCourse().weakLessonCount).toBeNull();
    });

    it("follows the selected period", () => {
      const lessons = createLessons(base.course.id, 2);
      for (let i = 0; i < 10; i++) {
        const user = createUser();
        enroll(user.id, base.course.id, "2020-01-01T00:00:00.000Z");
        setProgress(user.id, lessons[0].id);
      }

      expect(
        getAnalyticsSummary(base.instructor.id, "all").courses[0].weakLessonCount
      ).toBe(1);
      expect(
        getAnalyticsSummary(base.instructor.id, "30d").courses[0].weakLessonCount
      ).toBeNull();
    });
  });

  describe("sales", () => {
    function buy(amountPaid: number, createdAt?: string, courseId = base.course.id) {
      return testDb
        .insert(schema.purchases)
        .values({ userId: base.user.id, courseId, amountPaid, createdAt })
        .returning()
        .get();
    }

    function buySeats(amountPaid: number, seats: number, createdAt?: string) {
      const purchase = buy(amountPaid, createdAt);
      const team = testDb.insert(schema.teams).values({}).returning().get();
      for (let i = 0; i < seats; i++) {
        nextId++;
        testDb
          .insert(schema.coupons)
          .values({
            teamId: team.id,
            courseId: base.course.id,
            purchaseId: purchase.id,
            code: `CODE-${nextId}`,
          })
          .run();
      }
    }

    it("adds up the amounts paid", () => {
      buy(4999);
      buy(2500);

      expect(firstCourse()).toMatchObject({
        salesTotal: 7499,
        purchaseCount: 2,
        seatCount: 0,
      });
    });

    it("counts a team purchase once, with its seats kept separate", () => {
      buySeats(25000, 5);
      buy(5000);

      expect(firstCourse()).toMatchObject({
        salesTotal: 30000,
        purchaseCount: 2,
        seatCount: 5,
        studentCount: 0,
      });
    });

    it("shows zero when nothing was bought", () => {
      expect(firstCourse()).toMatchObject({
        salesTotal: 0,
        purchaseCount: 0,
        seatCount: 0,
      });
    });

    it("counts a free purchase without adding to sales", () => {
      buy(0);

      expect(firstCourse()).toMatchObject({ salesTotal: 0, purchaseCount: 1 });
    });

    it("gives the same numbers on the detail page", () => {
      buySeats(10000, 2);

      expect(getCourseAnalytics(base.course.id)).toMatchObject({
        salesTotal: 10000,
        purchaseCount: 1,
        seatCount: 2,
      });
    });

    it("totals every visible course and no others", () => {
      const other = createUser(schema.UserRole.Instructor);
      buy(1000);
      buy(2000, undefined, createCourse("Second").id);
      buy(9000, undefined, createCourse("Theirs", other.id).id);
      buySeats(3000, 3);

      expect(getAnalyticsSummary(base.instructor.id)).toMatchObject({
        salesTotal: 6000,
        purchaseCount: 3,
        seatCount: 3,
      });
      expect(getAnalyticsSummary(null).salesTotal).toBe(15000);
    });

    it("uses the purchase date, not the enrollment date", () => {
      vi.useFakeTimers({ now: new Date("2026-06-30T12:00:00Z") });
      try {
        buy(100, "2026-05-31T12:00:00.000Z");
        buy(200, "2026-05-31T11:59:59.000Z");
        buySeats(400, 2, "2026-04-01T12:00:00.000Z");
        buySeats(800, 3, "2026-04-01T11:59:59.000Z");
        enroll(base.user.id, base.course.id, "2020-01-01T00:00:00.000Z");

        const sales = (period: "30d" | "90d" | "all") => {
          const { salesTotal, purchaseCount, seatCount } = getAnalyticsSummary(
            base.instructor.id,
            period
          );
          return [salesTotal, purchaseCount, seatCount];
        };
        expect(sales("30d")).toEqual([100, 1, 0]);
        expect(sales("90d")).toEqual([700, 3, 2]);
        expect(sales("all")).toEqual([1500, 4, 5]);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("ratings", () => {
    function rate(userId: number, rating: number, courseId = base.course.id) {
      testDb
        .insert(schema.courseRatings)
        .values({ userId, courseId, rating })
        .run();
    }

    it("averages students' ratings to one decimal place", () => {
      for (const rating of [5, 4, 4]) {
        const user = createUser();
        enroll(user.id, base.course.id);
        rate(user.id, rating);
      }

      const expected = { averageRating: 4.3, ratingCount: 3 };
      expect(firstCourse()).toMatchObject(expected);
      expect(getCourseAnalytics(base.course.id)).toMatchObject(expected);
    });

    it("has no average when nobody has rated the course", () => {
      enroll(base.user.id, base.course.id);

      expect(firstCourse()).toMatchObject({
        averageRating: null,
        ratingCount: 0,
      });
    });

    it("ignores the owner, people who aren't enrolled, and other courses", () => {
      const second = createCourse("Second");
      enroll(base.instructor.id, base.course.id);
      rate(base.instructor.id, 5);
      rate(createUser().id, 5);
      enroll(base.user.id, base.course.id);
      rate(base.user.id, 1, second.id);

      expect(firstCourse().ratingCount).toBe(0);
    });

    it("counts a rating once when the enrollment is duplicated", () => {
      enroll(base.user.id, base.course.id);
      enroll(base.user.id, base.course.id);
      rate(base.user.id, 4);

      expect(firstCourse()).toMatchObject({
        averageRating: 4,
        ratingCount: 1,
      });
    });

    it("uses only students who enrolled in the period", () => {
      const older = createUser();
      enroll(older.id, base.course.id, "2020-01-01T00:00:00.000Z");
      rate(older.id, 1);
      enroll(base.user.id, base.course.id);
      rate(base.user.id, 5);

      const rating = (period: "30d" | "all") =>
        getAnalyticsSummary(base.instructor.id, period).courses[0];
      expect(rating("30d")).toMatchObject({ averageRating: 5, ratingCount: 1 });
      expect(rating("all")).toMatchObject({ averageRating: 3, ratingCount: 2 });
    });
  });

  describe("unanswered questions", () => {
    function ask(lessonId: number, parentId?: number, userId = base.user.id) {
      return testDb
        .insert(schema.comments)
        .values({
          lessonId,
          userId,
          parentId,
          body: "A question",
          createdAt: "2020-01-01T00:00:00.000Z",
        })
        .returning()
        .get();
    }

    it("counts each course's unanswered questions", () => {
      const second = createCourse("Second");
      createCourse("Third");
      const [lesson] = createLessons(base.course.id, 1);
      const [otherLesson] = createLessons(second.id, 1);
      ask(lesson.id);
      ask(lesson.id);
      const answered = ask(lesson.id);
      ask(lesson.id, answered.id, base.instructor.id);
      const helped = ask(otherLesson.id);
      ask(otherLesson.id, helped.id, createUser().id);

      expect(
        getAnalyticsSummary(base.instructor.id)
          .courses.map((c) => [c.title, c.unansweredCount])
          .sort()
      ).toEqual([
        ["Second", 1],
        ["Test Course", 2],
        ["Third", 0],
      ]);
      expect(getCourseAnalytics(second.id)?.unansweredCount).toBe(1);
    });

    it("ignores the period", () => {
      const [lesson] = createLessons(base.course.id, 1);
      ask(lesson.id);

      expect(
        getAnalyticsSummary(base.instructor.id, "30d").courses[0].unansweredCount
      ).toBe(1);
      expect(getCourseAnalytics(base.course.id, "30d")?.unansweredCount).toBe(1);
    });
  });

  describe("quiz results", () => {
    function createQuiz(lessonId: number, title = "Quiz") {
      return testDb
        .insert(schema.quizzes)
        .values({ lessonId, title, passingScore: 0.7 })
        .returning()
        .get();
    }

    function attempt(
      userId: number,
      quizId: number,
      score: number,
      passed: boolean
    ) {
      testDb
        .insert(schema.quizAttempts)
        .values({ userId, quizId, score, passed })
        .run();
    }

    function quizRows(period: "30d" | "all" = "all") {
      return getCourseAnalytics(base.course.id, period)!.quizzes;
    }

    it("averages each student's best score", () => {
      const quiz = createQuiz(createLessons(base.course.id, 1)[0].id);
      const friend = createUser();
      enroll(base.user.id, base.course.id);
      enroll(friend.id, base.course.id);
      attempt(base.user.id, quiz.id, 0.2, false);
      attempt(base.user.id, quiz.id, 1, true);
      attempt(base.user.id, quiz.id, 0.4, false);
      attempt(friend.id, quiz.id, 0.5, false);

      // Best scores are 100% and 50%.
      expect(quizRows()).toMatchObject([
        { title: "Quiz", triedCount: 2, averageBestScore: 75 },
      ]);
    });

    it("counts a student as passed if any attempt passed", () => {
      const quiz = createQuiz(createLessons(base.course.id, 1)[0].id);
      const users = [createUser(), createUser(), createUser()];
      for (const user of users) enroll(user.id, base.course.id);
      attempt(users[0].id, quiz.id, 0.8, true);
      attempt(users[0].id, quiz.id, 0.1, false);
      attempt(users[1].id, quiz.id, 0.3, false);

      // The third student never tried it.
      expect(quizRows()).toMatchObject([
        { triedCount: 2, passedCount: 1, passRate: 50 },
      ]);
    });

    it("uses the recorded result rather than the score", () => {
      const quiz = createQuiz(createLessons(base.course.id, 1)[0].id);
      enroll(base.user.id, base.course.id);
      attempt(base.user.id, quiz.id, 0.7, false);

      expect(quizRows()).toMatchObject([
        { averageBestScore: 70, passedCount: 0, passRate: 0 },
      ]);
    });

    it("ignores the owner and people who aren't enrolled", () => {
      const quiz = createQuiz(createLessons(base.course.id, 1)[0].id);
      enroll(base.instructor.id, base.course.id);
      attempt(base.instructor.id, quiz.id, 1, true);
      attempt(createUser().id, quiz.id, 1, true);

      expect(quizRows()).toMatchObject([{ triedCount: 0 }]);
    });

    it("counts a student once when the enrollment is duplicated", () => {
      const quiz = createQuiz(createLessons(base.course.id, 1)[0].id);
      enroll(base.user.id, base.course.id);
      enroll(base.user.id, base.course.id);
      attempt(base.user.id, quiz.id, 1, true);

      expect(quizRows()).toMatchObject([{ triedCount: 1, passedCount: 1 }]);
    });

    it("has no values for a quiz nobody tried", () => {
      createQuiz(createLessons(base.course.id, 1)[0].id);

      expect(quizRows()).toMatchObject([
        { triedCount: 0, averageBestScore: null, passRate: null },
      ]);
    });

    it("uses only students who enrolled in the period", () => {
      const quiz = createQuiz(createLessons(base.course.id, 1)[0].id);
      const older = createUser();
      enroll(older.id, base.course.id, "2020-01-01T00:00:00.000Z");
      attempt(older.id, quiz.id, 0, false);
      enroll(base.user.id, base.course.id);
      attempt(base.user.id, quiz.id, 1, true);

      expect(quizRows("30d")).toMatchObject([{ triedCount: 1, passRate: 100 }]);
      expect(quizRows("all")).toMatchObject([{ triedCount: 2, passRate: 50 }]);
    });

    it("lists this course's quizzes in course order", () => {
      const [first, second] = createLessons(base.course.id, 2);
      createQuiz(second.id, "Later quiz");
      createQuiz(first.id, "Earlier quiz");
      createQuiz(createLessons(createCourse("Second").id, 1)[0].id, "Elsewhere");

      expect(quizRows().map((q) => [q.title, q.lessonTitle])).toEqual([
        ["Earlier quiz", "Lesson 1"],
        ["Later quiz", "Lesson 2"],
      ]);
    });
  });

  describe("the admin's instructor filter", () => {
    it("lists instructors who have courses to show, by name", () => {
      const zed = testDb
        .insert(schema.users)
        .values({
          name: "Zed",
          email: "zed@example.com",
          role: schema.UserRole.Instructor,
        })
        .returning()
        .get();
      const hidden = createUser(schema.UserRole.Instructor);
      createCourse("Zed's", zed.id);
      createCourse("Zed's second", zed.id);
      createCourse("Empty draft", hidden.id, schema.CourseStatus.Draft);

      expect(getAnalyticsInstructors()).toEqual([
        { id: base.instructor.id, name: "Test Instructor" },
        { id: zed.id, name: "Zed" },
      ]);
    });

    it("limits an admin to the chosen instructor, totals included", () => {
      const admin = createUser(schema.UserRole.Admin);
      const other = createUser(schema.UserRole.Instructor);
      const theirs = createCourse("Theirs", other.id);
      enroll(base.user.id, theirs.id);
      enroll(base.user.id, base.course.id);
      enroll(createUser().id, base.course.id);

      const scope = resolveInstructorFilter(admin.id, true, String(other.id));

      expect(scope).toBe(other.id);
      expect(titles(scope)).toEqual(["Theirs"]);
      expect(getAnalyticsSummary(scope).totalStudents).toBe(1);
    });

    it.each([null, "", "abc", "9999", "1.5", "-1"])(
      "shows an admin every course when the filter is %s",
      (value) => {
        const admin = createUser(schema.UserRole.Admin);

        expect(resolveInstructorFilter(admin.id, true, value)).toBeNull();
      }
    );

    it("never lets an instructor see another instructor's courses", () => {
      const other = createUser(schema.UserRole.Instructor);
      createCourse("Theirs", other.id);

      for (const value of [String(other.id), "", null, "abc"]) {
        const scope = resolveInstructorFilter(base.instructor.id, false, value);
        expect(titles(scope)).toEqual(["Test Course"]);
      }
    });
  });
});
