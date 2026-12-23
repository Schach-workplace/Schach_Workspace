// C-SHELL-06 (the rule; every form gets its own component test).
import { beforeEach, expect, it, vi } from "vitest";
import { KeptForms, sendForm } from "./keepForm";
import { spokenMessage } from "./messages";

const values = { title: "Cement", note: "For the podium" };
const offline = Object.assign(new Error("Could not reach Workspace."), { status: 0 });
let forms: KeptForms;
beforeEach(() => {
  forms = new KeptForms();
});
const submit = (send: () => Promise<string>, connected?: boolean) =>
  sendForm({ form: "expense/new", values, send, failedTitle: "Expense not sent", forms, connected: () => connected ?? false });

it("keeps the text without internet and says so", async () => {
  const result = await submit(() => Promise.reject(offline));
  expect(result.sent).toBe(false);
  expect(forms.read("expense/new")).toEqual(values);
  expect(forms.unsaved).toBe(true);
  if (result.sent) return;
  expect(result.message.kind).toBe("failed");
  expect(spokenMessage(result.message)).toBe("No internet. Try again when you are online.");
});

it("never says Saved on this phone", async () => {
  for (const error of [offline, new Error("Refused"), Object.assign(new Error("x"), { status: 503 })])
    for (const connected of [true, false]) {
      const result = await submit(() => Promise.reject(error), connected);
      expect(JSON.stringify(result)).not.toMatch(/saved on/i);
    }
});

it("does not call a silent server No internet", async () => {
  const result = await submit(() => Promise.reject(offline), true);
  expect(!result.sent && result.message.title).toBe("We cannot reach Workplace");
});

it("shows the reason of a refusal and keeps the text", async () => {
  const result = await submit(() => Promise.reject(Object.assign(new Error("The budget is closed."), { status: 409 })));
  expect(!result.sent && result.message).toMatchObject({ title: "Expense not sent", detail: "The budget is closed." });
  expect(forms.read("expense/new")).toEqual(values);
});

it("offers Try again", async () => {
  const tryAgain = vi.fn();
  const result = await sendForm({
    form: "f", values, send: () => Promise.reject(offline), failedTitle: "Not sent", forms, tryAgain,
  });
  if (!result.sent) result.message.action?.onPress();
  expect(tryAgain).toHaveBeenCalledOnce();
});

it("forgets the text only after the server said yes", async () => {
  let accept: (id: string) => void = () => {};
  const sending = submit(() => new Promise<string>((resolve) => (accept = resolve)));
  expect(forms.read("expense/new")).toEqual(values);
  accept("e_1");
  expect(await sending).toEqual({ sent: true, result: "e_1" });
  expect(forms.unsaved).toBe(false);
});

it("does not lose what was typed while the form was being sent", async () => {
  const next = { ...values, note: "New words" };
  await submit(async () => {
    forms.keep("expense/new", next);
    return "e_1";
  });
  expect(forms.read("expense/new")).toEqual(next);
});

it("ends with the company", () => {
  forms.keep("a", values);
  forms.keep("b", values);
  forms.drop("a");
  expect([forms.read("a"), forms.unsaved]).toEqual([undefined, true]);
  forms.clear();
  expect(forms.unsaved).toBe(false);
});
