// @vitest-environment happy-dom
// G-MEET-C07: the repeat rule, its sentence and its limits.
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emptyMeetingForm, type MeetingForm } from "../../../../shared/communication/meetings";
import { meetingIssues } from "./meetingFormCheck";
import { RepeatFields } from "./RepeatFields";

vi.mock("../../client", () => ({ client: { request: vi.fn() } }));
vi.mock("../../ui/icons", () => {
  const Icon = () => createElement("i");
  return { icons: new Proxy({}, { get: () => Icon }) };
});
vi.mock("../../ui/Sheet", () => ({ Sheet: () => null }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return { ...web, Platform: { ...web.Platform, OS: "android" } };
});

const NOW = Date.parse("2026-12-24T06:00:00Z");
const base: MeetingForm = {
  ...emptyMeetingForm("Asia/Kolkata", "2026-12-28", NOW), kind: "recurring", title: "Site walk", conversationId: "room",
}; // a Monday
let form: MeetingForm;
function Probe({ start }: { start: MeetingForm }) {
  const [now, setNow] = useState(start);
  const errors = Object.fromEntries(meetingIssues(now, NOW).map(({ field, error }) => [field, error]));
  return (
    <RepeatFields
      form={now}
      set={(patch) => {
        form = { ...now, ...patch };
        setNow(form);
      }}
      errors={errors}
    />
  );
}
let root: Root;
let host: HTMLElement;
const show = (patch: Partial<MeetingForm> = {}) =>
  act(async () => root.render(<Probe start={{ ...base, ...patch }} />));
const press = (label: string) =>
  act(async () => {
    const button = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("starts with the day of the first meeting and says the result in one sentence", async () => {
  await show();
  expect(host.textContent).toContain("Every week on Mon, 10 times");
  await press("Thu");
  expect(form.byDay).toEqual(["MO", "TH"]);
  expect(host.textContent).toContain("Every week on Mon and Thu, 10 times");
});

it("needs the day of the first meeting", async () => {
  await show({ byDay: ["MO", "TH"] });
  await press("Mon");
  expect(host.textContent).toContain("The first day is a Monday. Choose it here too, or start on another day.");
  expect(host.textContent).not.toContain("Every week on");
});

it("asks for days only for weeks", async () => {
  await show();
  await press("Monthly");
  expect(host.querySelector('[aria-label="Thu"]')).toBeNull();
  expect(host.textContent).toContain("Every month, 10 times");
});

it("ends on a day", async () => {
  await show();
  await press("On a day");
  expect(form.end).toBe("until");
  expect(host.textContent).toContain("Last day");
  expect(host.textContent).not.toContain("Every week on");
});

it.each([
  [{ interval: "31" }, "from 1 to 30"],
  [{ count: "201" }, "from 1 to 200"],
  [{ end: "until", until: "2026-12-27" }, "after the first one"],
  [{ end: "until", until: "2029-12-28" }, "within two years"],
  [{ frequency: "daily", end: "until", until: "2028-12-01" }, "200 times"],
  [{ frequency: "monthly", count: "100" }, "two years at most"],
] as [Partial<MeetingForm>, string][])("says the limit of %o", async (patch, words) => {
  await show(patch);
  expect(host.textContent).toContain(words);
});
