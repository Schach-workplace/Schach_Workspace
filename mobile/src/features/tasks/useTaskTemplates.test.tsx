// @vitest-environment happy-dom
// C-TASK-05: all pages of the templates, none yet, not loaded, and what one template makes of a task.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TemplateSheet, type TemplateSheetProps } from "./TemplateSheet";
import { readTemplate, readTemplates } from "./useTaskTemplates";

const env = vi.hoisted(() => ({ client: { generation: 1, request: vi.fn() } }));
vi.mock("../../client", () => ({ client: env.client }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => ({ company: "c" }) }));
vi.mock("../../ui/icons", () => ({ icons: new Proxy({}, { get: () => () => null }) }));
vi.mock("../../ui/Sheet", () => ({
  Sheet: ({ open, title, onClose, children, actions, error }: {
    open: boolean; title: string; onClose: () => void; children?: ReactNode; actions?: ReactNode; error?: string;
  }) =>
    open ? (
      <section role="dialog" aria-label={`Sheet ${title}`}>
        <button aria-label="Close" onClick={onClose} />
        {children}
        {error ? <p role="alert">{error}</p> : null}
        {actions}
      </section>
    ) : null,
}));

const template = (id: string, more: object = {}) => ({
  id, name: `Template ${id}`, kind: "task", version: 3, archived: false, defaults: { checklist: [] }, ...more,
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T12:00:00Z") });
  env.client.generation = 1;
  env.client.request.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("reading", () => {
  it("reads all pages and leaves out archived templates", async () => {
    env.client.request
      .mockResolvedValueOnce({ templates: [template("1"), template("2", { archived: true })], nextCursor: "a b" })
      .mockResolvedValueOnce({ templates: [template("3")], nextCursor: "" });
    expect((await readTemplates("c", "task")).map(({ id }) => id)).toEqual(["1", "3"]);
    expect(env.client.request.mock.calls).toEqual([
      ["/companies/c/task-templates?kind=task"],
      ["/companies/c/task-templates?kind=task&cursor=a%20b"],
    ]);
  });

  it("stops when the server gives the same page again", async () => {
    env.client.request.mockResolvedValue({ templates: [template("1")], nextCursor: "same" });
    expect(await readTemplates("c", "checklist")).toHaveLength(1);
    expect(env.client.request).toHaveBeenCalledTimes(2);
  });

  it("asks for the values with today as the first day, and with the version of the project", async () => {
    env.client.request.mockImplementation(async (path: string) =>
      path.endsWith("/preview")
        ? { fields: {}, unresolved: ["reviewerId"] }
        : path.includes("/projects/")
          ? { project: { version: 7 } }
          : { template: template("1") },
    );
    const { preview } = await readTemplate("c", "1", { today: "2026-12-24", projectId: "p" });
    expect(preview.unresolved).toEqual(["reviewerId"]);
    expect(env.client.request).toHaveBeenLastCalledWith("/companies/c/task-templates/1/preview", "POST", {
      expectedTemplateVersion: 3, fields: {}, anchorDate: "2026-12-24", projectId: "p", expectedProjectVersion: 7,
    });
  });
});

describe("the sheet", () => {
  const onUse = vi.fn(async (_id: string) => {});
  const onClose = vi.fn();
  const show = (more: Partial<TemplateSheetProps> = {}) =>
    act(async () =>
      root.render(createElement(TemplateSheet, { open: true, used: "", hasText: false, onUse, onClose, ...more })),
    );
  const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  const press = (label: string) =>
    act(async () => {
      vi.setSystemTime(Date.now() + 500); // two taps close together are one double tap
      const button = find(label);
      if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
      button.click();
    });
  const rows = () => [...host.querySelectorAll('[role="radio"]')].map((row) => row.getAttribute("aria-label"));

  beforeEach(() => {
    onUse.mockReset().mockResolvedValue(undefined);
    onClose.mockReset();
  });

  it("asks for nothing while it is closed", async () => {
    await show({ open: false });
    expect(env.client.request).not.toHaveBeenCalled();
  });

  it("fills the form with one tap while nothing is written", async () => {
    env.client.request.mockResolvedValue({ templates: [template("1"), template("2")] });
    await show();
    expect(rows()).toEqual(["No template", "Template 1", "Template 2"]);
    expect(find("Find a template")).toBeNull();
    await press("Template 2");
    expect(onUse).toHaveBeenCalledExactlyOnceWith("2");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("asks before it replaces what is written", async () => {
    env.client.request.mockResolvedValue({ templates: [template("1")] });
    await show({ hasText: true });
    await press("Template 1");
    expect(onUse).not.toHaveBeenCalled();
    expect(host.querySelector('[aria-label="Sheet Replace what is in the form?"]')).not.toBeNull();
    await press("Go back");
    expect(onUse).not.toHaveBeenCalled();
    await press("Template 1");
    await press("Replace");
    expect(onUse).toHaveBeenCalledExactlyOnceWith("1");
  });

  it("closes when the used template is tapped again", async () => {
    env.client.request.mockResolvedValue({ templates: [template("1")] });
    await show({ used: "1", hasText: true });
    await press("Template 1");
    expect(onUse).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("finds a template when there are many", async () => {
    env.client.request.mockResolvedValue({ templates: Array.from({ length: 55 }, (_, i) => template(`${i + 1}`)) });
    await show();
    expect(rows()).toHaveLength(56);
    const search = find("Find a template") as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "plate 55");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(rows()).toEqual(["Template 55"]);
  });

  it("says that there are none yet", async () => {
    env.client.request.mockResolvedValue({ templates: [] });
    await show();
    expect(host.textContent).toContain("No templates yet");
  });

  it("offers to try again when the list did not load", async () => {
    env.client.request.mockRejectedValueOnce(new Error("x")).mockResolvedValue({ templates: [template("1")] });
    await show();
    expect(host.textContent).toContain("The templates did not load");
    await press("Try again");
    expect(rows()).toEqual(["No template", "Template 1"]);
  });

  it("stays open and says it when one template did not load", async () => {
    env.client.request.mockResolvedValue({ templates: [template("1")] });
    onUse.mockRejectedValueOnce(new Error("x"));
    await show();
    await press("Template 1");
    expect(onClose).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("The template did not load. Choose it again.");
  });
});
