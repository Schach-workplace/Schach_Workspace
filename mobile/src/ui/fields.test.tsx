// @vitest-environment happy-dom
// C-UI-04: fields and pickers: label, required, error text, dates and times without typing, On and Off.
import { act, createElement, createRef, useState, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { TextInputInstance } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AmountField, cleanAmount, groupAmount } from "./AmountField";
import { DateChoice, type DateChoiceProps } from "./DateChoice";
import { Field } from "./Field";
import { MonthGrid } from "./MonthGrid";
import { OnOff } from "./OnOff";
import { PersonPicker, type PersonPickerProps, type PickPerson } from "./PersonPicker";
import { RadioRow } from "./RadioRow";
import { SearchField } from "./SearchField";
import { SelectField } from "./SelectField";
import { Tick } from "./Tick";
import { TimeField, timeLabel } from "./TimeField";

const phone = vi.hoisted(() => ({ large: false }));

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
// The sheet has its own tests (C-UI-05)
vi.mock("./Sheet", () => ({
  Sheet: ({ open, title, onClose, children, actions }: {
    open: boolean;
    title: string;
    onClose: () => void;
    children?: ReactNode;
    actions?: ReactNode;
  }) =>
    open ? (
      <section role="dialog" aria-label={`Sheet ${title}`}>
        <button aria-label="Close" onClick={onClose} />
        {children}
        {actions}
      </section>
    ) : null,
}));
vi.mock("./useMotion", () => ({
  useTextSize: () => ({ scale: phone.large ? 2 : 1, large: phone.large }),
  useReduceMotion: () => true,
}));

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  phone.large = false;
  // In India it is already Thursday 24 December, 1:30 at night
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T20:00:00Z") });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = (element: ReactElement) => act(async () => root.render(element));
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
function byLabel(label: string): HTMLElement {
  const found = find(label);
  if (!found) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
  return found;
}
const input = (label: string) => byLabel(label) as HTMLInputElement;
const press = (label: string) => act(async () => byLabel(label).click());
const checked = (label: string) => byLabel(label).getAttribute("aria-checked");
const focus = (label: string) =>
  act(async () => void byLabel(label).dispatchEvent(new FocusEvent("focusin", { bubbles: true })));
const blur = (label: string) =>
  act(async () => void byLabel(label).dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
async function type(label: string, value: string) {
  const field = input(label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

// Text of 200% needs room: no box around words may have a fixed height.
function expectRoomForLargeText() {
  for (const element of host.querySelectorAll<HTMLElement>("*")) {
    const hasWords = [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim());
    if (!hasWords) continue;
    for (let box: HTMLElement | null = element; box && box !== host; box = box.parentElement) {
      expect(box.className).not.toMatch(/\br-(height|maxHeight)-/);
      expect(box.style.height).toBe("");
    }
  }
}

describe("Field", () => {
  it("shows its label above the box and says it, also while it is filled", async () => {
    await show(<Field label="Task title" required value="Check formwork" onChangeText={() => {}} help="Short and clear." />);
    expect(host.textContent).toContain("Task title (required)");
    expect(host.textContent).toContain("Short and clear.");
    expect(input("Task title, required").value).toBe("Check formwork");
    expectRoomForLargeText();
  });

  it("gives what is typed to the form", async () => {
    const onChangeText = vi.fn();
    await show(<Field label="Note" value="" onChangeText={onChangeText} />);
    await type("Note", "Two boards are missing");
    expect(onChangeText).toHaveBeenCalledWith("Two boards are missing");
  });

  it("says what to do when something is wrong, in place of the help", async () => {
    await show(<Field label="Task title" required help="Short and clear." error="Give the task a title." />);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Give the task a title.");
    expect(host.querySelector('[aria-live="polite"]')?.textContent).toBe("Give the task a title.");
    expect(host.querySelector('[data-icon="missing"]')).toBeTruthy();
    expect(host.textContent).not.toContain("Short and clear.");
    expect(find("Task title, required, Give the task a title.")).toBeTruthy();
  });

  it("lets the form move to the first field with an error", async () => {
    const ref = createRef<TextInputInstance>();
    await show(<Field label="Task title" error="Give the task a title." ref={ref} />);
    await act(async () => ref.current?.focus());
    expect(document.activeElement).toBe(byLabel("Task title, Give the task a title."));
  });

  it("shows and hides a password, and the phone can fill it", async () => {
    await show(<Field label="Password" secureTextEntry value="secret" onChangeText={() => {}} />);
    expect(input("Password").type).toBe("password");
    expect(input("Password").getAttribute("autocomplete")).toBe("current-password");
    await press("Show password");
    expect(input("Password").type).toBe("text");
    expect(byLabel("Hide password").textContent).toBe("Hide");
    await press("Hide password");
    expect(input("Password").type).toBe("password");
  });

  it("keeps the kind of filling that the form asks for", async () => {
    await show(<Field label="New password" secureTextEntry autoComplete="new-password" />);
    expect(input("New password").getAttribute("autocomplete")).toBe("new-password");
  });
});

describe("SearchField", () => {
  it("has a spoken name and a cross only while there are words", async () => {
    function Search() {
      const [words, setWords] = useState("");
      return <SearchField label="Find a person" value={words} onChange={setWords} />;
    }
    await show(<Search />);
    expect(find("Clear search")).toBeNull();
    await type("Find a person", "aditi");
    expect(input("Find a person").value).toBe("aditi");
    await press("Clear search");
    expect(input("Find a person").value).toBe("");
    expect(find("Clear search")).toBeNull();
  });

  it("leaves clearing to the caller who wants more than an empty field", async () => {
    const onClear = vi.fn();
    const onChange = vi.fn();
    await show(<SearchField label="Search" value="slab" onChange={onChange} onClear={onClear} />);
    await press("Clear search");
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("SelectField", () => {
  it("says its label and what is chosen, and opens on a press", async () => {
    const onPress = vi.fn();
    await show(<SelectField label="Department" required value="Manufacturing" onPress={onPress} />);
    expect(byLabel("Department, required, Manufacturing").getAttribute("role")).toBe("button");
    await press("Department, required, Manufacturing");
    expect(onPress).toHaveBeenCalledTimes(1);
    expectRoomForLargeText();
  });

  it("says that nothing is chosen, and the error", async () => {
    await show(<SelectField label="Department" error="Choose a department." onPress={() => {}} />);
    expect(byLabel("Department, nothing chosen, Choose a department.").textContent).toContain("Choose");
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Choose a department.");
  });
});

describe("AmountField", () => {
  it.each([
    ["12500", "12500"],
    ["12,500.00", "12500.00"],
    ["1,25,000", "125000"],
    ["12500.", "12500."],
    ["12,5", "12.5"],
    ["12.345", "12.34"],
    [".5", "0.5"],
    ["₹.50", "0.50"],
    ["Rs. 500", "500"],
    ["रु. ५००", "500"],
    ["0075", "75"],
    ["abc", ""],
  ])("reads %s as %s", (typed, clean) => expect(cleanAmount(typed)).toBe(clean));

  it("groups rupees in lakh and crore, exactly, also for very large amounts", () => {
    expect(groupAmount("1234567.5", "INR")).toBe("12,34,567.50");
    expect(groupAmount("1234567.5", "USD")).toBe("1,234,567.50");
    expect(groupAmount("90071992547409931.07", "INR")).toBe("90,07,19,92,54,74,09,931.07");
    expect(groupAmount("0.1", "INR")).toBe("0.10");
    expect(groupAmount("", "INR")).toBe("");
  });

  it("shows plain digits while somebody types and groups afterwards", async () => {
    const values: string[] = [];
    function Amount() {
      const [value, setValue] = useState("");
      return (
        <AmountField
          label="Amount in rupees"
          required
          currency="INR"
          value={value}
          onChange={(next) => {
            values.push(next);
            setValue(next);
          }}
        />
      );
    }
    await show(<Amount />);
    const name = "Amount in rupees, required";
    await focus(name);
    await type(name, "12500.");
    expect(input(name).value).toBe("12500."); // the point stays in the field
    await type(name, "12500.5");
    expect(input(name).value).toBe("12500.5");
    await blur(name);
    expect(input(name).value).toBe("12,500.50");
    expect(values).toEqual(["12500", "12500.5"]);
  });

  it("says and shows a currency that is not the rupee", async () => {
    await show(<AmountField label="Amount" currency="AED" value="10" onChange={() => {}} />);
    expect(find("Amount, in AED")).toBeTruthy();
    expect(host.textContent).toContain("AED");
    expect(host.querySelector('[data-icon="amount"]')).toBeNull();
  });
});

describe("DateChoice", () => {
  const India = (props: Partial<DateChoiceProps>) => (
    <DateChoice label="Deadline" required value="" onChange={() => {}} timeZone="Asia/Kolkata" {...props} />
  );

  it("takes today from the company time zone, not from the phone", async () => {
    const onChange = vi.fn();
    await show(India({ onChange }));
    await press("Today, Thu 24 Dec 2026");
    await press("Tomorrow, Fri 25 Dec 2026");
    await press("In a week, Thu 31 Dec 2026");
    expect(onChange.mock.calls.flat()).toEqual(["2026-12-24", "2026-12-25", "2026-12-31"]);
    await show(India({ onChange, timeZone: "UTC" }));
    expect(find("Today, Wed 23 Dec 2026")).toBeTruthy();
  });

  it("gives the right day when the form was open over midnight", async () => {
    const onChange = vi.fn();
    await show(India({ onChange }));
    vi.setSystemTime(new Date("2026-12-24T19:00:00Z"));
    await press("Today, Thu 24 Dec 2026");
    expect(onChange).toHaveBeenCalledWith("2026-12-25");
  });

  it("can never be typed", async () => {
    await show(India({}));
    await press("Pick a date, opens a calendar");
    expect(host.querySelector("input, textarea")).toBeNull();
  });

  it("marks the chosen quick day and writes the date out", async () => {
    await show(India({ value: "2026-12-31", valueNote: "end of the day" }));
    expect(checked("In a week, Thu 31 Dec 2026")).toBe("true");
    expect(checked("Pick a date, opens a calendar")).toBe("false");
    expect(host.textContent).toContain("Thu 31 Dec 2026, end of the day");
    expectRoomForLargeText();
  });

  it("opens a calendar for every other day and closes it on the tap", async () => {
    const onChange = vi.fn();
    await show(India({ onChange, min: "2026-12-24", sheetTitle: "Pick the deadline" }));
    await press("Pick a date, opens a calendar");
    expect(find("Sheet Pick the deadline")?.textContent).toContain("December 2026");
    expect(find("Wed 23 Dec 2026")).toBeNull(); // before the first day
    await press("Next month");
    expect(host.textContent).toContain("January 2027");
    await press("Fri 8 Jan 2027");
    expect(onChange).toHaveBeenCalledWith("2027-01-08");
    expect(find("Sheet Pick the deadline")).toBeNull();
    await show(India({ value: "2027-01-08" }));
    expect(checked("Pick a date, opens a calendar")).toBe("true");
  });

  it("offers past days for an expense and leaves out days that are not allowed", async () => {
    await show(India({ days: "back", max: "2026-12-24" }));
    expect(find("Yesterday, Wed 23 Dec 2026")).toBeTruthy();
    expect(find("Tuesday, Tue 22 Dec 2026")).toBeTruthy();
    await show(India({ days: "back", min: "2026-12-24" }));
    expect(find("Yesterday, Wed 23 Dec 2026")).toBeNull();
  });

  it("says its error with the group", async () => {
    await show(India({ error: "Choose a deadline." }));
    expect(byLabel("Deadline, required, Choose a deadline.").getAttribute("role")).toBe("radiogroup");
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Choose a deadline.");
  });
});

describe("MonthGrid", () => {
  it("puts the days under their weekday, Monday first", async () => {
    await show(<MonthGrid month="2026-12" onSelect={() => {}} />);
    expect(host.textContent).toMatch(/^MonTueWedThuFriSatSun123/);
    const week = byLabel("Tue 1 Dec 2026").parentElement!.parentElement!;
    expect([...week.children].map((day) => day.textContent)).toEqual(["", "1", "2", "3", "4", "5", "6"]);
    expect(find("Thu 31 Dec 2026")).toBeTruthy();
  });

  it("says the chosen day, today and how much a day has", async () => {
    const onSelect = vi.fn();
    await show(
      <MonthGrid
        month="2026-12"
        value="2026-12-24"
        today="2026-12-24"
        marks={{ "2026-12-24": 2, "2026-12-25": 1 }}
        onSelect={onSelect}
      />,
    );
    expect(byLabel("Thu 24 Dec 2026, 2 items, today").getAttribute("aria-selected")).toBe("true");
    expect(byLabel("Fri 25 Dec 2026, 1 item").getAttribute("aria-selected")).toBe("false");
    expect(find("Sat 26 Dec 2026, no items")).toBeTruthy();
    await press("Fri 25 Dec 2026, 1 item");
    expect(onSelect).toHaveBeenCalledWith("2026-12-25");
    expectRoomForLargeText();
  });

  it("moves over the end of a year", async () => {
    const onMonth = vi.fn();
    await show(<MonthGrid month="2027-01" onSelect={() => {}} onMonth={onMonth} />);
    await press("Month before");
    await press("Next month");
    expect(onMonth.mock.calls.flat()).toEqual(["2026-12", "2027-02"]);
  });

  it("uses one letter for a weekday when the text is large", async () => {
    phone.large = true;
    await show(<MonthGrid month="2026-12" onSelect={() => {}} />);
    expect(host.textContent).toMatch(/^MTWTFSS1/);
  });
});

describe("TimeField", () => {
  it("writes the time as people say it", () => {
    expect(["00:05", "09:00", "12:00", "16:30"].map(timeLabel)).toEqual(["12:05 am", "9:00 am", "12:00 pm", "4:30 pm"]);
  });

  it("changes only with Done and has nothing to type in", async () => {
    const onChange = vi.fn();
    await show(<TimeField label="Starts" value="10:00" onChange={onChange} step={15} />);
    await press("Starts, 10:00 am");
    expect(host.querySelector("input")).toBeNull();
    expect(checked("Hour 10")).toBe("true");
    expect(find("Minutes 05")).toBeNull();
    await press("Hour 4");
    await press("Minutes 30");
    await press("pm");
    expect(onChange).not.toHaveBeenCalled();
    await press("Done, 4:30 pm");
    expect(onChange).toHaveBeenCalledWith("16:30");
    expect(find("Sheet Starts")).toBeNull();
  });

  it("keeps the old time when it is closed", async () => {
    const onChange = vi.fn();
    await show(<TimeField label="Starts" value="10:00" onChange={onChange} />);
    await press("Starts, 10:00 am");
    await press("Hour 4");
    await press("Close");
    expect(onChange).not.toHaveBeenCalled();
    await press("Starts, 10:00 am");
    expect(checked("Hour 10")).toBe("true");
  });

  it("knows midnight and noon, and keeps a saved minute that is not a step", async () => {
    const onChange = vi.fn();
    await show(<TimeField label="Starts" value="12:07" onChange={onChange} step={15} />);
    await press("Starts, 12:07 pm");
    expect(checked("Hour 12")).toBe("true");
    expect(checked("Minutes 07")).toBe("true");
    await press("am");
    await press("Done, 12:07 am");
    expect(onChange).toHaveBeenCalledWith("00:07");
  });
});

describe("PersonPicker", () => {
  const people: PickPerson[] = [
    { id: "1", name: "Rohan Mehta (you)" },
    { id: "2", name: "Aditi Rao", detail: "Finance" },
    { id: "3", name: "Aditi Rao", detail: "Site team" },
    { id: "4", name: "Dev Kulkarni", detail: "Manufacturing" },
    { id: "5", name: "Neha Kapoor", detail: "Sales" },
    { id: "6", name: "Vikram Desai", detail: "Site team" },
    { id: "7", name: "Ananya Naïr", detail: "Design" },
  ];
  function Picker({ first = [], onIds, ...props }: Partial<PersonPickerProps> & { first?: string[]; onIds?: (ids: string[]) => void }) {
    const [ids, setIds] = useState<string[]>(first);
    return (
      <PersonPicker
        label="Owner"
        people={people}
        {...props}
        value={ids}
        onChange={(next) => {
          setIds(next);
          onIds?.(next);
        }}
      />
    );
  }

  it("tells two people with the same name apart, in the list and in the field", async () => {
    await show(<Picker note="The owner is responsible." />);
    await press("Owner, nothing chosen");
    expect(find("Aditi Rao, Finance")?.getAttribute("role")).toBe("radio");
    expect(find("Aditi Rao, Site team")).toBeTruthy();
    expect(find("Dev Kulkarni")).toBeTruthy(); // one of a kind: only the name
    expect(find("Sheet Owner")?.textContent).toMatch(/The owner is responsible\.$/);
    expectRoomForLargeText();
    await press("Aditi Rao, Site team");
    expect(find("Sheet Owner")).toBeNull(); // one person: the tap decides
    expect(find("Owner, Aditi Rao, Site team")).toBeTruthy();
  });

  it("finds people by name or department and says when nobody is found", async () => {
    await show(<Picker />);
    await press("Owner, nothing chosen");
    await type("Find a person", "nair");
    expect(host.querySelectorAll('[role="radio"]')).toHaveLength(1);
    expect(find("Ananya Naïr")).toBeTruthy();
    await type("Find a person", "site");
    expect(find("Vikram Desai, Site team")).toBeTruthy();
    await type("Find a person", "zzz");
    expect(host.textContent).toContain("Nobody found.");
  });

  it("needs no search for a few people", async () => {
    await show(<Picker people={people.slice(0, 4)} />);
    await press("Owner, nothing chosen");
    expect(find("Find a person")).toBeNull();
  });

  it("chooses several people until Done", async () => {
    const onIds = vi.fn();
    await show(<Picker label="Collaborators" multiple first={["4"]} onIds={onIds} />);
    await press("Collaborators, Dev Kulkarni");
    expect(byLabel("Dev Kulkarni").getAttribute("role")).toBe("checkbox");
    expect(checked("Dev Kulkarni")).toBe("true");
    await press("Neha Kapoor");
    await press("Dev Kulkarni");
    expect(onIds.mock.calls).toEqual([[["4", "5"]], [["5"]]]);
    await press("Done");
    expect(find("Sheet Collaborators")).toBeNull();
    expect(find("Collaborators, Neha Kapoor")).toBeTruthy();
  });

  it("can choose nobody when the form allows it", async () => {
    const onIds = vi.fn();
    await show(<Picker label="Reviewer" none="No reviewer" first={["4"]} onIds={onIds} />);
    await press("Reviewer, Dev Kulkarni");
    await press("No reviewer");
    expect(onIds).toHaveBeenCalledWith([]);
    expect(find("Reviewer, No reviewer")).toBeTruthy();
  });
});

describe("OnOff, RadioRow, Tick", () => {
  it("shows the word On or Off beside the switch", async () => {
    const onChange = vi.fn();
    await show(<OnOff label="Calls" detail="Rings when the app is closed" value onChange={onChange} />);
    const name = "Calls, Rings when the app is closed";
    expect(byLabel(name).getAttribute("role")).toBe("switch");
    expect(checked(name)).toBe("true");
    expect(byLabel(name).textContent).toMatch(/On$/);
    await press(name);
    expect(onChange).toHaveBeenCalledWith(false);
    await show(<OnOff label="Calls" value={false} onChange={onChange} />);
    expect(checked("Calls")).toBe("false");
    expect(byLabel("Calls").textContent).toMatch(/Off$/);
    expectRoomForLargeText();
  });

  it("does not switch twice while it is being saved", async () => {
    const onChange = vi.fn();
    await show(<OnOff label="Calls" value busy onChange={onChange} />);
    expect(byLabel("Calls").getAttribute("aria-busy")).toBe("true");
    await press("Calls");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows the chosen row with a mark, not only with a colour", async () => {
    const onPress = vi.fn();
    await show(<RadioRow label="Every week" detail="On Monday" selected onPress={onPress} />);
    expect(byLabel("Every week, On Monday").getAttribute("role")).toBe("radio");
    expect(checked("Every week, On Monday")).toBe("true");
    expect(host.querySelector('[data-icon="check"]')).toBeTruthy();
    await press("Every week, On Monday");
    expect(onPress).toHaveBeenCalledTimes(1);
    await show(<RadioRow label="Every week" selected={false} onPress={onPress} />);
    expect(host.querySelector('[data-icon="check"]')).toBeNull();
    expectRoomForLargeText();
  });

  it("ticks with a press anywhere on the row", async () => {
    const onChange = vi.fn();
    await show(<Tick label="I reviewed the receipt" on={false} onChange={onChange} />);
    const row = byLabel("I reviewed the receipt");
    expect(row.getAttribute("role")).toBe("checkbox");
    expect(checked("I reviewed the receipt")).toBe("false");
    expect(row.textContent).toBe("I reviewed the receipt"); // the words are inside the pressed row
    await press("I reviewed the receipt");
    expect(onChange).toHaveBeenCalledWith(true);
    expectRoomForLargeText();
  });
});
