// No drawing: follows MeetingPeople (rows) and PersonPicker (choices)
// M9-T13.4: a host splits the meeting into small groups, moves people, writes to all rooms and closes them.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  BREAKOUT_COUNTDOWNS,
  MAX_BREAKOUT_ANNOUNCEMENT,
  MAX_BREAKOUT_ROOMS,
  countdownText,
  type BreakoutPerson,
  type BreakoutView,
} from "../../../../../shared/communication/breakouts";
import { Avatar } from "../../../ui/Avatar";
import { Button } from "../../../ui/Button";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { RadioRow } from "../../../ui/RadioRow";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { Stepper } from "../../../ui/Stepper";
import { color, space, text } from "../../../ui/theme";
import { useSecondsLeft } from "./useBreakouts";
import { personKey, useGroupHost } from "./useGroupHost";

export type SmallGroupsSheetProps = {
  open: boolean;
  onClose: () => void;
  company: string;
  /** view and show of useCallBreakouts */
  view: BreakoutView;
  onView: (view: BreakoutView) => unknown;
};

const MAIN = "Main room";

function closeWords(seconds: number): string {
  if (!seconds) return "Close now";
  return seconds === 60 ? "Close in 1 minute" : `Close in ${seconds / 60} minutes`;
}

export function SmallGroupsSheet({ open, onClose, company, view, onView }: SmallGroupsSheetProps) {
  const say = useMessage();
  const host = useGroupHost({ company, view, onView });
  const left = useSecondsLeft(view);
  const [chosen, setChosen] = useState("");
  const [closing, setClosing] = useState(false);
  const person = view.people.find((one) => personKey(one) === chosen && one.supported);
  const askWhen = !person && closing && host.open;
  const { rooms } = host;

  async function put(one: BreakoutPerson, place: number, name: string) {
    setChosen("");
    if (place === host.placeOf(one)) return;
    if ((await host.put(one, place)) && host.open) say({ kind: "done", title: `${one.name} moves to ${name}` });
  }
  async function send() {
    if (await host.sendMessage()) say({ kind: "done", title: "Message sent to all rooms" });
  }
  async function openRooms() {
    if (await host.openRooms()) say({ kind: "done", title: "The rooms are open" });
  }
  async function close(seconds: number) {
    if (!(await host.closeRooms(seconds))) return;
    setClosing(false);
    say(
      seconds
        ? { kind: "done", title: "The countdown started", detail: "Everyone sees when the rooms close." }
        : { kind: "done", title: "The rooms are closed", detail: "Everyone comes back to the main room." },
    );
  }

  const rowOf = (one: BreakoutPerson, first: boolean) => {
    const second = [one.kind === "guest" && "Guest", !one.supported && "Their app stays in the main room"].filter(Boolean).join(", ");
    return (
      <ListRow
        key={personKey(one)}
        first={first}
        title={one.name}
        lead={<Avatar person={{ id: one.id, name: one.name }} decorative />}
        second={second || undefined}
        trail={one.supported ? "Move" : undefined}
        spokenLabel={[one.name, second, one.supported && "Choose another room"].filter(Boolean).join(", ")}
        onPress={one.supported ? () => setChosen(personKey(one)) : undefined}
      />
    );
  };
  const placed = [MAIN, ...rooms.map(({ name }) => name)].map((name, index) => ({
    name,
    people: view.people.filter((one) => host.placeOf(one) === index - 1),
  }));

  return (
    <Sheet
      open={open && view.canManage}
      title={person ? `Move ${person.name}` : askWhen ? "When do the rooms close?" : "Small groups"}
      busy={!!host.busy}
      error={host.error || undefined}
      onClose={() => {
        host.clearError();
        if (person) setChosen("");
        else if (askWhen) setClosing(false);
        else onClose();
      }}
      actions={
        person || askWhen ? undefined : host.open ? (
          <Button
            kind="primary"
            label="Close rooms"
            busy={host.busy === "close"}
            busyLabel="Closing…"
            testID="groups-close"
            onPress={() => {
              host.clearError();
              setClosing(true);
            }}
          />
        ) : rooms.length ? (
          <Button
            kind="primary"
            label="Open rooms"
            icon={icons.smallGroups}
            busy={host.busy === "open"}
            busyLabel="Opening…"
            testID="groups-open"
            onPress={() => void openRooms()}
          />
        ) : undefined
      }
    >
      {person ? (
        placed.map(({ name }, index) => (
          <RadioRow
            key={index}
            label={name}
            selected={host.placeOf(person) === index - 1}
            onPress={() => void put(person, index - 1, name)}
          />
        ))
      ) : askWhen ? (
        BREAKOUT_COUNTDOWNS.map((seconds) => (
          <MenuRow
            key={seconds}
            icon={seconds ? icons.time : icons.close}
            label={closeWords(seconds)}
            detail={seconds ? "Everyone sees the time that is left" : "Everyone comes back to the main room"}
            testID={`groups-close-${seconds}`}
            onPress={() => void close(seconds)}
          />
        ))
      ) : (
        <>
          <View style={styles.part}>
            {left !== null ? (
              <Notice
                icon={icons.time}
                text={countdownText(left)}
                action={{ label: "Keep open", onPress: () => void host.keepOpen() }}
              />
            ) : null}
            {host.stayed.length ? (
              <Notice
                text={`Still in the main room: ${host.stayed.join(", ")}. Their app cannot join a room, or they left the meeting.`}
              />
            ) : null}
            {host.open ? (
              <>
                <Field
                  label="Message to all rooms"
                  multiline
                  maxLength={MAX_BREAKOUT_ANNOUNCEMENT}
                  value={host.message}
                  testID="groups-message"
                  onChangeText={host.setMessage}
                />
                <Button
                  label="Send to all rooms"
                  icon={icons.send}
                  busy={host.busy === "announce"}
                  busyLabel="Sending…"
                  style={styles.end}
                  testID="groups-send"
                  onPress={() => void send()}
                />
              </>
            ) : (
              <>
                <Text style={styles.words}>Choose how many rooms you need. Then split the people.</Text>
                <Stepper
                  label={host.count === 1 ? "room" : "rooms"}
                  min={1}
                  max={MAX_BREAKOUT_ROOMS}
                  value={host.count}
                  onChange={host.setCount}
                  lessLabel="Fewer rooms"
                  moreLabel="More rooms"
                />
                <Button label="Split evenly" icon={icons.people} style={styles.middle} testID="groups-split" onPress={host.split} />
              </>
            )}
          </View>
          {rooms.length
            ? placed.map(({ name, people }, index) => (
                <View key={index} testID="group-room">
                  <SectionTitle title={name} />
                  {people.length ? (
                    people.map((one, at) => rowOf(one, at === 0))
                  ) : (
                    <Text style={styles.nobody}>Nobody is in this room.</Text>
                  )}
                </View>
              ))
            : null}
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  part: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.sm, gap: space.lg },
  words: { ...text.body, color: color.sub },
  middle: { alignSelf: "center" },
  end: { alignSelf: "flex-end" },
  nobody: { ...text.meta, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.sm },
});
