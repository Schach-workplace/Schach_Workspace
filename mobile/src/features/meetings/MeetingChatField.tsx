// M9-T06.2: the chat of a meeting. Nobody has to choose it: without a choice it is the chat with only these people. It
// offers only chats in which all chosen people are (G-MEET-D02).
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View, type HostInstance } from "react-native";
import type { MeetingRoom } from "../../../../shared/communication/meetings";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { Notice } from "../../ui/Notice";
import { RadioRow } from "../../ui/RadioRow";
import { SelectField } from "../../ui/SelectField";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { chatsWithAll, groupChats } from "./meetingChat";

/** The choice that needs no choice: the app finds this chat or makes it. */
const own = (people: readonly string[]) => (people.length === 1 ? "Private chat with this person" : "Chat with only these people");

export type MeetingChatFieldProps = {
  company: string;
  rooms: readonly MeetingRoom[] | null; // null while they are on their way
  labels: ReadonlyMap<string, string>; // names of the chats. Equal names are told apart
  people: readonly string[]; // ids of the invited people
  value: string; // id of the chat, or ""
  error?: string;
  onOpen: () => boolean; // false: the chats did not load and are read again
  onChange: (room: string) => void; // "": the chat with only these people
};

type OffersProps = Omit<MeetingChatFieldProps, "error" | "onOpen" | "rooms"> & { rooms: readonly MeetingRoom[] };

export function MeetingChatField({
  company, rooms, labels, people, value, error, onOpen, onChange,
}: MeetingChatFieldProps) {
  const [open, setOpen] = useState(false);
  const field = useRef<HostInstance>(null);
  return (
    <>
      <SelectField
        ref={field}
        label="Meeting chat"
        required
        icon={icons.chat}
        value={labels.get(value) ?? (people.length ? own(people) : "")}
        placeholder="Choose a chat"
        error={error}
        onPress={() => {
          if (onOpen()) setOpen(true);
        }}
      />
      <Sheet open={open} title="Meeting chat" onClose={() => setOpen(false)} returnFocusTo={field}>
        {open && !rooms ? <Loading label="Loading the chats" /> : null}
        {open && rooms ? (
          <Offers
            company={company}
            rooms={rooms}
            labels={labels}
            people={people}
            value={value}
            onChange={(room) => {
              onChange(room);
              setOpen(false);
            }}
          />
        ) : null}
      </Sheet>
    </>
  );
}

/** Only while the sheet is open: then the people do not change. */
function Offers({ company, rooms, labels, people, value, onChange }: OffersProps) {
  const [asked] = useState({ rooms, people });
  const [offer, setOffer] = useState<readonly string[] | "failed" | null>(() =>
    people.length ? null : groupChats(rooms).map(({ id }) => id),
  );
  const [attempt, setAttempt] = useState(0);
  const [known] = useState(() => new Map<string, readonly string[]>());
  useEffect(() => {
    if (!asked.people.length) return;
    let live = true;
    chatsWithAll(company, asked.rooms, asked.people, known).then(
      (found) => live && setOffer(found),
      () => live && setOffer("failed"),
    );
    return () => {
      live = false;
    };
  }, [company, asked, known, attempt]);

  if (offer === null) return <Loading label="Looking for chats with all of them" />;
  if (offer === "failed")
    return (
      <View style={styles.part}>
        <Notice
          kind="red"
          text="The chats did not load. Check your internet, then try again."
          action={{
            label: "Try again",
            onPress: () => {
              setOffer(null);
              setAttempt((n) => n + 1);
            },
          }}
        />
      </View>
    );
  return (
    <>
      <Text style={styles.note}>
        {!people.length
          ? "Only people of this chat can be invited."
          : offer.length
            ? "All chosen people are in these chats."
            : "No other chat has all chosen people."}
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Meeting chat">
        {people.length ? (
          <RadioRow
            label={own(people)}
            detail="If there is none, it is made with the meeting"
            selected={!labels.has(value)}
            onPress={() => onChange("")}
          />
        ) : null}
        {offer.map((id) => (
          <RadioRow key={id} label={labels.get(id) ?? "Chat"} selected={id === value} onPress={() => onChange(id)} />
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  part: { paddingHorizontal: space.lg, paddingBottom: space.lg },
  note: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.md },
});
