// @vitest-environment happy-dom
// C-UI-03: rows and numbers: shape and word of a status, one spoken sentence, long and large text.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Text } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Avatar, initials } from "./Avatar";
import { BarRow } from "./BarRow";
import { Button } from "./Button";
import { Card } from "./Card";
import { CountBadge } from "./CountBadge";
import { FactGrid } from "./FactGrid";
import { ListRow } from "./ListRow";
import { MenuRow } from "./MenuRow";
import { Meta } from "./Meta";
import { ProgressBar, percentOf } from "./ProgressBar";
import { SectionTitle } from "./SectionTitle";
import { StatusBox, statusLook, type StatusName } from "./StatusBox";
import { StatusWord } from "./StatusWord";
import { Tile } from "./Tile";
import { Timeline } from "./Timeline";
import { icons } from "./icons";
import { status } from "./theme";

const phone = vi.hoisted(() => ({ fontScale: 1 }));

// Every icon becomes <i data-icon="its name">
vi.mock("./icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) =>
        (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 2, fontScale: phone.fontScale }),
  };
});

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  phone.fontScale = 1;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const show = (element: ReactElement) => act(async () => root.render(element));
function find(selector: string): HTMLElement {
  const found = host.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`Nothing matches ${selector} in ${host.innerHTML}`);
  return found;
}
const byLabel = (label: string) => find(`[aria-label="${label}"]`);
const press = (label: string) => act(async () => byLabel(label).click());
const iconNames = (from: ParentNode = host) =>
  [...from.querySelectorAll("[data-icon]")].map((icon) => icon.getAttribute("data-icon"));

const LONG = "Reconcile the October receivables of Phoenix Tower Package A with the bank statement of the Pune branch";

describe("status", () => {
  const names = Object.keys(statusLook) as StatusName[];

  // Statuses that can stand in one list
  const lists: Record<string, StatusName[]> = {
    tasks: ["backlog", "todo", "inProgress", "review", "approval", "blocked", "late", "done", "cancelled"],
    money: ["draft", "approval", "approvedUnpaid", "paid", "refused", "cancelled"],
    projects: ["active", "onHold", "completed", "archived"],
    milestones: ["draft", "review", "accepted"],
    budgets: ["draft", "active", "closed"],
    requests: ["waiting", "planned", "declined", "withdrawn"],
    people: ["invited", "expired", "inactive"],
    ai: ["queued", "working", "retrying", "ready", "failed", "cancelled", "outdated", "expired"],
  };

  it("has its own word for every status", () => {
    const words = names.map((name) => statusLook[name].label);
    expect(new Set(words).size).toBe(words.length);
  });

  it.each(Object.entries(lists))("has a different shape for each status of %s", (_list, inList) => {
    expect(new Set(inList.map((name) => statusLook[name].icon)).size).toBe(inList.length);
  });

  it("covers every status of the theme with the same word and colour", () => {
    for (const [name, look] of Object.entries(status)) {
      const { label, tone } = statusLook[name as keyof typeof status];
      expect({ label, tone }).toEqual({ label: look.label, tone: look.tone });
    }
  });

  it("shows the shape in the box, silent, and the word beside it", async () => {
    await show(
      <>
        <StatusBox of="blocked" />
        <StatusWord of="blocked" />
      </>,
    );
    expect(iconNames()).toEqual(["blocked"]);
    expect(find("[data-icon]").closest("[aria-hidden=true]")).not.toBeNull();
    expect(host.textContent).toBe("Blocked");
  });

  it("carries its own shape where no box stands beside it", async () => {
    await show(<StatusWord of="approval" withIcon large />);
    expect(iconNames()).toEqual(["approval"]);
    expect(host.textContent).toBe("Waiting for approval");
  });
});

describe("ListRow", () => {
  it("is one target with one sentence and opens on a press", async () => {
    const onPress = vi.fn();
    const sentence = "Reconcile October receivables, In progress, 3 days late, Dev Kulkarni";
    await show(
      <ListRow
        lead={<StatusBox of="inProgress" />}
        title="Reconcile October receivables"
        second={
          <>
            <StatusWord of="inProgress" />
            <Meta icon={icons.late} late>3 days late</Meta>
          </>
        }
        spokenLabel={sentence}
        onPress={onPress}
      />,
    );
    expect(host.querySelectorAll("[role=button]")).toHaveLength(1);
    expect(byLabel(sentence).textContent).toBe("Reconcile October receivablesIn progress3 days late");
    expect(iconNames()).toEqual(["inProgress", "late", "open"]);
    await press(sentence);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("opens once on a double tap", async () => {
    const onPress = vi.fn();
    await show(<ListRow title="Task" spokenLabel="Task" onPress={onPress} />);
    await press("Task");
    await press("Task");
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it.each([1, 2])("keeps the button at the end a target of its own at text size %s", async (fontScale) => {
    phone.fontScale = fontScale;
    const open = vi.fn();
    const join = vi.fn();
    await show(
      <ListRow
        title="Podium review"
        second="Today, 4:30 pm"
        spokenLabel="Podium review, today at 4:30 pm"
        onPress={open}
        end={<Button label="Join" kind="dark" spokenLabel="Join Podium review" onPress={join} />}
      />,
    );
    expect(byLabel("Podium review, today at 4:30 pm").contains(byLabel("Join Podium review"))).toBe(false);
    expect(iconNames()).not.toContain("open");
    await press("Join Podium review");
    expect(join).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
  });

  it("keeps words at the end inside the one target", async () => {
    await show(<ListRow title="Safety refresher" trail="Decide" spokenLabel="Decide on it" onPress={vi.fn()} />);
    expect(byLabel("Decide on it").textContent).toBe("Safety refresherDecide");
    expect(iconNames()).toEqual([]);
  });

  it("is no button and has no arrow without a press", async () => {
    await show(<ListRow title="Drawings are signed" />);
    expect(host.querySelector("[role=button]")).toBeNull();
    expect(iconNames()).toEqual([]);
  });
});

describe("long and large text", () => {
  const read = (file: string) => readFileSync(join(__dirname, file), "utf8");

  it("shows a long title completely", async () => {
    phone.fontScale = 2;
    await show(<ListRow title={LONG} onPress={vi.fn()} />);
    expect(host.textContent).toBe(LONG);
  });

  it.each([
    "ListRow", "MenuRow", "StatusWord", "Meta", "SectionTitle", "Card", "FactGrid", "Tile", "CountBadge",
    "FileRow", "UploadProgress",
  ])("%s never cuts words and has no fixed height", (name) => {
    const source = read(`${name}.tsx`);
    expect(source).not.toMatch(/numberOfLines|allowFontScaling|ellipsizeMode/);
    expect(source).not.toMatch(/\b(height|maxHeight):/);
  });

  it("puts the facts under each other with large text and leaves none out", async () => {
    const facts = [
      { icon: icons.late, label: "Due 20 Dec", value: "3 days late", late: true },
      { icon: icons.person, label: "Owner", value: "Dev Kulkarni" },
      { icon: icons.priority, label: "Priority", value: "High" },
    ];
    await show(<FactGrid facts={facts} />);
    expect(byLabel("Due 20 Dec, 3 days late").parentElement).toBe(byLabel("Owner, Dev Kulkarni").parentElement);
    phone.fontScale = 2;
    await show(<FactGrid facts={[...facts]} />);
    expect(byLabel("Due 20 Dec, 3 days late").parentElement).not.toBe(byLabel("Owner, Dev Kulkarni").parentElement);
    expect(byLabel("Priority, High")).toBeTruthy();
  });
});

describe("MenuRow, SectionTitle, Card", () => {
  it("says the action and what it does", async () => {
    const onPress = vi.fn();
    await show(
      <MenuRow icon={icons.linkStopped} label="Stop this link" detail="Nobody new can use it" danger onPress={onPress} />,
    );
    expect(byLabel("Stop this link, Nobody new can use it").getAttribute("role")).toBe("button");
    await press("Stop this link, Nobody new can use it");
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("is a heading for the screen reader", async () => {
    await show(<SectionTitle title="Checklist" end={<Text>1 of 2</Text>} />);
    expect(find("[role=heading], h1, h2").textContent).toBe("Checklist");
    expect(host.textContent).toContain("1 of 2");
  });

  it("holds its content", async () => {
    await show(<Card strong><Text>Receipt photo added</Text></Card>);
    expect(host.textContent).toBe("Receipt photo added");
  });
});

describe("numbers", () => {
  it("reads a tile as name, number and detail", async () => {
    const onPress = vi.fn();
    await show(<Tile label="Open tasks" value={30} detail="In 6 active projects" icon={icons.tasks} onPress={onPress} />);
    await press("Open tasks, 30, In 6 active projects");
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("shows the number 0 on a tile", async () => {
    await show(<Tile label="Late tasks" value={0} />);
    expect(byLabel("Late tasks, 0").textContent).toBe("0Late tasks");
    expect(host.querySelector("[role=button]")).toBeNull();
  });

  it("is a tile of the More page without a number", async () => {
    await show(<Tile label="Projects" icon={icons.projects} onPress={vi.fn()} />);
    expect(byLabel("Projects").textContent).toBe("Projects");
    expect(iconNames()).toEqual(["projects"]);
  });

  it.each([
    [23, 30, 77],
    [0, 0, 0],
    [5, 0, 0],
    [5, -1, 0],
    [-3, 10, 0],
    [Number.NaN, 10, 0],
    [12, 10, 120],
  ])("%s of %s is %s percent", (value, max, percent) => {
    expect(percentOf(value, max)).toBe(percent);
  });

  it("speaks how far it is", async () => {
    await show(<ProgressBar value={23} max={30} spokenLabel="Close reconciliation exceptions" />);
    const bar = byLabel("Close reconciliation exceptions");
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("77");
    expect(bar.getAttribute("aria-valuetext")).toBe("77%");
  });

  it("stays inside its track above the end and says the real number", async () => {
    await show(<ProgressBar value={12} max={10} spokenLabel="Budget" />);
    expect(byLabel("Budget").getAttribute("aria-valuenow")).toBe("100");
    expect(byLabel("Budget").getAttribute("aria-valuetext")).toBe("120%");
  });

  it("shows a bar without anything to divide by", async () => {
    await show(<ProgressBar value={0} max={0} spokenLabel="Steps" valueText="No steps yet" />);
    expect(byLabel("Steps").getAttribute("aria-valuenow")).toBe("0");
    expect(byLabel("Steps").getAttribute("aria-valuetext")).toBe("No steps yet");
  });

  it.each([1, 2])("reads a bar row in one sentence at text size %s", async (fontScale) => {
    phone.fontScale = fontScale;
    await show(<BarRow icon={icons.late} label="Late" value={5} max={18} tone="red" />);
    expect(byLabel("Late, 5 of 18").textContent).toBe("Late5");
  });

  it("uses the given words and opens the records", async () => {
    const onPress = vi.fn();
    await show(<BarRow label="Ananya Nair" value={46} max={50} valueText="46 h" onPress={onPress} />);
    await press("Ananya Nair, 46 h");
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("counts new things, up to 99+, and shows nothing at 0", async () => {
    await show(<CountBadge count={0} />);
    expect(host.textContent).toBe("");
    await show(<CountBadge count={8} />);
    expect(byLabel("8 new").textContent).toBe("8");
    await show(<CountBadge count={120} spokenLabel="120 unread messages" />);
    expect(byLabel("120 unread messages").textContent).toBe("99+");
  });
});

describe("Avatar", () => {
  it.each([
    ["Aditi Rao", "AR"],
    ["  neha   anil kapoor ", "NK"],
    ["Rohan", "R"],
    ["Farah Khan (guest)", "FK"],
    ["Asha (guest)", "A"],
    ["रोहन मेहता", "रम"],
    ["(?)", "("],
    ["", "?"],
  ])("makes the letters of %j", (name, letters) => {
    expect(initials(name)).toBe(letters);
  });

  it("tells two people with the same letters apart by name", async () => {
    await show(
      <>
        <Avatar person={{ id: "1", name: "Aditi Rao" }} />
        <Avatar person={{ id: "2", name: "Arjun Reddy" }} />
      </>,
    );
    expect(byLabel("Aditi Rao").textContent).toBe("AR");
    expect(byLabel("Arjun Reddy").textContent).toBe("AR");
  });

  it("has a word for the online dot", async () => {
    await show(<Avatar person={{ id: "1", name: "Aditi Rao" }} presence="online" />);
    expect(byLabel("Aditi Rao, online")).toBeTruthy();
    await show(<Avatar person={{ id: "1", name: "Aditi Rao" }} presence="offline" />);
    expect(byLabel("Aditi Rao")).toBeTruthy();
  });

  it("shows the photo instead of the letters", async () => {
    await show(<Avatar person={{ id: "1", name: "Aditi Rao", photo: { uri: "https://files.invalid/a.jpg" } }} />);
    expect(byLabel("Aditi Rao").textContent).toBe("");
  });

  it("is silent beside the name", async () => {
    await show(<Avatar person={{ id: "1", name: "Aditi Rao" }} decorative />);
    expect(host.querySelector("[aria-label]")).toBeNull();
    expect(host.querySelector("[aria-hidden=true]")).not.toBeNull();
  });
});

describe("Timeline", () => {
  it("reads each step in one sentence, in the given order, and opens one", async () => {
    const onPress = vi.fn();
    await show(
      <Timeline
        items={[
          { id: "2", title: "Expense approved", person: "Rohan Mehta", time: "Today, 4:05 pm", onPress },
          { id: "1", title: "Expense sent", person: "Ananya Nair", time: "Yesterday", detail: "With one receipt" },
        ]}
      />,
    );
    const labels = [...host.querySelectorAll("[aria-label]")].map((step) => step.getAttribute("aria-label"));
    expect(labels).toEqual([
      "Expense approved, Rohan Mehta, Today, 4:05 pm",
      "Expense sent, Ananya Nair, Yesterday, With one receipt",
    ]);
    await press("Expense approved, Rohan Mehta, Today, 4:05 pm");
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(host.querySelectorAll("[role=button]")).toHaveLength(1);
  });

  it("shows nothing without steps", async () => {
    await show(<Timeline items={[]} />);
    expect(host.textContent).toBe("");
  });
});
