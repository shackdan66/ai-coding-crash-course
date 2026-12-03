// ─── Analytics Periods ───
// The time periods analytics can cover. "all" is the default and stays out of
// the URL.

export const ANALYTICS_PERIODS = [
  { value: "30d", label: "Last 30 days", days: 30 },
  { value: "90d", label: "Last 90 days", days: 90 },
  { value: "all", label: "All time", days: null },
] as const;

export type AnalyticsPeriod = (typeof ANALYTICS_PERIODS)[number]["value"];

/** Reads a period from the URL. Anything unknown means all time. */
export function parseAnalyticsPeriod(value: string | null): AnalyticsPeriod {
  return ANALYTICS_PERIODS.find((p) => p.value === value)?.value ?? "all";
}

/** When the period starts, as an ISO timestamp. Null means no start. */
export function getPeriodStart(period: AnalyticsPeriod): string | null {
  const days = ANALYTICS_PERIODS.find((p) => p.value === period)?.days;
  if (!days) return null;
  return new Date(Date.now() - days * 86_400_000).toISOString();
}
