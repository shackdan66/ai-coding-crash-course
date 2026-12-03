import { describe, it, expect } from "vitest";
import { parseAnalyticsPeriod } from "./analytics-period";

describe("parseAnalyticsPeriod", () => {
  it.each(["30d", "90d", "all"])("accepts %s", (value) => {
    expect(parseAnalyticsPeriod(value)).toBe(value);
  });

  it.each([null, "", "7d", "nonsense"])("treats %s as all time", (value) => {
    expect(parseAnalyticsPeriod(value)).toBe("all");
  });
});
