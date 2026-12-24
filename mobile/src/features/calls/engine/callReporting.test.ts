import { beforeEach, expect, it, vi } from "vitest";
import type { CallConnection } from "../../shell/workspaceTypes";
import { callReporterFor, disconnectText, isCallGone } from "./callReporting";
import { grantPublishSources } from "./publishSources";

const request = vi.hoisted(() => vi.fn());
vi.mock("../../../client", () => ({ client: { request } }));

const connection: CallConnection = {
  token: "t",
  url: "u",
  deviceId: "phone",
  participant: { reservationId: "seat" },
  call: { id: "call", kind: "audio", version: 1 },
};
beforeEach(() => {
  request.mockReset().mockResolvedValue({});
});

it("reports for the place this phone holds, and only then", async () => {
  await callReporterFor("c", connection)?.report("left", "user_left");
  expect(request).toHaveBeenCalledExactlyOnceWith("/companies/c/calls/call/participant", "POST", {
    deviceId: "phone", reservationId: "seat", seq: 1, event: "left", reason: "user_left",
  });
  expect(callReporterFor("", connection)).toBeUndefined();
  expect(callReporterFor("c", null)).toBeUndefined();
  expect(callReporterFor("c", { ...connection, participant: undefined })).toBeUndefined();
});

it("stops when the server says that the place is gone, and goes on after any other failure", async () => {
  const reporter = callReporterFor("c", connection)!;
  request.mockRejectedValueOnce(new Error("offline"));
  await reporter.report("media_active");
  expect(reporter.closed).toBe(false);
  request.mockRejectedValueOnce(Object.assign(new Error("moved"), { code: "handed_off" }));
  await reporter.report("reconnecting", "network_lost");
  expect(reporter.closed).toBe(true);
  await reporter.report("left");
  expect(request).toHaveBeenCalledTimes(2);
  expect(isCallGone({ code: "call_ended" })).toBe(true);
  expect(isCallGone({ code: "validation" })).toBe(false);
  expect(isCallGone(null)).toBe(false);
});

it("says why the call went away", () => {
  expect(disconnectText("Alpha", 5)).toBe("The call in Alpha has ended.");
  expect(disconnectText("Alpha", 10)).toBe("The call in Alpha has ended.");
  expect(disconnectText("Alpha", 4)).toBe("You were removed from the call in Alpha.");
  for (const reason of [undefined, 3, 9])
    expect(disconnectText("Alpha", reason)).toBe("You were disconnected from the call in Alpha. You can join again in its chat.");
});

it("reads what a person may send, and knows an older server from an empty list", () => {
  const meeting = { meetingId: "m", occurrenceId: "o", publishSources: ["camera"] };
  expect(grantPublishSources({ publish: { sources: ["microphone", 7] }, meeting })).toEqual(["microphone"]);
  expect(grantPublishSources({ publish: { sources: [] } })).toEqual([]);
  expect(grantPublishSources({ meeting })).toEqual(["camera"]);
  expect(grantPublishSources({})).toBeUndefined();
});
