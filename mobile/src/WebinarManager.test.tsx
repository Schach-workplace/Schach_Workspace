// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { WebinarManager } from "./WebinarManager";
import { client } from "./client";
import { confirmAction } from "./confirmAction";

vi.mock("./GluestackUI", () => ({
  TextInput: ({ value, accessibilityLabel, onChangeText }: any) =>
    <input aria-label={accessibilityLabel} value={value} onInput={e => onChangeText(e.currentTarget.value)} />,
  Box: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
}));
vi.mock("./ConnectUI", () => ({
  ui: {}, Sheet: ({ children }: any) => <div>{children}</div>,
  Action: ({ title, disabled, busy, onPress }: any) => <button disabled={disabled || busy} onClick={onPress}>{title}</button>,
}));
vi.mock("./confirmAction", () => ({ confirmAction: vi.fn() }));
vi.mock("./client", () => ({ client: { request: vi.fn(), generation: 1 } }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
let host: HTMLDivElement;
const request = vi.mocked(client.request);
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.resetAllMocks();
});
async function render(element: ReactNode) {
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root!.render(element));
}
async function click(title: string) {
  await act(async () => [...host.querySelectorAll("button")].find(b => b.textContent === title)!.click());
}
async function fill(label: string, value: string) {
  const field = host.querySelector<HTMLInputElement>('[aria-label="' + label + '"]')!;
  await act(async () => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const path = "/companies/co/conversations/room/webinar";
const onChanged = vi.fn(async () => {});
const webinar = { id: "w", version: 5, title: "QA", state: "open", questionsOpen: true, description: "", startsAt: "", registrationRequired: true };
function manager(planning = false, canManage = true) {
  return <WebinarManager state={{ webinar: planning ? null : webinar, registrations: 1, audienceCap: 9,
    registered: false, canManage, canRegister: false, full: false }} path={path}
    onChanged={onChanged} nameOf={() => "Demo"} userId="self" inCall={false} />;
}

it("keeps host controls private", async () => {
  await render(manager(false, false));
  expect(host.textContent).toBe("");
});
it("schedules in local time without silently rolling over invalid dates", async () => {
  await render(manager(true));
  await click("Plan a webinar");
  await fill("Webinar title", " Review ");
  await fill("Start date (YYYY-MM-DD)", "2027-02-29");
  await click("Schedule webinar");
  expect(request).not.toHaveBeenCalled();
  await fill("Start date (YYYY-MM-DD)", "2027-02-28");
  await fill("Local time (HH:mm)", "15:30");
  await click("Schedule webinar");
  expect(request).toHaveBeenCalledWith(path, "POST", { title: "Review", startsAt: new Date(2027, 1, 28, 15, 30).toISOString() });
  expect(onChanged).toHaveBeenCalledOnce();
});
it("fetches host notes on demand and discards them when collapsed", async () => {
  request.mockResolvedValue({ registrations: [{ userId: "demo", note: "Guest note" }] });
  await render(manager());
  await click("Manage webinar");
  await click("Registrations (1 of 9)");
  expect(request).toHaveBeenCalledWith(path + "/registrations");
  expect(host.textContent).toContain("Guest note");
  await click("Manage webinar");
  await click("Manage webinar");
  expect(host.textContent).not.toContain("Guest note");
});
it("requires confirmation to end and uses the current version for all changes", async () => {
  await render(manager());
  await click("Manage webinar");
  await click("Stop new questions");
  expect(request).toHaveBeenCalledWith(path, "PATCH", { expectedWebinarId: "w", expectedVersion: 5, questionsOpen: false });
  vi.mocked(confirmAction).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await click("Cancel webinar");
  expect(request).toHaveBeenCalledTimes(1);
  await click("Close webinar");
  expect(request).toHaveBeenCalledWith(path, "PATCH", { expectedWebinarId: "w", expectedVersion: 5, state: "closed" });
});
