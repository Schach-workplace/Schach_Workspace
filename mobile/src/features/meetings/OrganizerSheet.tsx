// M9-T05.2: gives the meeting to another organizer (G-MEET-C12). Only an invited person who is still in the chat.
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { meetingPersonLabels, type Meeting } from "../../../../shared/communication/meetings";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { Notice } from "../../ui/Notice";
import { PersonList } from "../../ui/PersonPicker";
import { Sheet } from "../../ui/Sheet";
import { space } from "../../ui/theme";
import { useRoomMembers, type MeetingPerson } from "./useRoomMembers";

export type OrganizerSheetProps = {
  company: string;
  meeting: Meeting;
  people?: readonly MeetingPerson[]; // of the company, for names
  busy: boolean;
  onGive: (to: string, name: string) => void;
  onClose: () => void;
};

/** Mounted only while it is open. */
export function OrganizerSheet({ company, meeting, people, busy, onGive, onClose }: OrganizerSheetProps) {
  const roster = useRoomMembers(company, meeting.conversationId, meeting.organizerId);
  const [to, setTo] = useState("");
  const person = (id: string) => people?.find((one) => one.id === id);
  const labels = meetingPersonLabels(
    roster.members
      .filter(({ userId }) => meeting.invitees.some((one) => one.role === "attendee" && one.userId === userId))
      .map(({ userId, displayName }) => ({
        id: userId,
        name: displayName || person(userId)?.name || "Member",
        employeeId: person(userId)?.employeeId,
      })),
  );
  const name = labels.get(to) ?? "";
  return (
    <Sheet open title="Give to another organizer" busy={busy} onClose={onClose}>
      {roster.loading ? <Loading label="Loading the people" /> : null}
      {roster.error ? (
        <View style={styles.note}>
          <Notice
            kind="red"
            text="We could not load the people of this chat."
            action={{ label: "Try again", onPress: roster.retry }}
          />
        </View>
      ) : null}
      {!roster.loading && !roster.error ? (
        labels.size ? (
          <PersonList
            intro="This person can then change the meeting, invite people and cancel it."
            people={Array.from(labels, ([id, label]) => ({ id, name: label }))}
            value={to ? [to] : []}
            onChange={([id]) => setTo(id ?? "")}
          />
        ) : (
          <View style={styles.note}>
            <Notice text="Invite somebody first. Only an invited person can become the organizer." />
          </View>
        )
      ) : null}
      <ConfirmSheet
        open={!!name}
        title={`Give the meeting to ${name}?`}
        detail="You stay invited, but you cannot change the meeting any more."
        confirmLabel="Give it"
        confirmIcon={icons.reviewer}
        busy={busy}
        onClose={() => setTo("")}
        onConfirm={() => onGive(to, name)}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  note: { paddingHorizontal: space.lg, paddingBottom: space.md },
});
