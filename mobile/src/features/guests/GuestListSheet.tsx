// M9-T04.3: the guests of one date, for the organizer and the host. In a call the same people are in People.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { MeetingGuest } from "../../../../shared/communication/meetingGuests";
import { Avatar } from "../../ui/Avatar";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { useAutoMore } from "../../ui/loadMore";
import { Notice } from "../../ui/Notice";
import { Sheet } from "../../ui/Sheet";
import { avatar, color, space, text } from "../../ui/theme";
import { momentWords } from "../meetings/meetingTimes";
import { deviceTimeZone } from "../meetings/useMeetingCalendar";
import { guestStateWords } from "./guestWords";
import { useGuestLinks } from "./useGuestLinks";

export type GuestListSheetProps = {
  company: string;
  meetingId: string;
  occurrenceId: string;
  reconnecting?: boolean;
  onClose: () => void;
};

export function GuestListSheet(props: GuestListSheetProps) {
  return <Guests key={JSON.stringify([props.company, props.meetingId, props.occurrenceId])} {...props} />;
}

function Guests({ company, meetingId, occurrenceId, reconnecting = false, onClose }: GuestListSheetProps) {
  const list = useGuestLinks({ company, meetingId, occurrenceId, withLinks: false, reconnecting });
  const [now] = useState(() => Date.now());
  const [asked, setAsked] = useState<MeetingGuest | null>(null);
  const { guests, ready, pending, rowErrors } = list;
  const zone = deviceTimeZone("UTC");
  const wait = asked?.state === "waiting";
  const visibleGuestIds = new Set(guests.map((guest) => guest.id));
  const hiddenFailure = Object.keys(rowErrors).some((id) => !visibleGuestIds.has(id));

  function lineOf(guest: MeetingGuest) {
    const at = Date.parse(guest.requestedAt || guest.createdAt);
    return [guestStateWords(guest), guest.company, Number.isFinite(at) ? momentWords(at, zone, now) : ""]
      .filter(Boolean)
      .join(", ");
  }

  return (
    <Sheet
      open
      title="Guests"
      error={asked ? undefined : list.problem || list.earlierProblem || undefined}
      onClose={onClose}
    >
      <View style={styles.body}>
        {list.loading ? <Loading label="Loading the guests" /> : null}
        {reconnecting ? <Notice text="Checking your access. One moment." /> : null}
        {list.readProblem ? (
          <Notice kind="red" text={list.readProblem} action={{ label: "Try again", onPress: list.retry }} />
        ) : null}
        {ready && hiddenFailure ? (
          <Notice kind="red" text="A decision could not be confirmed." action={{ label: "Refresh", onPress: list.retry }} />
        ) : null}
        {ready && !guests.length ? (
          <Text style={styles.note}>No guests yet. A guest is here after opening a link of this meeting.</Text>
        ) : null}
      </View>
      {guests.map((guest, at) => (
        <View key={guest.id}>
          <ListRow
            first={!at}
            title={guest.displayName}
            lead={<Avatar person={{ id: guest.id, name: guest.displayName }} size={avatar.row} decorative />}
            second={lineOf(guest)}
            spokenLabel={`${guest.displayName}, guest, ${lineOf(guest)}`}
          />
          {rowErrors[guest.id] ? <Notice kind="red" text={rowErrors[guest.id]} /> : null}
          {ready && (guest.state === "waiting" || guest.state === "admitted") ? (
            <View style={styles.actions}>
              <Button
                label={guest.state === "waiting" ? "Reject" : "Remove"}
                spokenLabel={`${guest.state === "waiting" ? "Reject" : "Remove"} ${guest.displayName}`}
                icon={guest.state === "waiting" ? icons.rejectPerson : icons.removedPerson}
                busy={pending.has(guest.id)}
                onPress={() => setAsked(guest)}
              />
              {guest.state === "waiting" ? (
                <Button
                  kind="primary"
                  label="Approve"
                  spokenLabel={`Approve ${guest.displayName}`}
                  icon={icons.reviewer}
                  busy={pending.has(guest.id)}
                  busyLabel="Approving…"
                  onPress={() => void list.admit(guest)}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      ))}
      {ready && list.loadEarlier ? (
        <Earlier busy={list.earlierBusy} failed={!!list.earlierProblem} load={list.loadEarlier} />
      ) : null}
      {ready ? (
        <Text style={[styles.note, styles.foot]}>
          Guests see only this meeting and its chat. They see no other messages, files, people or work.
        </Text>
      ) : null}

      <ConfirmSheet
        open={!!asked}
        title={asked ? `${wait ? "Reject" : "Remove"} ${asked.displayName}?` : ""}
        detail={wait ? "This guest does not come into the meeting." : "This guest leaves the meeting now."}
        confirmLabel={wait ? "Reject" : "Remove"}
        confirmIcon={wait ? icons.rejectPerson : icons.removedPerson}
        danger
        busy={!!asked && pending.has(asked.id)}
        error={asked ? rowErrors[asked.id] || undefined : undefined}
        onClose={() => setAsked(null)}
        onConfirm={() => {
          if (!asked) return;
          void list.remove(asked).then((done) => {
            if (done) setAsked(null);
          });
        }}
      />
    </Sheet>
  );
}

/** Stands inside the sheet, because only there it knows where the end is. */
function Earlier({ busy, failed, load }: { busy: boolean; failed: boolean; load: () => unknown }) {
  const ask = () => void load();
  useAutoMore({ more: true, busy, failed, load: ask });
  return (
    <View style={styles.earlier}>
      <Button label="Load earlier guests" icon={icons.history} busy={busy} busyLabel="Loading…" onPress={ask} />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.md },
  note: { ...text.note, color: color.sub },
  foot: { padding: space.lg },
  actions: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: space.near,
  },
  earlier: { padding: space.lg, alignItems: "flex-start" },
});
