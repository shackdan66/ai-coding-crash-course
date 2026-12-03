import { describe, it, expect, beforeEach, vi } from "vitest";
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
import { getAnalyticsSummary } from "./analyticsService";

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

function enroll(userId: number, courseId: number) {
  testDb.insert(schema.enrollments).values({ userId, courseId }).run();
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
});
