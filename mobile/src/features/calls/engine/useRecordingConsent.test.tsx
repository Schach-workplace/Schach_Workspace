// @vitest-environment happy-dom
// T044: the question before a recorded call waits for one clear answer.
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { CallRecordingStatus, CallRecordingView } from "../../../../../shared/communication/callRecording";
import { useRecordingConsent } from "./useRecordingConsent";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const status = (id: string): CallRecordingStatus => ({ recording: { id } as CallRecordingView, canRecord: false, available: true });
let root: Root;
let consent: ReturnType<typeof useRecordingConsent>;
function Probe() {
  const value = useRecordingConsent();
  useLayoutEffect(() => {
    consent = value;
  });
  return null;
}
const ask = async (id: string) => {
  let answer!: Promise<string>;
  await act(async () => {
    answer = consent.ask(status(id));
  });
  return { answer };
};

beforeEach(async () => {
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
});
afterEach(() => act(async () => root.unmount()));

it.each(["granted", "declined", "dismissed"] as const)("shows the question and gives the answer back: %s", async (value) => {
  expect(consent.view).toBeNull();
  const { answer } = await ask("r1");
  expect(consent.view).toMatchObject({ id: "r1" });
  await act(async () => consent.answer(value));
  expect(consent.view).toBeNull();
  await expect(answer).resolves.toBe(value);
});

it("takes a second question as no answer to the first one", async () => {
  const first = await ask("r1");
  const second = await ask("r2");
  await expect(first.answer).resolves.toBe("dismissed");
  expect(consent.view).toMatchObject({ id: "r2" });
  await act(async () => consent.answer("granted"));
  await expect(second.answer).resolves.toBe("granted");
});

it("does not decide for the person when the page goes away", async () => {
  const { answer } = await ask("r1");
  await act(async () => root.unmount());
  await expect(answer).resolves.toBe("dismissed");
  root = createRoot(document.createElement("div"));
});
