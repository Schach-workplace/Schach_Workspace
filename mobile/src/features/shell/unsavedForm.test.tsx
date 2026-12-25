// @vitest-environment happy-dom
// C-SHELL-06: typed text in an old form is never lost without a question.
import { act, useEffect, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keptForms } from "./keepForm";
import { LeaveForm } from "./LeaveForm";
import { UnsavedFormPage, useAsksItself, useUnsavedForm } from "./unsavedForm";

const env = vi.hoisted(() => ({
  blocked: false,
  leave: (_options: { repeat: () => void }) => {},
  sheet: null as { leave: () => void; stay: () => void } | null,
}));
vi.mock("expo-router", () => ({
  usePreventRemove: (blocked: boolean, callback: typeof env.leave) => {
    useEffect(() => {
      env.leave = callback;
      env.blocked = blocked;
      return () => {
        env.blocked = false;
      };
    }, [blocked, callback]);
  },
}));
vi.mock("../../ui/ConfirmSheet", () => ({
  ConfirmSheet: ({ open, onConfirm, onClose }: { open: boolean; onConfirm: () => void; onClose: () => void }) => {
    env.sheet = open ? { leave: onConfirm, stay: onClose } : null;
    return null;
  },
}));

let sent = () => {};
function Form({ typed }: { typed: boolean }) {
  const done = useUnsavedForm(typed);
  useLayoutEffect(() => {
    sent = done;
  });
  return null;
}

let root: Root;
const show = (...forms: boolean[]) =>
  act(async () =>
    root.render(
      <UnsavedFormPage>
        {forms.map((typed, index) => (
          <Form key={index} typed={typed} />
        ))}
        <LeaveForm />
      </UnsavedFormPage>,
    ),
  );
/** The tab bar, the back key or the swipe wants to close the page. */
const close = async () => {
  const repeat = vi.fn();
  await act(async () => env.leave({ repeat }));
  return repeat;
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  keptForms.clear();
});

it("holds the page only while something is typed", async () => {
  await show(false);
  expect(env.blocked).toBe(false);
  expect(keptForms.unsaved).toBe(false);
  await show(true);
  expect(env.blocked).toBe(true);
  // The company sheet asks because of this
  expect(keptForms.unsaved).toBe(true);
  await show(false);
  expect(env.blocked).toBe(false);
  expect(keptForms.unsaved).toBe(false);
});

it("stays with Keep writing and closes on Leave", async () => {
  await show(true);
  expect(await close()).not.toHaveBeenCalled();
  await act(async () => env.sheet!.stay());
  expect(env.sheet).toBeNull();
  expect(env.blocked).toBe(true);
  const repeat = await close();
  await act(async () => env.sheet!.leave());
  expect(repeat).toHaveBeenCalledOnce();
  expect(env.blocked).toBe(false);
});

it("leaves the question to a page that asks itself", async () => {
  function Page() {
    useAsksItself();
    return <Form typed />;
  }
  await act(async () =>
    root.render(
      <UnsavedFormPage>
        <Page />
        <LeaveForm />
      </UnsavedFormPage>,
    ),
  );
  expect(env.blocked).toBe(false);
  expect(keptForms.unsaved).toBe(true);
});

it("does not ask after the form was sent", async () => {
  await show(true);
  sent();
  expect(await close()).toHaveBeenCalledOnce();
  expect(env.sheet).toBeNull();
});

it("does not hold a page whose text was cleared with the access", async () => {
  await show(true);
  keptForms.clear();
  expect(await close()).toHaveBeenCalledOnce();
  expect(env.sheet).toBeNull();
});

it("asks while one of two forms is not sent", async () => {
  await show(true, true);
  sent();
  await close();
  expect(env.sheet).not.toBeNull();
  await show(true, false);
  expect(env.blocked).toBe(true);
});

it("forgets the form when it goes away", async () => {
  await show(true);
  await show();
  expect(env.blocked).toBe(false);
  expect(keptForms.unsaved).toBe(false);
});

it("still tells the company sheet about a form in a tab, which stays open", async () => {
  await act(async () =>
    root.render(
      <>
        <Form typed />
        <LeaveForm />
      </>,
    ),
  );
  expect(env.blocked).toBe(false);
  expect(keptForms.unsaved).toBe(true);
});
