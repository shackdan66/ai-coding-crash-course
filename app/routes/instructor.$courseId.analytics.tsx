import { Link, data, isRouteErrorResponse, useSearchParams } from "react-router";
import type { Route } from "./+types/instructor.$courseId.analytics";
import { requireCourseManager } from "~/lib/access.server";
import { getCourseAnalytics } from "~/services/analyticsService";
import { AnalyticsPeriodPicker } from "~/components/analytics-period-picker";
import { parseAnalyticsPeriod } from "~/lib/analytics-period";
import { CourseStatusBadge } from "~/components/course-status-badge";
import { StatCard } from "~/components/stat-card";
import { Button } from "~/components/ui/button";
import { Card, CardContent } from "~/components/ui/card";
import { Skeleton } from "~/components/ui/skeleton";
import { AlertTriangle, BookOpen } from "lucide-react";
import { formatMoney } from "~/lib/utils";

export function meta({ loaderData }: Route.MetaArgs) {
  const title = loaderData?.course?.title ?? "Course";
  return [{ title: `Analytics: ${title} — Cadence` }];
}

export async function loader({ params, request, url }: Route.LoaderArgs) {
  const { id } = await requireCourseManager(request, params.courseId);
  const period = parseAnalyticsPeriod(url.searchParams.get("period"));
  const course = getCourseAnalytics(id, period);

  if (!course) {
    throw data("Course not found.", { status: 404 });
  }

  return { course, period };
}

function LessonCount({
  count,
  percent,
  total,
}: {
  count: number;
  percent: number | null;
  total: number;
}) {
  if (percent === null) return <>—</>;

  return (
    <div className="min-w-32">
      <div className="tabular-nums">
        {percent}%{" "}
        <span className="text-sm text-muted-foreground">
          ({count} of {total})
        </span>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-muted" aria-hidden="true">
        <div
          className="h-1.5 rounded-full bg-primary"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

export default function CourseAnalytics({ loaderData }: Route.ComponentProps) {
  const { course, period } = loaderData;
  const [searchParams] = useSearchParams();
  const students = `${course.studentCount} ${course.studentCount === 1 ? "student" : "students"}`;

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <nav className="mb-6 text-sm text-muted-foreground">
        <Link
          to={{
            pathname: "/instructor/analytics",
            search: searchParams.toString(),
          }}
          className="hover:text-foreground"
        >
          Analytics
        </Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">{course.title}</span>
      </nav>

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <h1 className="text-3xl font-bold">{course.title}</h1>
        <CourseStatusBadge status={course.status} />
        <Link to={`/instructor/${course.id}`} className="ml-auto">
          <Button variant="outline">Edit Course</Button>
        </Link>
      </div>

      <AnalyticsPeriodPicker period={period} />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Students"
          value={course.studentCount === 0 ? "—" : course.studentCount}
          note={
            course.studentCount > 0
              ? undefined
              : period === "all"
                ? "No students yet"
                : "No students in this period"
          }
        />
        <StatCard
          label="Finished"
          value={
            course.finishedPercent === null ? "—" : `${course.finishedPercent}%`
          }
          note={
            course.finishedPercent === null
              ? undefined
              : `${course.finishedCount} of ${students}`
          }
        />
        <StatCard
          label="Average progress"
          value={
            course.averageProgress === null ? "—" : `${course.averageProgress}%`
          }
          note={course.averageProgress === null ? undefined : `Across ${students}`}
        />
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Average rating"
          value={
            course.averageRating === null
              ? "—"
              : course.averageRating.toFixed(1)
          }
          note={
            course.averageRating === null
              ? "No ratings"
              : `${course.ratingCount} ${course.ratingCount === 1 ? "rating" : "ratings"}`
          }
        />
        <StatCard
          label="Unanswered questions"
          value={course.unansweredCount}
          note="Right now, whatever the period"
        />
      </div>

      <h2 className="mb-3 text-xl font-semibold">Sales</h2>
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Total sales" value={formatMoney(course.salesTotal)} />
        <StatCard label="Purchases" value={course.purchaseCount} />
        <StatCard label="Team seats sold" value={course.seatCount} />
      </div>

      {course.lessons.length > 0 && course.studentCount > 0 && (
        <section className="mb-6">
          <h2 className="mb-3 text-xl font-semibold">Biggest drops</h2>
          {course.weakLessonCount === null ? (
            <p className="text-sm text-muted-foreground">
              Weak lessons are flagged once 10 students are in the period.
            </p>
          ) : course.biggestDrops.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No lesson drops by 20 percentage points or more.
            </p>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-3">
              {course.biggestDrops.map((lesson) => (
                <li key={lesson.id}>
                  <Card className="h-full">
                    <CardContent>
                      <p className="font-medium">{lesson.title}</p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        Completed by {lesson.drop} fewer students than the
                        lesson before it, out of {students}
                      </p>
                      <p className="mt-2 text-2xl font-bold tabular-nums">
                        −{lesson.dropPoints} points
                      </p>
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <h2 className="mb-3 text-xl font-semibold">Lessons</h2>

      {course.lessons.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <BookOpen className="mx-auto mb-4 size-12 text-muted-foreground" />
            <p className="font-medium">No lessons yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Add lessons to this course to see how students get through them.
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card className="py-0">
          <CardContent className="overflow-x-auto px-0">
            <table className="w-full text-left">
              <thead className="border-b text-sm text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Lesson
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Opened
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Completed
                  </th>
                </tr>
              </thead>
              <tbody>
                {course.lessons.map((lesson, index) => (
                  <tr key={lesson.id} className="border-b last:border-0">
                    <td className="px-4 py-3">
                      <div className="font-medium">
                        {index + 1}. {lesson.title}
                        {lesson.isWeak && (
                          <span className="ml-2 inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                            Weak: −{lesson.dropPoints} points
                          </span>
                        )}
                      </div>
                      <div className="text-sm text-muted-foreground">
                        {lesson.moduleTitle}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <LessonCount
                        count={lesson.openedCount}
                        percent={lesson.openedPercent}
                        total={course.studentCount}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <LessonCount
                        count={lesson.completedCount}
                        percent={lesson.completedPercent}
                        total={course.studentCount}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {course.quizzes.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-3 text-xl font-semibold">Quizzes</h2>
          <Card className="py-0">
            <CardContent className="overflow-x-auto px-0">
              <table className="w-full text-left">
                <thead className="border-b text-sm text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-medium">
                      Quiz
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      Students who tried it
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      Average best score
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      Pass rate
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {course.quizzes.map((quiz) => (
                    <tr key={quiz.id} className="border-b last:border-0">
                      <td className="px-4 py-3">
                        <div className="font-medium">{quiz.title}</div>
                        <div className="text-sm text-muted-foreground">
                          {quiz.lessonTitle}
                        </div>
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {quiz.triedCount === 0 ? "—" : quiz.triedCount}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {quiz.averageBestScore === null
                          ? "—"
                          : `${quiz.averageBestScore}%`}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {quiz.passRate === null ? (
                          "—"
                        ) : (
                          <>
                            {quiz.passRate}%{" "}
                            <span className="text-sm text-muted-foreground">
                              ({quiz.passedCount} of {quiz.triedCount})
                            </span>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </section>
      )}
    </div>
  );
}

export function HydrateFallback() {
  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <Skeleton className="mb-6 h-4 w-56" />
      <Skeleton className="mb-6 h-9 w-80" />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
      <Skeleton className="h-96 w-full" />
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred while loading course analytics.";

  // Same wording as the course editor's errors.
  if (isRouteErrorResponse(error)) {
    if (error.status === 404) {
      title = "Course not found";
      message =
        "The course you're looking for doesn't exist or may have been removed.";
    } else if (error.status === 401) {
      title = "Sign in required";
      message =
        typeof error.data === "string"
          ? error.data
          : "Please select a user from the DevUI panel.";
    } else if (error.status === 403) {
      title = "Access denied";
      message =
        typeof error.data === "string"
          ? error.data
          : "You don't have permission to edit this course.";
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
        <Link to="/instructor/analytics">
          <Button>Analytics</Button>
        </Link>
      </div>
    </div>
  );
}
