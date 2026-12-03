// ─── Analytics Sorting ───
// Which columns the analytics summary can be sorted by, and how. The default is
// most students first.

type SortableCourse = {
  title: string;
  studentCount: number;
  finishedPercent: number | null;
  averageProgress: number | null;
  averageRating: number | null;
  unansweredCount: number;
  salesTotal: number;
  weakLessonCount: number | null;
};

export const ANALYTICS_COLUMNS = [
  { key: "course", label: "Course", value: (c: SortableCourse) => c.title },
  {
    key: "students",
    label: "Students",
    value: (c: SortableCourse) => c.studentCount,
  },
  {
    key: "finished",
    label: "Finished",
    value: (c: SortableCourse) => c.finishedPercent,
  },
  {
    key: "progress",
    label: "Average progress",
    value: (c: SortableCourse) => c.averageProgress,
  },
  {
    key: "rating",
    label: "Rating",
    value: (c: SortableCourse) => c.averageRating,
  },
  {
    key: "questions",
    label: "Unanswered questions",
    value: (c: SortableCourse) => c.unansweredCount,
  },
  { key: "sales", label: "Sales", value: (c: SortableCourse) => c.salesTotal },
  {
    key: "weak",
    label: "Weak lessons",
    value: (c: SortableCourse) => c.weakLessonCount,
  },
] as const;

export type AnalyticsColumn = (typeof ANALYTICS_COLUMNS)[number]["key"];
export type AnalyticsSort = {
  column: AnalyticsColumn;
  direction: "asc" | "desc";
};

const DEFAULT_SORT: AnalyticsSort = { column: "students", direction: "desc" };

/** Reads a sort from the URL. Anything unknown means the default. */
export function parseAnalyticsSort(
  column: string | null,
  direction: string | null
): AnalyticsSort {
  const known = ANALYTICS_COLUMNS.find((c) => c.key === column);
  if (!known || (direction !== "asc" && direction !== "desc")) {
    return DEFAULT_SORT;
  }
  return { column: known.key, direction };
}

/** Sorted copy. Missing values go last either way; ties go by title. */
export function sortCourses<T extends SortableCourse>(
  rows: T[],
  { column, direction }: AnalyticsSort
): T[] {
  const { value } = ANALYTICS_COLUMNS.find((c) => c.key === column)!;
  const sign = direction === "asc" ? 1 : -1;

  return [...rows].sort((a, b) => {
    const left = value(a);
    const right = value(b);
    if (left === null || right === null) {
      if (left === right) return a.title.localeCompare(b.title);
      return left === null ? 1 : -1;
    }
    const order =
      typeof left === "string"
        ? left.localeCompare(String(right))
        : left - Number(right);
    return sign * order || a.title.localeCompare(b.title);
  });
}
