// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const env = vi.hoisted(() => ({ link: null as string | null, os: "android", emit: vi.fn() }));
vi.mock("react-native", () => ({ Platform: { get OS() { return env.os; } }, DeviceEventEmitter: { emit: env.emit } }));
vi.mock("expo-linking", () => ({ getLinkingURL: () => env.link, clearInitialURL: () => void (env.link = null) }));

/** One start of the app. */
async function start(link: string | null, heard?: string) {
  env.link = link;
  const { linkHandled, useLateLink } = await import("./lateLink");
  if (heard) linkHandled(heard);
  function Page() {
    useLateLink();
    return null;
  }
  const show = async () => {
    await act(async () => createRoot(document.createElement("div")).render(<Page />));
    await new Promise((done) => setTimeout(done, 5));
  };
  await show();
  return show;
}
beforeEach(() => {
  vi.resetModules();
  env.emit.mockClear();
  env.os = "android";
});

it("hands over a link that came while the app started, once", async () => {
  const again = await start("workspace://chat/one");
  expect(env.emit).toHaveBeenCalledExactlyOnceWith("url", { url: "workspace://chat/one" });
  env.link = "workspace://chat/two";
  await again();
  expect(env.emit).toHaveBeenCalledOnce();
});

it("does not open a link twice that the pages know", async () => {
  await start("workspace://chat/one", "workspace://chat/one");
  await start(null);
  expect(env.emit).not.toHaveBeenCalled();
});

it("hands over the second link when the app was opened by another one", async () => {
  await start("workspace://chat/two", "workspace://chat/one");
  expect(env.emit).toHaveBeenCalledExactlyOnceWith("url", { url: "workspace://chat/two" });
});

it("leaves the iPhone alone, which keeps such a link itself", async () => {
  env.os = "ios";
  await start("workspace://chat/one");
  expect(env.emit).not.toHaveBeenCalled();
});
