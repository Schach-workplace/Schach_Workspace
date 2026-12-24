// M9-T06.2: the chat of a group meeting. It offers only chats in which all chosen people are (G-MEET-D02).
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

export const NEW_GROUP = "New group chat with these people";

export type MeetingChatFieldProps = {
  company: string;
  rooms: readonly MeetingRoom[] | null; // null while they are on their way
  labels: ReadonlyMap<string, string>; // names of the chats. Equal names are told apart
  people: readonly string[]; // ids of the invited people
  value: string; // id of the chat, or ""
  makeNew: boolean; // the chat is made with the meeting
  error?: string;
  onOpen: () => boolean; // false: the chats did not load and are read again
  onChange: (room: string) => void; // "": a new group chat
};

type OffersProps = Omit<MeetingChatFieldProps, "error" | "onOpen" | "rooms"> & { rooms: readonly MeetingRoom[] };

export function MeetingChatField({
  company, rooms, labels, people, value, makeNew, error, onOpen, onChange,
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
        value={makeNew ? NEW_GROUP : (labels.get(value) ?? "")}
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
            makeNew={makeNew}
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
function Offers({ company, rooms, labels, people, value, makeNew, onChange }: OffersProps) {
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
            : "There is no chat with all chosen people yet."}
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Meeting chat">
        {offer.map((id) => (
          <RadioRow key={id} label={labels.get(id) ?? "Chat"} selected={id === value} onPress={() => onChange(id)} />
        ))}
        {people.length && !offer.length ? (
          <RadioRow
            label={NEW_GROUP}
            detail="It is made when you schedule the meeting"
            selected={makeNew}
            onPress={() => onChange("")}
          />
        ) : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  part: { paddingHorizontal: space.lg, paddingBottom: space.lg },
  note: { ...text.note, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.md },
});
