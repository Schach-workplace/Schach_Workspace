import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { printPage } from "./reportPrinter.android";

const fixture = vi.hoisted(() => ({
  render: vi.fn(), print: vi.fn(), remove: vi.fn(), unsubscribe: vi.fn(),
  state: { currentState: "active" },
  listener: undefined as ((state: string) => void) | undefined,
}));

vi.mock("expo-print", () => ({ printAsync: fixture.print, printToFileAsync: fixture.render }));
vi.mock("expo-file-system", () => ({
  File: class { exists = true; delete = fixture.remove; },
}));
vi.mock("react-native", () => ({
  AppState: {
    get currentState() { return fixture.state.currentState; },
    addEventListener: (_event: string, listener: (state: string) => void) => {
      fixture.listener = listener;
      return { remove: fixture.unsubscribe };
    },
  },
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  fixture.state.currentState = "active";
  fixture.listener = undefined;
  fixture.render.mockResolvedValue({ uri: "file:///cache/fixture.pdf" });
});

afterEach(() => vi.useRealTimers());

it("keeps the reviewed PDF available to the system preview and cleans it on return", async () => {
  await printPage("<p>Reviewed</p>", () => true);
  expect(fixture.render).toHaveBeenCalledWith({ html: "<p>Reviewed</p>" });
  expect(fixture.print).toHaveBeenCalledWith({ uri: "file:///cache/fixture.pdf" });
  expect(fixture.remove).not.toHaveBeenCalled();
  fixture.listener?.("background");
  fixture.listener?.("active");
  vi.runAllTimers();
  expect(fixture.remove).toHaveBeenCalledOnce();
  expect(fixture.unsubscribe).toHaveBeenCalledOnce();
});

it("discards the PDF when the workspace becomes stale during rendering", async () => {
  let authorized = true;
  fixture.render.mockImplementation(async () => {
    authorized = false;
    return { uri: "file:///cache/fixture.pdf" };
  });
  await printPage("report", () => authorized);
  expect(fixture.print).not.toHaveBeenCalled();
  expect(fixture.remove).toHaveBeenCalledOnce();
});

it("propagates launch errors after removing its own cache file", async () => {
  fixture.print.mockRejectedValueOnce(new Error("Activity lost"));
  await expect(printPage("report", () => true)).rejects.toThrow("Activity lost");
  expect(fixture.remove).toHaveBeenCalledOnce();
  expect(fixture.unsubscribe).toHaveBeenCalledOnce();
});

it("bounds cleanup when a print service never changes AppState", async () => {
  await printPage("report", () => true);
  vi.advanceTimersByTime(60 * 60_000 - 1);
  expect(fixture.remove).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(fixture.remove).toHaveBeenCalledOnce();
  expect(fixture.unsubscribe).toHaveBeenCalledOnce();
});

it("keeps the file available when an unusually long print preview is still open", async () => {
  await printPage("report", () => true);
  fixture.state.currentState = "background";
  vi.runAllTimers();
  expect(fixture.remove).not.toHaveBeenCalled();
  expect(fixture.unsubscribe).toHaveBeenCalledOnce();
});
