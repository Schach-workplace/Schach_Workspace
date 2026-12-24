// @vitest-environment happy-dom
// U-KPI-06: each state of a report file has one text and one button, and each error one simple sentence.
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ExportJob } from "../../../../shared/reports/types";
import { changeWords, copyErrorText, copyPeriod, fileState, metricText } from "./copyWords";
import { olderCopies, type SeenCopy } from "./seenCopies";

vi.mock("../../ramInput", () => ({ useRamInput: () => [[], () => {}] }));
vi.mock("../../ui/icons", () => ({ icons: new Proxy({}, { get: () => () => createElement("i") }) }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
vi.mock("react-native", async () => vi.importActual("react-native-web"));

const ZONE = "Asia/Kolkata";
const NOW = Date.parse("2026-12-23T12:00:00Z");
const fresh = { expiresAt: "2026-12-24T06:30:00Z" };
const job = (state: ExportJob["state"]) => ({ state });

describe("the file", () => {
  it.each([
    [undefined, null, "No file yet", "Make the file", "make"],
    [job("queued"), null, "Waiting", "Stop", "stop"],
    [job("running"), null, "We make your file", "Stop", "stop"],
    [job("ready"), fresh, "Ready", "Share file", "share"],
    [job("ready"), { expiresAt: "2026-12-23T11:59:59Z" }, "Too old, make a new one", "Make a new file", "make"],
    [job("ready"), null, "Too old, make a new one", "Make a new file", "make"],
    [job("expired"), null, "Too old, make a new one", "Make a new file", "make"],
    [job("failed"), null, "Did not work", "Try again", "make"],
    [job("cancelled"), null, "Stopped", "Try again", "make"],
  ])("%o with %o says %s and offers %s", (one, artifact, title, button, step) => {
    const state = fileState(one, artifact, NOW, ZONE);
    expect(state).toMatchObject({ title, button, step });
    expect(state.detail).not.toBe("");
  });

  it("says until when it can be shared, on the clock of the company", () => {
    expect(fileState(job("ready"), fresh, NOW, ZONE).detail).toBe("You can share it until 24 December 2026, 12:00 pm.");
  });

  it("does not show a state that the app does not know", () => {
    expect(fileState({ state: "new_state" as ExportJob["state"] }, null, NOW, ZONE).title).toBe("Did not work");
  });
});

describe("errors", () => {
  it.each([
    [{ status: 429, code: "rate_limited" }, "You made many reports in the last hour. Try again later."],
    [{ status: 400, code: "range_too_large" }, "This report is too big. Choose a shorter time."],
    [{ status: 404, code: "not_found" }, "This is not available any more."],
    [{ status: 409, code: "access_changed" }, "This is not available any more."],
    [{ status: 400, code: "invalid" }, "It did not work. Check the time and the filters, then try again."],
  ])("%o", (error, words) => expect(copyErrorText(error)).toBe(words));

  it("does not say that it failed when no answer came", () => {
    expect(copyErrorText(new Error("Lost"))).toBeNull();
    expect(copyErrorText({ status: 0, code: "network" })).toBeNull();
    expect(copyErrorText({ status: 502 })).toBeNull();
  });
});

describe("the time of a copy", () => {
  it.each([
    ["a time that is over", "2026-11-01", "2026-11-30", "2026-11-01", "2026-11-30", false],
    ["this month", "2026-12-01", "2026-12-23", "2026-12-01", "2026-12-22", true],
    ["only today", "2026-12-23", "2026-12-23", "2026-11-01", "2026-11-30", true],
  ])("%s", (_name, from, to, copyFrom, copyTo, noted) => {
    const copy = copyPeriod({ from, to }, "2026-12-23");
    expect(copy).toMatchObject({ from: copyFrom, to: copyTo });
    expect(!!copy.note).toBe(noted);
  });
});

it("writes numbers and changes in simple words", () => {
  expect(metricText({ unit: "percent", rate: null, value: 0 })).toBe("Not known");
  expect(metricText({ unit: "percent", rate: 75, value: 3 })).toBe("75%");
  expect(metricText({ unit: "hours", rate: null, value: 4.5 })).toBe("4.5 hours");
  expect(changeWords("count", 3, null)).toBe("+3");
  expect(changeWords("count", 0, null)).toBe("Same");
  expect(changeWords("hours", -1.5, null)).toBe("-1.5 hours");
  expect(changeWords("percent", 0, 5)).toBe("+5 points");
  expect(changeWords("percent", 0, null)).toBe("Not known");
});

it("compares only with older copies of the same people, department and project", () => {
  const copy = (id: string, generatedAt: string, departmentId = ""): SeenCopy => ({
    id,
    generatedAt,
    request: {
      from: "2026-11-01",
      to: "2026-11-30",
      reportZone: ZONE,
      basis: "task_history_v1",
      filters: { ownerId: "", departmentId, projectId: "" },
    },
  });
  const now = copy("now", "2026-12-23T12:00:00Z");
  const seen = [
    now,
    copy("old", "2026-12-20T12:00:00Z"),
    copy("newer", "2026-12-23T13:00:00Z"),
    copy("other", "2026-12-20T12:00:00Z", "finance"),
    copy("last", "2026-12-22T12:00:00Z"),
  ];
  expect(olderCopies(seen, now).map(({ id }) => id)).toEqual(["last", "old"]);
});
