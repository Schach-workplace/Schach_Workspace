// U-KPI-03: the weeks of a report.
import { describe, expect, it, vi } from "vitest";
import { periodWords, readWeeks, weeksOf } from "./reportWeeks";

const short = (from: string, to: string) => weeksOf({ from, to })?.map((week) => periodWords(week, { short: true }));

describe("weeksOf", () => {
  it("cuts the time into calendar weeks, Monday to Sunday", () => {
    expect(short("2026-12-01", "2026-12-23")).toEqual(["1 to 6 Dec", "7 to 13 Dec", "14 to 20 Dec", "21 to 23 Dec"]);
  });

  it("goes over the end of a month and of a year", () => {
    expect(short("2026-11-25", "2026-12-08")).toEqual(["25 to 29 Nov", "30 Nov to 6 Dec", "7 to 8 Dec"]);
    expect(short("2026-12-30", "2027-01-04")).toEqual(["30 Dec to 3 Jan", "4 Jan"]);
  });

  it("knows a time that starts on a Sunday or is one day long", () => {
    expect(short("2026-12-06", "2026-12-07")).toEqual(["6 Dec", "7 Dec"]);
    expect(short("2026-12-23", "2026-12-23")).toEqual(["23 Dec"]);
  });

  it("has at most six weeks: the longest month fits, a year uses the parts of the server", () => {
    // August 2027 starts on a Sunday
    expect(weeksOf({ from: "2027-08-01", to: "2027-08-31" })).toHaveLength(6);
    expect(weeksOf({ from: "2026-01-01", to: "2026-12-31" })).toBeNull();
  });
});

describe("readWeeks", () => {
  it("asks once for each week and adds nothing up", async () => {
    const weeks = weeksOf({ from: "2026-12-01", to: "2026-12-23" })!;
    const read = vi.fn(async ({ from }: { from: string }) => Number(from.slice(8)));
    expect(await readWeeks(weeks, read)).toEqual([1, 7, 14, 21]);
    expect(read.mock.calls.map(([week]) => week)).toEqual(weeks);
  });

  it("gives no numbers when one week fails", async () => {
    const weeks = weeksOf({ from: "2026-12-01", to: "2026-12-08" })!;
    await expect(
      readWeeks(weeks, async ({ from }) => {
        if (from === "2026-12-07") throw new Error("No answer");
        return 1;
      }),
    ).rejects.toThrow("No answer");
  });
});

describe("periodWords", () => {
  it("writes the time under the title", () => {
    expect(periodWords({ from: "2026-12-01", to: "2026-12-23" })).toBe("1 to 23 December 2026");
    expect(periodWords({ from: "2026-11-24", to: "2026-12-23" })).toBe("24 November to 23 December 2026");
    expect(periodWords({ from: "2026-12-20", to: "2027-01-04" })).toBe("20 December 2026 to 4 January 2027");
    expect(periodWords({ from: "2026-12-23", to: "2026-12-23" })).toBe("23 December 2026");
  });

  it("names the year beside a bar only when it is asked for", () => {
    expect(periodWords({ from: "2026-01-01", to: "2026-01-31" }, { short: true, year: true })).toBe("1 to 31 Jan 2026");
  });
});
