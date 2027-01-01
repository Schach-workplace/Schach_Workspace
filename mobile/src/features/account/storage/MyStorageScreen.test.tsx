// @vitest-environment happy-dom
// My storage: what is used, saving, and deleting for everybody only after the caution. Also several at once.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { minutesText, recapText, storageDeleteCaution, storageNotesText, transcriptText, type StorageItem } from "../../../../../shared/communication/storage";
import { MyStorageScreen } from "./MyStorageScreen";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  request: vi.fn(),
  save: vi.fn(async (_file: { path: string; name: string; text?: () => Promise<string> }) => {}),
  say: vi.fn(),
  push: vi.fn(),
}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("../../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/PageFrame", () => ({
  PageFrame: ({ strip, children }: { strip?: ReactNode; children?: ReactNode }) => createElement("main", {}, children, strip),
}));
vi.mock("../../chat/viewer/useFileActions", () => ({ useFileActions: () => ({ save: env.save }) }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../../ui/Sheet", () => ({
  Sheet: ({ open, title, children, actions, error }: { open: boolean; title: string; children?: ReactNode; actions?: ReactNode; error?: string }) =>
    open ? createElement("aside", { "aria-label": title }, title, error, children, actions) : null,
}));
vi.mock("../../../ui/icons", () => ({ icons: new Proxy({}, { get: () => () => null }) }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
  };
});

const plan: StorageItem = {
  type: "file", id: "med_1", kind: "document", name: "plan.pdf", size: 2_097_152, createdAt: "2027-01-01T08:00:00Z",
  conversationId: "con_1", messageId: "msg_1", roomTitle: "Site team", canOpen: true,
};
const recap: StorageItem = {
  type: "recap", id: "rcp_1", kind: "notes", name: "Site review", size: 900, createdAt: "2026-12-31T08:00:00Z",
  conversationId: "con_1", callId: "call_1", roomTitle: "Site team", canOpen: true,
};
const old: StorageItem = { ...plan, id: "med_2", name: "old.pdf", roomTitle: undefined, canOpen: false };

let root: Root;
let host: HTMLElement;
let now = 0;
let items: StorageItem[] = [];
const answer = async (path: string, method?: string) => {
  if (method === "DELETE") {
    items = items.filter(({ id }) => !path.endsWith(id));
    return { ok: true };
  }
  return { limitBytes: 5 * 1024 ** 3, usedBytes: 1_288_490_189, kinds: [{ kind: "document", count: 2, bytes: 4_194_304 }], items };
};
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockImplementation(() => (now += 1000));
  items = [plan, recap, old];
  env.request.mockReset().mockImplementation(answer);
  env.w = { company: "c", foreground: true, policyEpoch: 1, session: { user: { id: "me" } } };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<MyStorageScreen />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
const by = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (what: HTMLElement | null | undefined) => act(async () => what!.click());
const button = (label: string) =>
  [...host.querySelectorAll<HTMLElement>('[role="button"],button')].find((one) => (one.getAttribute("aria-label") ?? one.textContent) === label);
const deletes = () => env.request.mock.calls.filter(([, method]) => method === "DELETE").map(([path]) => path);

it("shows what is used and what is free", () => {
  expect(by("storage-sums")!.textContent).toContain("1.2 GB of 5 GB used");
  expect(by("storage-sums")!.textContent).toContain("3.8 GB free");
  expect(by("storage-item-1")!.getAttribute("aria-label")).toContain("Recap of Site review");
});

it("saves a file from its address and notes as a text", async () => {
  await press(by("storage-item-0"));
  await press(by("storage-save"));
  expect(env.save.mock.calls[0][0]).toEqual({ path: "/companies/c/conversations/con_1/media/med_1/download", name: "plan.pdf" });
  await press(by("storage-item-1"));
  await press(by("storage-save"));
  const { name, text } = env.save.mock.calls[1][0];
  expect(name).toBe("Recap of Site review, 31 Dec 2026.txt");
  env.request.mockResolvedValueOnce({ recap: { summary: [{ text: "We agreed." }], items: [] } });
  expect(await text!()).toContain("- We agreed.");
  expect(env.request).toHaveBeenLastCalledWith("/companies/c/calls/call_1/recaps/rcp_1");
});

it("offers only Delete for a chat that the person left", async () => {
  await press(by("storage-item-2"));
  expect(by("storage-save")).toBeNull();
  expect(by("storage-open-chat")).toBeNull();
  expect(by("storage-delete")).not.toBeNull();
});

it("deletes only after the caution", async () => {
  await press(by("storage-item-0"));
  await press(by("storage-delete"));
  expect(host.textContent).toContain("Delete this file for everybody?");
  expect(host.textContent).toContain("It is deleted for everybody, not only for you.");
  expect(host.textContent).toContain("You cannot undo this.");
  await press(button("Keep"));
  expect(deletes()).toEqual([]);
  await press(by("storage-item-0"));
  await press(by("storage-delete"));
  await press(button("Delete"));
  expect(deletes()).toEqual(["/companies/c/storage/file/med_1"]);
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Deleted", detail: "You got back 2.0 MB." });
  expect(host.textContent).not.toContain("plan.pdf");
});

it("deletes several, and says what the server refused", async () => {
  env.request.mockImplementation(async (path: string, method?: string) => {
    if (method === "DELETE" && path.endsWith("rcp_1")) throw Object.assign(new Error("Your company keeps this recap."), { status: 409 });
    return answer(path, method);
  });
  await press(by("storage-choose"));
  await press(by("storage-delete-chosen"));
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Nothing is chosen" }));
  await press(by("storage-item-0"));
  await press(by("storage-item-1"));
  await press(by("storage-delete-chosen"));
  await press(button("Delete 2"));
  expect(deletes()).toHaveLength(2);
  expect(host.textContent).toContain("1 not deleted. Your company keeps this recap.");
});

it("asks for one kind", async () => {
  await press(by("storage-kind-recording"));
  expect(env.request).toHaveBeenLastCalledWith("/companies/c/storage?kind=recording&sort=new");
});

it("writes the notes of a meeting as plain words", async () => {
  expect(storageDeleteCaution([recap, plan]).title).toBe("Delete 2 things for everybody?");
  expect(transcriptText("T", [
    { startMs: 65_000, speakerName: "Meera", text: "Yes.", consentState: "granted" },
    { startMs: 70_000, speakerName: "", text: "secret", consentState: "withdrawn" },
  ])).toBe("T\n\n[01:05] Meera: Yes.\n[01:10] Unknown person: (not shown: this person did not agree)\n");
  expect(recapText("R", { summary: [], items: [{ id: "1", title: "Send", description: "", segmentIds: [], ownerId: "", dueDate: "2027-01-05", task: { state: "none" } }] }))
    .toContain("Next steps\n- Send (until 2027-01-05)");
  const get = vi.fn()
    .mockResolvedValueOnce({ transcript: null, segments: [], next: 5 })
    .mockResolvedValueOnce({ transcript: null, segments: [], next: 0 });
  await storageNotesText({ ...recap, type: "transcript", id: "cap_1" }, get);
  expect(get.mock.calls.map(([path]) => path)).toEqual(["/transcripts/cap_1", "/transcripts/cap_1?after=5"]);
});

it("writes the minutes of a meeting as one text file", () => {
  const item = (id: string, title: string, extra = {}) =>
    ({ id, title, description: "", segmentIds: [], ownerId: "", dueDate: "", task: { state: "none" as const }, ...extra });
  const ready = { state: "ready" as const, summary: true, checked: false, gaps: 0 };
  expect(minutesText({
    title: "Minutes of Site review",
    startedAt: "2027-01-01T12:00:00Z",
    people: ["Asha", "", "Meera"],
    minutes: { ...ready, gaps: 2 },
    recap: {
      summary: [{ text: "The plan is agreed.", segmentIds: [] }],
      items: [
        item("1", "Send the plan", { ownerId: "asha", dueDate: "2027-01-05", description: "To the client." }),
        item("2", "Book the hall", { ownerId: "gone" }),
        item("3", "Order the cement", { dueDate: "2027-01-08" }),
        item("4", "Call the client", { ownerId: "asha" }),
      ],
    },
    ownerName: (id) => (id === "asha" ? "Asha" : ""),
    lines: [
      { startMs: 65_000, speakerName: "Meera", text: "Yes.", consentState: "granted" },
      { startMs: 3_725_000, speakerName: "", text: "secret", consentState: "withdrawn" },
    ],
  })).toBe([
    "Written by the computer. Not checked by a person. 2 parts could not be written down.",
    "",
    "Minutes of Site review",
    "1 Jan 2027",
    "",
    "People",
    "- Asha",
    "- Meera",
    "",
    "What was agreed",
    "- The plan is agreed.",
    "",
    "Next steps",
    "- Send the plan (Asha, until 2027-01-05)",
    "  To the client.",
    "- Book the hall",
    "- Order the cement (until 2027-01-08)",
    "- Call the client (Asha)",
    "",
    "Written record",
    "[01:05] Meera: Yes.",
    "[1:02:05] Unknown person: (not shown: this person did not agree)",
    "",
  ].join("\n"));
  // Only the written record: no empty headings, and the note says why.
  expect(minutesText({ title: "M", minutes: { ...ready, summary: false, checked: true }, lines: [{ startMs: 0, speakerName: "Asha", text: "Hello.", consentState: "granted" }] }))
    .toBe("Only the written record. The summary could not be made.\n\nM\n\nWritten record\n[00:00] Asha: Hello.\n");
  // Checked by the host and nothing missing: no note; a date that cannot be read is left out.
  expect(minutesText({ title: "M", startedAt: "soon", minutes: { ...ready, checked: true }, recap: null })).toBe("M\n");
});
