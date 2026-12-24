// @vitest-environment happy-dom
import { act, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import MeetingRoute from "./app/meeting/[id]";

const fixture = vi.hoisted(() => ({
  workspace: {
    company: "qa-company", session: { user: { id: "demo" } } as { user: { id: string } } | null,
    policyEpoch: 1, foreground: true, restoring: false,
  },
  params: { company: "qa-company", id: "meeting", occurrence: "occurrence" } as Record<string, string>,
  focus: undefined as (() => void | (() => void)) | undefined,
}));

vi.mock("expo-router", () => ({
  Redirect: ({ href }: { href: string }) => <div data-redirect={href} />,
  useLocalSearchParams: () => fixture.params,
  useFocusEffect: (callback: () => void | (() => void)) =>
    useEffect(() => {
      fixture.focus = callback;
      return callback();
    }, [callback]),
}));
vi.mock("./features/shell/WorkspaceProvider", () => ({ useWorkspace: () => fixture.workspace }));
// The arrow back and the safe edges belong to the frame: PageFrame.test.tsx
vi.mock("./features/shell/PageFrame", () => ({
  PageFrame: ({ page, id, children }: { page: string; id: string; children: ReactNode }) => (
    <main data-page={page} data-id={id}>{children}</main>
  ),
}));
vi.mock("./ui/Loading", () => ({ Loading: ({ label }: { label: string }) => <p>{label}</p> }));
vi.mock("./features/meetings/MeetingDetailScreen", () => ({
  MeetingDetailScreen: ({ meetingId, occurrenceId, initialPanel }: Record<string, string | undefined>) => (
    <div data-meeting={meetingId} data-date={occurrenceId} data-panel={initialPanel ?? "none"} />
  ),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: ReturnType<typeof createRoot> | undefined;
afterEach(() => {
  act(() => root?.unmount());
  fixture.params = { company: "qa-company", id: "meeting", occurrence: "occurrence" };
  Object.assign(fixture.workspace, { foreground: true, restoring: false, session: { user: { id: "demo" } } });
});

async function render() {
  const host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root!.render(<MeetingRoute />));
  return host;
}
const shown = (host: HTMLElement) => host.querySelector<HTMLElement>("[data-meeting]")?.dataset;

it("opens the meeting on the date of the link", async () => {
  expect(shown(await render())).toMatchObject({ meeting: "meeting", date: "occurrence", panel: "none" });
});

it.each([["join", "join"], ["lobby", "lobby"], ["link", "link"], ["other", "none"]])(
  "opens the panel %s of a notice as %s", async (panel, opened) => {
    fixture.params = { ...fixture.params, panel };
    expect(shown(await render())).toMatchObject({ panel: opened });
  });

it("does not open the panel again after another page", async () => {
  fixture.params = { ...fixture.params, panel: "join" };
  const host = await render();
  // The page under a chat gets the focus again
  await act(async () => {
    const leave = fixture.focus!();
    if (leave) leave();
  });
  expect(shown(host)).toBeUndefined();
  await act(async () => void fixture.focus!());
  expect(shown(host)).toMatchObject({ panel: "none" });
});

it("rejects a meeting link for another company before showing its content", async () => {
  fixture.params = { ...fixture.params, company: "other" };
  const host = await render();
  expect(host.querySelector('[data-redirect="/(tabs)/work"]')).not.toBeNull();
  expect(host.querySelector("[data-meeting]")).toBeNull();
});

it("shows nothing of the meeting without a session, while it is checked and in the background", async () => {
  fixture.workspace.session = null;
  const host = await render();
  expect(host.querySelector('[data-redirect="/login"]')).not.toBeNull();

  fixture.workspace.restoring = true;
  await act(async () => root!.render(<MeetingRoute key="restoring" />));
  expect(host.textContent).toBe("Checking your session");

  Object.assign(fixture.workspace, { restoring: false, session: { user: { id: "demo" } }, foreground: false });
  await act(async () => root!.render(<MeetingRoute key="away" />));
  expect(host.querySelector('main[data-page="/meeting/[id]"][data-id="meeting"]')?.textContent).toBe("Checking your access");
  expect(host.querySelector("[data-meeting]")).toBeNull();
});
