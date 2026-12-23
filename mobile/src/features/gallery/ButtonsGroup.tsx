import { useState } from "react";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button, type ButtonKind } from "../../ui/Button";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { FilterChip } from "../../ui/FilterChip";
import { FloatingButton } from "../../ui/FloatingButton";
import { TextButton } from "../../ui/TextButton";
import { icons } from "../../ui/icons";
import { Frame, NoInsets, Part, State } from "./Show";
import { nothing } from "./examples";

const KINDS: readonly { kind: ButtonKind; name: string; word: string }[] = [
  { kind: "primary", name: "Main action", word: "Approve" },
  { kind: "dark", name: "In a row or card", word: "Join" },
  { kind: "line", name: "Everything else", word: "Take photo" },
  { kind: "onDark", name: "On charcoal", word: "Not now" },
  { kind: "danger", name: "Cannot be undone", word: "Delete it" },
];

export function ButtonsGroup() {
  return (
    <>
      <Part name="Button">
        {KINDS.map(({ kind, name, word }) => (
          <State key={kind} id={`button-${kind}`} label={`${name}: words, icon, busy`} on={kind === "onDark" ? "bar" : "card"} row>
            <Button kind={kind} label={word} onPress={nothing} />
            <Button kind={kind} label={word} icon={icons.check} onPress={nothing} />
            <Button kind={kind} label={word} busy busyLabel="Saving…" onPress={nothing} />
          </State>
        ))}
        <State id="button-after" label="Icon after the word: go on" row>
          <Button kind="dark" label="Next" icon={icons.next} iconAfter onPress={nothing} />
        </State>
        <State id="button-long" label="Long words">
          <Button
            kind="primary"
            label="Approve the expense for the scaffolding and send it to Finance"
            icon={icons.check}
            onPress={nothing}
          />
        </State>
      </Part>
      <Part name="TextButton">
        <State id="text-button" label="Normal, with icon, small" row>
          <TextButton label="See all" onPress={nothing} />
          <TextButton label="Ask AI" icon={icons.askAi} onPress={nothing} />
          <TextButton label="Mark all read" small onPress={nothing} />
        </State>
        <State id="text-button-dark" label="On charcoal" on="bar" row>
          <TextButton label="Try again" onDark onPress={nothing} />
        </State>
      </Part>
      <Part name="FloatingButton">
        <State id="floating-one" label="One">
          <Frame height={96}>
            <FloatingButton main={{ label: "New task", icon: icons.add, onPress: nothing }} />
          </Frame>
        </State>
        <State id="floating-two" label="With a quiet second one">
          <Frame height={160}>
            <FloatingButton
              main={{ label: "New meeting", icon: icons.newMeeting, onPress: nothing }}
              second={{ label: "Join", icon: icons.meetings, onPress: nothing }}
            />
          </Frame>
        </State>
      </Part>
      <Part name="ActionStrip">
        <NoInsets>
          <State id="strip-note" label="Note and main button" wide>
            <ActionStrip note="1 check left" noteIcon={icons.record}>
              <Button kind="primary" label="Submit" icon={icons.send} onPress={nothing} />
            </ActionStrip>
          </State>
          <State id="strip-two" label="A decision" wide>
            <ActionStrip>
              <Button label="Reject" icon={icons.close} onPress={nothing} />
              <Button kind="primary" label="Approve" icon={icons.check} onPress={nothing} />
            </ActionStrip>
          </State>
          <State id="strip-long" label="Long note, busy" wide>
            <ActionStrip note="Finance gets this expense after you approve it, and pays it next week">
              <Button kind="primary" label="Approve" busy busyLabel="Approving…" onPress={nothing} />
            </ActionStrip>
          </State>
        </NoInsets>
      </Part>
      <Part name="ChoiceSwitch">
        <Choices />
      </Part>
      <Part name="FilterChip">
        <Chips />
      </Part>
    </>
  );
}

function Choices() {
  const [two, setTwo] = useState<"mine" | "team">("mine");
  const [four, setFour] = useState<"low" | "medium" | "high" | "critical">("high");
  return (
    <>
      <State id="choice-two" label="Two choices">
        <ChoiceSwitch
          label="Whose tasks"
          options={[
            { value: "mine", label: "My tasks" },
            { value: "team", label: "Team" },
          ]}
          value={two}
          onChange={setTwo}
        />
      </State>
      <State id="choice-four" label="Four choices">
        <ChoiceSwitch
          label="Priority"
          options={[
            { value: "low", label: "Low" },
            { value: "medium", label: "Medium" },
            { value: "high", label: "High" },
            { value: "critical", label: "Critical" },
          ]}
          value={four}
          onChange={setFour}
        />
      </State>
    </>
  );
}

function Chips() {
  const [late, setLate] = useState(true);
  const [mine, setMine] = useState(false);
  return (
    <State id="filter-chip" label="On, off, opens a sheet, long words" row>
      <FilterChip label="Late only" on={late} onPress={() => setLate(!late)} />
      <FilterChip label="My tasks" icon={icons.person} on={mine} onPress={() => setMine(!mine)} />
      <FilterChip label="Filters" icon={icons.filters} onPress={nothing} />
      <FilterChip label="Waiting for the review of the department head" on={false} onPress={nothing} />
    </State>
  );
}
