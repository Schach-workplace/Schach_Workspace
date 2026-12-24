// M9-T05.3: invites more people of the chat to a planned meeting (G-MEET-C11). Only for the organizer.
import { StyleSheet, View } from "react-native";
import { meetingPersonLabels } from "../../../../shared/communication/meetings";
import { Button } from "../../ui/Button";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { Notice } from "../../ui/Notice";
import { PersonList } from "../../ui/PersonPicker";
import { Sheet } from "../../ui/Sheet";
import { space } from "../../ui/theme";
import { problemWords } from "./meetingProblem";
import { seatWords } from "./meetingWords";
import { useInvitePeople } from "./useMeetingActions";
import { MEETING_INVITE_LIMIT, type MeetingPerson } from "./useRoomMembers";

export type InvitePeopleSheetProps = {
  company: string;
  meetingId: string;
  conversationId: string;
  capacity?: number; // seats of this date, with the organizer
  people?: readonly MeetingPerson[]; // of the company, for names
  onSaved: () => void;
  onClose: () => void;
};

/** Mounted only while it is open, so a choice is never carried to another meeting. */
export function InvitePeopleSheet({
  company,
  meetingId,
  conversationId,
  capacity,
  people,
  onSaved,
  onClose,
}: InvitePeopleSheetProps) {
  const invite = useInvitePeople({ company, meetingId, conversationId, onSaved });
  const { meeting, roster, candidates, chosen, ready, allowed, refused, problem } = invite;
  const person = (id: string) => people?.find((one) => one.id === id);
  // Two people with the same name are told apart, also when one of them is invited already
  const labels = meetingPersonLabels(
    roster.members.map(({ userId, displayName }) => ({
      id: userId,
      name: displayName || person(userId)?.name || "Member",
      employeeId: person(userId)?.employeeId,
    })),
  );
  const seats = capacity ?? meeting?.capacity;
  const open = ready && allowed;
  return (
    <Sheet
      open
      title="Invite people"
      busy={invite.busy}
      onClose={onClose}
      actions={
        open && candidates.length ? (
          <Button
            kind="primary"
            label={chosen.length ? `Invite ${chosen.length}` : "Invite"}
            spokenLabel={chosen.length === 1 ? "Invite 1 person" : `Invite ${chosen.length} people`}
            icon={icons.invite}
            busy={invite.busy}
            busyLabel="Inviting…"
            testID="meeting-invite-send"
            onPress={() => {
              if (invite.canSend) void invite.submit();
            }}
          />
        ) : undefined
      }
    >
      <View style={styles.notes}>
        {!meeting && !problem ? <Loading label="Loading the people" /> : null}
        {meeting && !allowed ? <Notice text="Only the organizer of a planned meeting can invite people." /> : null}
        {problem ? (
          <Notice
            kind="red"
            text={problemWords(problem)}
            action={
              refused || (meeting && !problem.refresh)
                ? undefined
                : { label: meeting ? "Refresh" : "Try again", onPress: invite.refresh }
            }
          />
        ) : null}
        {roster.error ? (
          <Notice
            kind="red"
            text="We could not load the people of this chat."
            action={{ label: "Try again", onPress: roster.retry }}
          />
        ) : null}
        {open && invite.outdated ? (
          <Notice
            kind="red"
            text="Somebody you chose is invited already, or left the chat."
            action={{ label: "Take them off", onPress: invite.dropOutdated }}
          />
        ) : null}
        {open && invite.tooMany ? (
          <Notice kind="red" text={`A meeting can have ${MEETING_INVITE_LIMIT} invited people. Choose fewer.`} />
        ) : null}
        {open && seats && invite.invited.size + chosen.length > seats ? <Notice text={seatWords(seats)} /> : null}
        {open && !candidates.length ? (
          <Notice text="Everybody in this chat is invited. To invite somebody else, add this person to the chat first." />
        ) : null}
      </View>
      {open && candidates.length ? (
        <PersonList
          multiple
          intro="People of the chat of this meeting"
          people={candidates.map(({ userId }) => ({ id: userId, name: labels.get(userId) ?? "Member" }))}
          value={chosen}
          onChange={invite.setChosen}
        />
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  notes: { paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.md },
});
