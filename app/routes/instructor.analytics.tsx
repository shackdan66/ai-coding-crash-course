import { Link, isRouteErrorResponse, useSearchParams } from "react-router";
import type { Route } from "./+types/instructor.analytics";
import { requireInstructorOrAdmin } from "~/lib/access.server";
import {
  getAnalyticsInstructors,
  getAnalyticsSummary,
  resolveInstructorFilter,
} from "~/services/analyticsService";
import {
  ANALYTICS_COLUMNS,
  parseAnalyticsSort,
  sortCourses,
  type AnalyticsColumn,
  type AnalyticsSort,
} from "~/lib/analytics-sort";
import { AnalyticsPeriodPicker } from "~/components/analytics-period-picker";
import { parseAnalyticsPeriod, type AnalyticsPeriod } from "~/lib/analytics-period";
import { CourseStatusBadge } from "~/components/course-status-badge";
import { StatCard } from "~/components/stat-card";
import { Button } from "~/components/ui/button";
import { Card, CardContent } from "~/components/ui/card";
import { Skeleton } from "~/components/ui/skeleton";
import { AlertTriangle, ArrowDown, ArrowUp, BarChart3 } from "lucide-react";
import { cn, formatMoney } from "~/lib/utils";

export function meta() {
  return [{ title: "Analytics — Cadence" }];
}

export async function loader({ request, url }: Route.LoaderArgs) {
  const { userId, isAdmin } = await requireInstructorOrAdmin(request);

  // Admins span every course; instructors see only the courses they own.
  const period = parseAnalyticsPeriod(url.searchParams.get("period"));
  const sort = parseAnalyticsSort(
    url.searchParams.get("sort"),
    url.searchParams.get("dir")
  );
  const instructorId = resolveInstructorFilter(
    userId,
    isAdmin,
    url.searchParams.get("instructor")
  );
  const summary = getAnalyticsSummary(instructorId, period);

  return {
    ...summary,
    courses: sortCourses(summary.courses, sort),
    isAdmin,
    period,
    sort,
    instructorId,
    instructors: isAdmin ? getAnalyticsInstructors() : [],
  };
}

function SortableHeader({
  column,
  label,
  sort,
}: {
  column: AnalyticsColumn;
  label: string;
  sort: AnalyticsSort;
}) {
  const [searchParams] = useSearchParams();
  const active = sort.column === column;
  const next = new URLSearchParams(searchParams);
  // A new column starts at its most useful end: A–Z for titles, else highest.
  const direction = active
    ? sort.direction === "asc"
      ? "desc"
      : "asc"
    : column === "course"
      ? "asc"
      : "desc";
  next.set("sort", column);
  next.set("dir", direction);

  return (
    <th
      scope="col"
      className="px-4 py-3 font-medium"
      aria-sort={
        active
          ? sort.direction === "asc"
            ? "ascending"
            : "descending"
          : undefined
      }
    >
      <Link
        to={`?${next}`}
        preventScrollReset
        className={cn(
          "inline-flex items-center gap-1 hover:text-foreground",
          active && "text-foreground"
        )}
      >
        {label}
        {active &&
          (sort.direction === "asc" ? (
            <ArrowUp className="size-3.5" aria-hidden="true" />
          ) : (
            <ArrowDown className="size-3.5" aria-hidden="true" />
          ))}
      </Link>
    </th>
  );
}

function InstructorFilter({
  instructors,
  selectedId,
}: {
  instructors: { id: number; name: string }[];
  selectedId: number | null;
}) {
  const [, setSearchParams] = useSearchParams();

  return (
    <label className="mb-4 flex flex-wrap items-center gap-2 text-sm">
      <span className="font-medium">Instructor</span>
      <select
        value={selectedId ?? ""}
        onChange={(event) => {
          const { value } = event.target;
          setSearchParams((current) => {
            const next = new URLSearchParams(current);
            if (value) next.set("instructor", value);
            else next.delete("instructor");
            return next;
          });
        }}
        className="rounded-md border bg-background px-3 py-1.5"
      >
        <option value="">All instructors</option>
        {instructors.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

type CourseSummary = Awaited<ReturnType<typeof loader>>["courses"][number];

function CourseRow({
  course,
  period,
}: {
  course: CourseSummary;
  period: AnalyticsPeriod;
}) {
  // Carried along so the detail page's back link returns to this same view.
  const [searchParams] = useSearchParams();

  return (
    <tr className="border-b last:border-0">
      <td className="px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={{
              pathname: `/instructor/${course.id}/analytics`,
              search: searchParams.toString(),
            }}
            className="font-medium hover:underline"
          >
            {course.title}
          </Link>
          <CourseStatusBadge status={course.status} />
        </div>
      </td>
      <td className="px-4 py-3 tabular-nums">
        {course.studentCount === 0 ? (
          <span className="text-muted-foreground">
            {period === "all" ? "No students yet" : "No students in this period"}
          </span>
        ) : (
          course.studentCount
        )}
      </td>
      <td className="px-4 py-3 tabular-nums">
        {course.finishedPercent === null ? (
          "—"
        ) : (
          <>
            {course.finishedPercent}%{" "}
            <span className="text-sm text-muted-foreground">
              ({course.finishedCount} of {course.studentCount})
            </span>
          </>
        )}
      </td>
      <td className="px-4 py-3 tabular-nums">
        {course.averageProgress === null ? (
          "—"
        ) : (
          <>
            {course.averageProgress}%{" "}
            <span className="text-sm text-muted-foreground">
              ({course.studentCount}{" "}
              {course.studentCount === 1 ? "student" : "students"})
            </span>
          </>
        )}
      </td>
      <td className="px-4 py-3 tabular-nums">
        {course.averageRating === null ? (
          "—"
        ) : (
          <>
            {course.averageRating.toFixed(1)}{" "}
            <span className="text-sm text-muted-foreground">
              ({course.ratingCount}{" "}
              {course.ratingCount === 1 ? "rating" : "ratings"})
            </span>
          </>
        )}
      </td>
      <td className="px-4 py-3 tabular-nums">{course.unansweredCount}</td>
      <td className="px-4 py-3 tabular-nums">
        {formatMoney(course.salesTotal)}
      </td>
      <td className="px-4 py-3 tabular-nums">
        {course.weakLessonCount ?? "—"}
      </td>
    </tr>
  );
}

export default function InstructorAnalytics({
  loaderData,
}: Route.ComponentProps) {
  const {
    courses,
    totalStudents,
    salesTotal,
    purchaseCount,
    seatCount,
    isAdmin,
    period,
    sort,
    instructorId,
    instructors,
  } = loaderData;

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <nav className="mb-6 text-sm text-muted-foreground">
        {/* /instructor is instructor-only, so admins go back to their own list. */}
        <Link
          to={isAdmin ? "/admin/courses" : "/instructor"}
          className="hover:text-foreground"
        >
          {isAdmin ? "Manage Courses" : "My Courses"}
        </Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">Analytics</span>
      </nav>

      <div className="mb-6">
        <h1 className="text-3xl font-bold">Analytics</h1>
        <p className="mt-1 text-muted-foreground">
          {isAdmin
            ? "How every course is performing."
            : "How your courses are performing."}
        </p>
      </div>

      {courses.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <BarChart3 className="mx-auto mb-4 size-12 text-muted-foreground" />
            <p className="font-medium">Nothing to show yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Courses appear here once they are published.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {isAdmin && (
            <InstructorFilter
              instructors={instructors}
              selectedId={instructorId}
            />
          )}

          <AnalyticsPeriodPicker period={period} />

          <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Total students"
              value={totalStudents}
              note="Each student is counted once."
            />
            <StatCard label="Total sales" value={formatMoney(salesTotal)} />
            <StatCard label="Purchases" value={purchaseCount} />
            <StatCard label="Team seats sold" value={seatCount} />
          </div>

          <Card className="py-0">
            <CardContent className="overflow-x-auto px-0">
              <table className="w-full text-left">
                <thead className="border-b text-sm text-muted-foreground">
                  <tr>
                    {ANALYTICS_COLUMNS.map(({ key, label }) => (
                      <SortableHeader
                        key={key}
                        column={key}
                        label={label}
                        sort={sort}
                      />
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {courses.map((course) => (
                    <CourseRow
                      key={course.id}
                      course={course}
                      period={period}
                    />
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <p className="mt-3 text-sm text-muted-foreground">
            A weak lesson is completed by far fewer students than the lesson
            before it: a drop of at least 20 percentage points. Courses with
            fewer than 10 students in the period show “—”.
          </p>
        </>
      )}
    </div>
  );
}

export function HydrateFallback() {
  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <Skeleton className="mb-6 h-4 w-40" />
      <Skeleton className="mb-2 h-9 w-48" />
      <Skeleton className="mb-6 h-4 w-72" />
      <Skeleton className="mb-6 h-32 w-full max-w-xs" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred while loading analytics.";

  if (isRouteErrorResponse(error)) {
    if (error.status === 401) {
      title = "Sign in required";
      message =
        typeof error.data === "string"
          ? error.data
          : "Please select a user from the DevUI panel.";
    } else if (error.status === 403) {
      title = "Not allowed";
      message =
        typeof error.data === "string"
          ? error.data
          : "You don't have access to this page.";
    } else {
      title = `Error ${error.status}`;
      message = typeof error.data === "string" ? error.data : error.statusText;
    }
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <Link to="/courses">
          <Button>Browse Courses</Button>
        </Link>
      </div>
    </div>
  );
}
