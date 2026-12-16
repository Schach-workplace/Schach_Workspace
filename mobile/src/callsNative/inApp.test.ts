import { afterEach, describe, expect, it } from "vitest";
import { nativeCallMirror, resetNativeCalls } from "../../../shared/communication/nativeCallMirror";
import { nativelyRinging } from "./inApp";

describe("in-app modal and the native ring (fix round 1, I9)", () => {
  afterEach(() => resetNativeCalls("logout"));
  it("yields only to a native ring the OS confirmed it shows, or an answer in progress", () => {
    expect(nativelyRinging("c1")).toBe(false);
    nativeCallMirror.set({ callId: "c1", companyId: "co", state: "provisional" });
    expect(nativelyRinging("c1")).toBe(false);
    nativeCallMirror.set({ callId: "c1", companyId: "co", state: "ringing" });
    expect(nativelyRinging("c1")).toBe(true);
    nativeCallMirror.set({ callId: "c1", companyId: "co", state: "answering" });
    expect(nativelyRinging("c1")).toBe(true);
    nativeCallMirror.set({ callId: "c1", companyId: "co", state: "active" });
    expect(nativelyRinging("c1")).toBe(false);
  });
});
