// @vitest-environment happy-dom
// One presenter at a time. Stop always works, also without internet, and the server hears it later.
import { act, useLayoutEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createShareController, type ShareState } from "../../../../../shared/communication/callScreenShare";
import type { ScreenShare } from "../../calls/engine/useScreenShare";
import { usePresenter, type Presenter } from "./usePresenter";

const env = vi.hoisted(() => ({
  request: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({})),
  permissions: { canPublish: true, canPublishSources: [] as number[] },
  show: vi.fn(async () => {}),
  hide: vi.fn(async () => {}),
  Refused: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../../client", () => ({ client: { requestCall: env.request }, NativeApiError: env.Refused }));
vi.mock("@livekit/react-native", () => ({ useLocalParticipantPermissions: () => env.permissions }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let presenter: Presenter;
let share: ScreenShare;
function Probe({ presenterId, connected = true }: { presenterId?: string; connected?: boolean }) {
  const [state, setState] = useState<ShareState>({ status: "idle", notice: "" });
  const [controller] = useState(() =>
    createShareController({ start: env.show, stop: env.hide }, { allowed: () => true, onState: setState }),
  );
  const now = {
    capability: { visible: true, supported: true, limitation: "" },
    pickerReady: true,
    connected,
    guidance: "",
    controller,
    state,
  } as unknown as ScreenShare;
  const value = usePresenter({ company: "c1", callId: "call 1", me: "me", presenterId, connected, share: now });
  useLayoutEffect(() => {
    presenter = value;
    share = now;
  });
  return null;
}
const draw = (props: { presenterId?: string; connected?: boolean } = { presenterId: "" }) =>
  act(async () => root.render(<Probe {...props} />));
const sent = () => env.request.mock.calls.map((call) => call[2]);

beforeEach(() => {
  env.request.mockReset().mockResolvedValue({});
  env.show.mockReset().mockResolvedValue(undefined);
  env.hide.mockReset().mockResolvedValue(undefined);
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

it("asks the server first, then shows the screen, then says when it stops", async () => {
  env.show.mockImplementation(async () => {
    expect(sent()).toEqual([{ action: "start" }]);
  });
  await draw();
  await act(async () => void (await presenter.start()));
  expect(presenter.presenting).toBe(true);
  await act(async () => presenter.stop());
  expect(env.hide).toHaveBeenCalledOnce();
  expect(presenter.presenting).toBe(false);
  expect(sent()).toEqual([{ action: "start" }, { action: "stop" }]);
});

it("names the person whose screen goes away", async () => {
  await draw({ presenterId: "rohan" });
  expect(presenter.otherId).toBe("rohan");
  await act(async () => void (await presenter.start(presenter.otherId)));
  expect(sent()).toEqual([{ action: "start", replaces: "rohan" }]);
});

it("shows nothing when somebody else was faster", async () => {
  env.request.mockRejectedValueOnce(new env.Refused(409, "already_presenting", "Someone else is presenting now."));
  await draw();
  await act(async () => expect(await presenter.start()).toBe(false));
  expect(env.show).not.toHaveBeenCalled();
  expect(presenter.problem).toBe("Somebody else presents now.");
});

it("gives the place back when the person refuses the question of the phone", async () => {
  env.show.mockRejectedValueOnce(Object.assign(new Error("no"), { name: "NotAllowedError" }));
  await draw();
  await act(async () => expect(await presenter.start()).toBe(false));
  expect(sent()).toEqual([{ action: "start" }, { action: "stop" }]);
  expect(presenter.presenting).toBe(false);
});

it("tells the server also when the phone itself ended the share", async () => {
  await draw();
  await act(async () => void (await presenter.start()));
  await act(async () => share.controller.ended("system"));
  expect(sent().at(-1)).toEqual({ action: "stop" });
});

it("stops without internet, and says it again when the call is connected", async () => {
  await draw();
  await act(async () => void (await presenter.start()));
  env.request.mockRejectedValueOnce(new TypeError("Network request failed"));
  await draw({ presenterId: "", connected: false });
  await act(async () => presenter.stop());
  expect(presenter.presenting).toBe(false);
  expect(env.request).toHaveBeenCalledTimes(2);
  await draw({ presenterId: "me", connected: true });
  expect(sent()).toEqual([{ action: "start" }, { action: "stop" }, { action: "stop" }]);
});

it("shares as before on a server that knows no presenter", async () => {
  await draw({});
  expect(presenter.oneAtATime).toBe(false);
  await act(async () => void (await presenter.start()));
  expect(presenter.presenting).toBe(true);
  await act(async () => presenter.stop());
  expect(env.request).not.toHaveBeenCalled();
});
