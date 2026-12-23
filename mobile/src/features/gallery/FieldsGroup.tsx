import { useState } from "react";
import { AmountField } from "../../ui/AmountField";
import { DateChoice } from "../../ui/DateChoice";
import { Field } from "../../ui/Field";
import { MonthGrid } from "../../ui/MonthGrid";
import { OnOff } from "../../ui/OnOff";
import { PersonList, PersonPicker } from "../../ui/PersonPicker";
import { RadioRow } from "../../ui/RadioRow";
import { SearchField } from "../../ui/SearchField";
import { SelectField } from "../../ui/SelectField";
import { Stepper } from "../../ui/Stepper";
import { Tick } from "../../ui/Tick";
import { TimeField } from "../../ui/TimeField";
import { icons } from "../../ui/icons";
import { Part, State } from "./Show";
import { LONG_NAME, LONG_TITLE, TIME_ZONE, nothing, people } from "./examples";

export function FieldsGroup() {
  return (
    <>
      <TextFields />
      <Amounts />
      <Selects />
      <Pickers />
      <Dates />
      <Times />
      <Searches />
      <Switches />
      <Steppers />
    </>
  );
}

function TextFields() {
  const [title, setTitle] = useState("Factory safety refresher");
  const [long, setLong] = useState(LONG_TITLE);
  const [password, setPassword] = useState("example-password");
  return (
    <Part name="Field">
      <State id="field-filled" label="Filled, with help">
        <Field label="Task title" required help="Say what must be done." value={title} onChangeText={setTitle} />
      </State>
      <State id="field-empty" label="Empty, with icon">
        <Field label="Vendor" icon={icons.vendor} placeholder="Name of the company" />
      </State>
      <State id="field-error" label="Error">
        <Field label="Task title" required error="Give the task a title." value="" />
      </State>
      <State id="field-long" label="Several lines">
        <Field label="Outcome and context" multiline value={long} onChangeText={setLong} />
      </State>
      <State id="field-dark" label="On charcoal, password" on="bar">
        <Field
          label="Password"
          onDark
          icon={icons.lock}
          secureTextEntry
          value={password}
          onChangeText={setPassword}
          autoComplete="off"
        />
        <Field label="Email or employee ID" onDark error="Write your email or your employee ID." value="" />
      </State>
    </Part>
  );
}

function Amounts() {
  const [amount, setAmount] = useState("12500.50");
  const [large, setLarge] = useState("9876543210.99");
  return (
    <Part name="AmountField">
      <State id="amount" label="Filled, very large number, error">
        <AmountField label="Amount in rupees" required currency="INR" value={amount} onChange={setAmount} />
        <AmountField label="Budget" currency="INR" value={large} onChange={setLarge} />
        <AmountField label="Amount in rupees" currency="INR" value="" onChange={nothing} error="Write the amount." />
      </State>
    </Part>
  );
}

function Selects() {
  return (
    <Part name="SelectField">
      <State id="select" label="Chosen, empty, error, long name">
        <SelectField label="Project" icon={icons.projects} value="Phoenix Tower" onPress={nothing} />
        <SelectField label="Category" placeholder="Choose a category" onPress={nothing} />
        <SelectField label="Department" required error="Choose a department." onPress={nothing} />
        <SelectField label="Reviewer" icon={icons.reviewer} value={LONG_NAME} onPress={nothing} />
      </State>
    </Part>
  );
}

function Pickers() {
  const [owner, setOwner] = useState<string[]>(["rohan"]);
  const [team, setTeam] = useState<string[]>(["aditi", "dev", "long"]);
  const [reviewer, setReviewer] = useState<string[]>([]);
  return (
    <>
      <Part name="PersonPicker">
        <State id="person-picker" label="One person, several, error. A tap opens the list">
          <PersonPicker label="Accountable owner" required icon={icons.person} people={people} value={owner} onChange={setOwner} />
          <PersonPicker
            label="Collaborators"
            icon={icons.people}
            multiple
            people={people}
            value={team}
            onChange={setTeam}
            intro="They can see and help. The owner stays responsible."
          />
          <PersonPicker
            label="Reviewer"
            people={people}
            value={reviewer}
            onChange={setReviewer}
            none="No reviewer"
            error={reviewer.length ? undefined : "Choose a reviewer."}
          />
        </State>
      </Part>
      <Part name="PersonList">
        <State id="person-list" label="The list on a page">
          <PersonList people={people} value={owner} onChange={setOwner} />
        </State>
        <State id="person-list-empty" label="Nobody">
          <PersonList people={[]} value={[]} onChange={nothing} />
        </State>
      </Part>
    </>
  );
}

function Dates() {
  const [deadline, setDeadline] = useState("2026-12-30");
  const [spent, setSpent] = useState("");
  const [month, setMonth] = useState("2026-12");
  const [day, setDay] = useState("2026-12-30");
  return (
    <>
      <Part name="DateChoice">
        <State id="date-choice" label="Chosen, back in time, error">
          <DateChoice
            label="Deadline"
            required
            value={deadline}
            onChange={setDeadline}
            timeZone={TIME_ZONE}
            valueNote="end of the day"
            sheetTitle="Pick the deadline"
          />
          <DateChoice
            label="Date of the expense"
            days="back"
            value={spent}
            onChange={setSpent}
            timeZone={TIME_ZONE}
            error={spent ? undefined : "Choose the date."}
          />
        </State>
      </Part>
      <Part name="MonthGrid">
        <State id="month" label="To choose a day. Some days cannot be chosen">
          <MonthGrid
            month={month}
            value={day}
            onSelect={setDay}
            onMonth={setMonth}
            today="2026-12-24"
            min="2026-12-10"
            max="2027-01-20"
          />
        </State>
        <State id="month-marks" label="With numbers, for the calendar">
          <MonthGrid
            month="2026-12"
            value={day}
            onSelect={setDay}
            today="2026-12-24"
            marks={{ "2026-12-07": 1, "2026-12-24": 3, "2026-12-28": 12, "2026-12-30": 120 }}
          />
        </State>
      </Part>
    </>
  );
}

function Times() {
  const [time, setTime] = useState("16:30");
  return (
    <Part name="TimeField">
      <State id="time" label="Chosen, error">
        <TimeField label="Start" icon={icons.time} value={time} onChange={setTime} step={15} help="India, IST" />
        <TimeField label="End" required value="" start="17:00" onChange={nothing} error="Choose a time." />
      </State>
    </Part>
  );
}

function Searches() {
  const [empty, setEmpty] = useState("");
  const [words, setWords] = useState("Phoenix");
  return (
    <Part name="SearchField">
      <State id="search" label="Empty, filled">
        <SearchField label="Find a person" value={empty} onChange={setEmpty} />
        <SearchField label="Find a project" value={words} onChange={setWords} />
      </State>
      <State id="search-bar" label="In the top bar" on="bar">
        <SearchField label="Search everything" onBar value={empty} onChange={setEmpty} />
      </State>
    </Part>
  );
}

function Switches() {
  const [mic, setMic] = useState(true);
  const [camera, setCamera] = useState(false);
  const [checked, setChecked] = useState(false);
  const [who, setWho] = useState("me");
  const [days, setDays] = useState<readonly string[]>(["mon"]);
  const toggle = (day: string) => setDays(days.includes(day) ? days.filter((one) => one !== day) : [...days, day]);
  return (
    <>
      <Part name="OnOff">
        <State id="on-off" label="On, off, being saved">
          <OnOff label="Microphone" detail={mic ? "We can hear you" : "Others will not hear you"} icon={icons.micOn} value={mic} onChange={setMic} />
          <OnOff label="Camera" icon={icons.cameraOn} value={camera} onChange={setCamera} />
          <OnOff label="Names on the lock screen" detail="Saving" value busy onChange={nothing} />
        </State>
      </Part>
      <Part name="Tick">
        <State id="tick" label="Off, on, long sentence">
          <Tick label="I reviewed the receipt and the amount" on={checked} onChange={setChecked} />
          <Tick label="The photo shows the finished work" on onChange={nothing} />
          <Tick label={LONG_TITLE} on={false} onChange={nothing} />
        </State>
      </Part>
      <Part name="RadioRow">
        <State id="radio" label="One of several">
          <RadioRow label="Only me" selected={who === "me"} onPress={() => setWho("me")} />
          <RadioRow label="My department" detail="Projects, 14 people" selected={who === "team"} onPress={() => setWho("team")} />
        </State>
        <State id="radio-multiple" label="Several can be chosen">
          <RadioRow multiple label="Monday" selected={days.includes("mon")} onPress={() => toggle("mon")} />
          <RadioRow multiple label="Tuesday" selected={days.includes("tue")} onPress={() => toggle("tue")} />
        </State>
      </Part>
    </>
  );
}

function Steppers() {
  const [hours, setHours] = useState(4);
  const [many, setMany] = useState(9999);
  return (
    <Part name="Stepper">
      <State id="stepper" label="With quick choices. It says when the limit is reached">
        <Stepper
          label="working hours"
          value={hours}
          min={1}
          max={24}
          onChange={setHours}
          presets={[
            { label: "2 h", value: 2, spokenLabel: "2 hours" },
            { label: "4 h", value: 4, spokenLabel: "4 hours" },
            { label: "8 h", value: 8, spokenLabel: "8 hours" },
          ]}
          lessLabel="Less time"
          moreLabel="More time"
        />
      </State>
      <State id="stepper-large" label="Large number">
        <Stepper label="panels" value={many} onChange={setMany} />
      </State>
    </Part>
  );
}
