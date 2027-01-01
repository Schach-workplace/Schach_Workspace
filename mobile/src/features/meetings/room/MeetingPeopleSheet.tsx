// M9-T10.3: People: who waits, who is in the meeting (raised hands first), who was removed. The buttons of the host
// are there only when the server says that this person has the right.
import { StyleSheet, Text, View } from "react-native";
import type { ModerationParticipant, ModerationState } from "../../../../../shared/communication/meetingModeration";
import { Avatar } from "../../../ui/Avatar";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { MenuRow } from "../../../ui/MenuRow";
import { Notice } from "../../../ui/Notice";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { avatar, border, color, size, space, stroke, text } from "../../../ui/theme";
import { lobbyModeWords, lobbyWords } from "../meetingWords";
import type { useLobby } from "../useLobby";
import { outsideLine, personLine, type PersonRow } from "./meetingPeople";

export type MeetingPeopleSheetProps = {
  open: boolean;
  onClose: () => void;
  rows: readonly PersonRow[];
  lobby: ReturnType<typeof useLobby>;
  /** null: not read yet, or this person may not read it. */
  moderation: ModerationState | null;
  /** Name of a member who waits and has no name in the list. */
  nameOf: (userId: string) => string;
  /** There is something to do with this person. */
  canOpen: (row: PersonRow) => boolean;
  onPerson: (row: PersonRow) => void;
  onLetBackIn: (person: ModerationParticipant) => void;
  /** Left out: this person may not lower the hands of others. */
  onLowerAll?: () => void;
  onMuteAll: () => void;
  onAllowMicrophones: () => void;
  onWhoWaits: () => void;
  onTakeOver: () => void;
  /** The key of the action that runs now. */
  busy: string;
  error?: string;
  /** Shown on the page of the meeting, not in the call: there is no microphone or camera to tell about. */
  outside?: boolean;
  /** Only outside of the call, and only with the right. In the call the red button asks. */
  onEndForAll?: () => void;
};

export function MeetingPeopleSheet({
  open,
  onClose,
  rows,
  lobby,
  moderation,
  nameOf,
  canOpen,
  onPerson,
  onLetBackIn,
  onLowerAll,
  onMuteAll,
  onAllowMicrophones,
  onWhoWaits,
  onTakeOver,
  busy,
  error,
  outside = false,
  onEndForAll,
}: MeetingPeopleSheetProps) {
  const host = !!moderation?.me.canModerate;
  const waiting = lobby.host ? lobby.waiting : [];
  const removed = host ? (moderation?.participants.filter((one) => one.removed) ?? []) : [];
  const settings = lobby.lobby?.lobby;
  return (
    <Sheet open={open} title="People" onClose={onClose} error={error || lobby.notice || lobby.decisionNotice || undefined}>
      {moderation && !moderation.hostAvailable ? (
        <View style={styles.notice}>
          <Notice
            icon={icons.reviewer}
            text="The host is gone"
            action={moderation.me.canClaimHost ? { label: "Take over", onPress: onTakeOver } : undefined}
          />
        </View>
      ) : null}

      {waiting.length ? (
        <>
          <SectionTitle tight title={`${lobbyWords.waiting}, ${waiting.length}`} />
          {waiting.map((entry) => {
            const name = entry.displayName || (entry.userId ? nameOf(entry.userId) : "Guest");
            const second = entry.guest ? ["Guest", entry.company].filter(Boolean).join(", ") : "Member of the company";
            return (
              <View key={entry.id} testID="meeting-waiting" style={styles.waiting}>
                <View accessible accessibilityLabel={`${name}, ${second}`} style={styles.person}>
                  <Avatar person={{ id: entry.userId || entry.id, name }} size={avatar.bar} decorative />
                  <View style={styles.words}>
                    <Text style={styles.name}>{name}</Text>
                    <Text style={styles.second}>{second}</Text>
                  </View>
                </View>
                <View style={styles.decide}>
                  <Button
                    label={lobbyWords.refuse}
                    spokenLabel={`${lobbyWords.refuse} ${name}`}
                    busy={lobby.pending?.has(entry.id)}
                    onPress={() => void lobby.refuse(entry)}
                    testID="meeting-reject"
                  />
                  <Button
                    kind="dark"
                    label={lobbyWords.letIn}
                    spokenLabel={`${lobbyWords.letIn} ${name}`}
                    busy={lobby.pending?.has(entry.id)}
                    onPress={() => void lobby.letIn(entry)}
                    testID="meeting-approve"
                  />
                </View>
                {lobby.rowErrors?.[entry.id] ? <Text style={styles.second}>{lobby.rowErrors[entry.id]}</Text> : null}
              </View>
            );
          })}
        </>
      ) : null}

      <SectionTitle tight title={`${lobbyWords.inMeeting}, ${rows.length}`} />
      {rows.map((row, index) => {
        const line = outside ? outsideLine(row) : personLine(row);
        const name = row.you ? "You" : row.name;
        const press = canOpen(row) ? () => onPerson(row) : undefined;
        return (
          <ListRow
            key={row.key}
            first={index === 0}
            title={name}
            second={line || undefined}
            lead={<Avatar person={{ id: row.id, name: row.name }} size={avatar.bar} decorative />}
            trail={
              press ? (
                <View style={styles.more}>
                  <icons.moreActions size={size.icon} color={color.ink} strokeWidth={stroke.icon} />
                  <Text style={styles.moreWord}>More</Text>
                </View>
              ) : undefined
            }
            onPress={press}
            spokenLabel={[name, line].filter(Boolean).join(", ") + (press ? `. More for ${name}` : "")}
            testID="meeting-person"
          />
        );
      })}

      {removed.length ? (
        <>
          <SectionTitle title="Removed" />
          {removed.map((one, index) => (
            <ListRow
              key={one.id}
              first={index === 0}
              title={one.name}
              second={one.guest ? "Guest" : "Cannot join again"}
              lead={<Avatar person={{ id: one.id, name: one.name }} size={avatar.bar} decorative />}
              end={
                one.guest ? undefined : (
                  <Button
                    label="Let back in"
                    spokenLabel={`Let ${one.name} back in`}
                    busy={busy === `readmit:${one.id}`}
                    onPress={() => onLetBackIn(one)}
                    testID="meeting-let-back-in"
                  />
                )
              }
            />
          ))}
        </>
      ) : null}

      {host && moderation?.audioLocked ? (
        <View style={styles.notice}>
          <Notice
            icon={icons.micOff}
            text="People cannot turn on their microphone"
            action={{ label: "Allow", onPress: onAllowMicrophones, spokenLabel: "Allow people to turn on their microphone" }}
          />
        </View>
      ) : null}
      {host || lobby.host ? (
        <View style={styles.bottom}>
          {host ? <Button icon={icons.micOff} label="Mute all" onPress={onMuteAll} testID="meeting-mute-all" /> : null}
          {lobby.host && settings ? (
            <Button
              icon={icons.lock}
              label={settings.locked ? lobbyWords.unlock : lobbyWords.lock}
              busy={lobby.busy === "lock"}
              onPress={() => void lobby.setLocked(!settings.locked)}
              testID="meeting-lock"
            />
          ) : null}
          {onLowerAll ? (
            <Button icon={icons.raiseHand} label="Lower all hands" onPress={onLowerAll} testID="meeting-lower-all" />
          ) : null}
        </View>
      ) : null}
      {lobby.host && settings ? (
        <MenuRow
          icon={icons.letIn}
          label={lobbyWords.whoWaits}
          detail={`${lobbyModeWords[settings.lobbyMode]}. ${settings.capacity} seats`}
          onPress={onWhoWaits}
          testID="meeting-who-waits"
        />
      ) : null}
      {onEndForAll ? (
        <MenuRow
          danger
          icon={icons.leave}
          label="End for everyone"
          detail="Everybody leaves the meeting now"
          onPress={onEndForAll}
          testID="meeting-end-for-everyone"
        />
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  notice: { paddingHorizontal: space.lg, paddingVertical: space.sm },
  // The buttons stand under the name
  waiting: {
    paddingTop: space.near,
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
    borderTopWidth: border.line,
    borderTopColor: color.line,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: space.near,
  },
  person: { flexGrow: 1, flexShrink: 1, flexBasis: "100%", flexDirection: "row", alignItems: "center", gap: space.md },
  words: { flex: 1, minWidth: 0 },
  name: { ...text.rowTitle, color: color.ink },
  second: { ...text.meta, color: color.sub },
  decide: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: space.sm },
  more: { alignItems: "center", minWidth: size.touch },
  moreWord: { ...text.callLabel, color: color.ink },
  bottom: {
    paddingTop: space.wide,
    paddingHorizontal: space.lg,
    paddingBottom: space.wide,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.near,
  },
});
