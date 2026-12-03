import { Link, isRouteErrorResponse } from "react-router";
import type { Route } from "./+types/instructor.analytics";
import { requireInstructorOrAdmin } from "~/lib/access.server";
import { getAnalyticsSummary } from "~/services/analyticsService";
import { CourseStatus } from "~/db/schema";
import { Button } from "~/components/ui/button";
import { Card, CardContent } from "~/components/ui/card";
import { Skeleton } from "~/components/ui/skeleton";
import { AlertTriangle, BarChart3 } from "lucide-react";
import { cn } from "~/lib/utils";

export function meta() {
  return [{ title: "Analytics — Cadence" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { userId, isAdmin } = await requireInstructorOrAdmin(request);

  // Admins span every course; instructors see only the courses they own.
  return { ...getAnalyticsSummary(isAdmin ? null : userId), isAdmin };
}

const statusStyles: Record<CourseStatus, { label: string; className: string }> =
  {
    [CourseStatus.Published]: {
      label: "Published",
      className:
        "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400",
    },
    [CourseStatus.Draft]: {
      label: "Draft",
      className:
        "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400",
    },
    [CourseStatus.Archived]: {
      label: "Archived",
      className:
        "bg-gray-100 text-gray-800 dark:bg-gray-900/30 dark:text-gray-400",
    },
  };

function StatusBadge({ status }: { status: CourseStatus }) {
  const { label, className } = statusStyles[status];

  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium",
        className
      )}
    >
      {label}
    </span>
  );
}

type CourseSummary = Awaited<ReturnType<typeof loader>>["courses"][number];

function CourseRow({ course }: { course: CourseSummary }) {
  return (
    <tr className="border-b last:border-0">
      <td className="px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{course.title}</span>
          <StatusBadge status={course.status} />
        </div>
      </td>
      <td className="px-4 py-3 tabular-nums">
        {course.studentCount === 0 ? (
          <span className="text-muted-foreground">No students yet</span>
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
    </tr>
  );
}

export default function InstructorAnalytics({
  loaderData,
}: Route.ComponentProps) {
  const { courses, totalStudents, isAdmin } = loaderData;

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
          <Card className="mb-6 max-w-xs">
            <CardContent>
              <p className="text-sm text-muted-foreground">Total students</p>
              <p className="mt-1 text-3xl font-bold tabular-nums">
                {totalStudents}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                Each student is counted once.
              </p>
            </CardContent>
          </Card>

          <Card className="py-0">
            <CardContent className="overflow-x-auto px-0">
              <table className="w-full text-left">
                <thead className="border-b text-sm text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-medium">
                      Course
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      Students
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      Finished
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      Average progress
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {courses.map((course) => (
                    <CourseRow key={course.id} course={course} />
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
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
