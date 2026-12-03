import { describe, it, expect } from "vitest";
import { parseAnalyticsSort, sortCourses } from "./analytics-sort";

function course(title: string, values: object = {}) {
  return {
    title,
    studentCount: 0,
    finishedPercent: null as number | null,
    averageProgress: null as number | null,
    averageRating: null as number | null,
    unansweredCount: 0,
    salesTotal: 0,
    weakLessonCount: null as number | null,
    ...values,
  };
}

const titles = (rows: { title: string }[]) => rows.map((r) => r.title);

describe("parseAnalyticsSort", () => {
  it("starts with the most students", () => {
    expect(parseAnalyticsSort(null, null)).toEqual({
      column: "students",
      direction: "desc",
    });
  });

  it("accepts a known column and direction", () => {
    expect(parseAnalyticsSort("rating", "asc")).toEqual({
      column: "rating",
      direction: "asc",
    });
  });

  it.each([
    ["nonsense", "asc"],
    ["rating", "sideways"],
    ["rating", null],
    ["toString", "asc"],
  ])("falls back to the default for %s, %s", (column, direction) => {
    expect(parseAnalyticsSort(column, direction)).toEqual({
      column: "students",
      direction: "desc",
    });
  });
});

describe("sortCourses", () => {
  it.each([
    ["students", "studentCount"],
    ["finished", "finishedPercent"],
    ["progress", "averageProgress"],
    ["rating", "averageRating"],
    ["questions", "unansweredCount"],
    ["sales", "salesTotal"],
    ["weak", "weakLessonCount"],
  ] as const)("sorts by %s in both directions", (column, field) => {
    const rows = [
      course("Middle", { [field]: 5 }),
      course("Low", { [field]: 1 }),
      course("High", { [field]: 9 }),
    ];

    expect(titles(sortCourses(rows, { column, direction: "desc" }))).toEqual([
      "High",
      "Middle",
      "Low",
    ]);
    expect(titles(sortCourses(rows, { column, direction: "asc" }))).toEqual([
      "Low",
      "Middle",
      "High",
    ]);
  });

  it("sorts by title in both directions", () => {
    const rows = [course("b"), course("C"), course("a")];
    const sort = (direction: "asc" | "desc") =>
      titles(sortCourses(rows, { column: "course", direction }));

    expect(sort("asc")).toEqual(["a", "b", "C"]);
    expect(sort("desc")).toEqual(["C", "b", "a"]);
  });

  it("puts missing values last in both directions", () => {
    const rows = [
      course("Missing"),
      course("Low", { averageRating: 1 }),
      course("High", { averageRating: 5 }),
    ];

    expect(
      titles(sortCourses(rows, { column: "rating", direction: "asc" }))
    ).toEqual(["Low", "High", "Missing"]);
    expect(
      titles(sortCourses(rows, { column: "rating", direction: "desc" }))
    ).toEqual(["High", "Low", "Missing"]);
  });

  it("breaks ties by title and leaves the original list alone", () => {
    const rows = [course("B"), course("A")];

    expect(
      titles(sortCourses(rows, { column: "sales", direction: "desc" }))
    ).toEqual(["A", "B"]);
    expect(titles(rows)).toEqual(["B", "A"]);
  });
});
