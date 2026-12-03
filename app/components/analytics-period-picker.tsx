import { Link, useSearchParams } from "react-router";
import { ANALYTICS_PERIODS, type AnalyticsPeriod } from "~/lib/analytics-period";
import { cn } from "~/lib/utils";

/** Links that switch the period and keep the rest of the URL as it is. */
export function AnalyticsPeriodPicker({
  period,
}: {
  period: AnalyticsPeriod;
}) {
  const [searchParams] = useSearchParams();

  function searchFor(value: AnalyticsPeriod) {
    const next = new URLSearchParams(searchParams);
    if (value === "all") next.delete("period");
    else next.set("period", value);
    return `?${next}`;
  }

  return (
    <div className="mb-6">
      <nav
        aria-label="Time period"
        className="inline-flex rounded-lg bg-muted p-1 text-sm"
      >
        {ANALYTICS_PERIODS.map(({ value, label }) => (
          <Link
            key={value}
            to={searchFor(value)}
            preventScrollReset
            aria-current={value === period ? "true" : undefined}
            className={cn(
              "rounded-md px-3 py-1.5 font-medium",
              value === period
                ? "bg-background shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {label}
          </Link>
        ))}
      </nav>
      <p className="mt-2 text-sm text-muted-foreground">
        Learning results cover students who enrolled in this period, including
        everything they have done since. Sales and team seats use the purchase
        date and count the amounts paid, before any fees. Unanswered
        questions are always current.
      </p>
    </div>
  );
}
