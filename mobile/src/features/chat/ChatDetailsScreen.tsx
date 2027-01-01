import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { CallKind } from "../../../../shared/communication/meetings";
import type { PresenceEntry } from "../../../../shared/communication/presence";
import { Avatar } from "../../ui/Avatar";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { icons, type AppIcon } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { Screen } from "../../ui/Screen";
import { SectionTitle } from "../../ui/SectionTitle";
import { TextButton } from "../../ui/TextButton";
import { avatar, border, color, radius, size, space, stroke, text } from "../../ui/theme";
import { Tile } from "../../ui/Tile";
import { useTextSize } from "../../ui/useMotion";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { Conversation } from "../shell/workspaceTypes";
import { AddPeopleSheet } from "./details/AddPeopleSheet";
import { KeptFor } from "./details/KeptFor";
import { LeaveChatSheet } from "./details/LeaveChatSheet";
import { MuteSheet } from "./details/MuteSheet";
import { PersonSheet } from "./details/PersonSheet";
import { ReportSheet } from "../safety/ReportSheet";
import { SessionRows } from "./details/SessionRows";
import { ToolRow } from "./details/ToolRow";
import { ROLE_WORDS, useChatDetails } from "./details/useChatDetails";
import { usePresenceOf } from "./details/usePeerPresence";
import { clockWords, dayWords } from "./logic/chatTime";
import { presenceWords } from "./logic/presenceWords";
import { ChatAdminRows } from "./settings/ChatAdminRows";
import { ThreadRows } from "./slots/ThreadRows";
import { ToolRows } from "./slots/ToolRows";
import { WorkRows } from "./slots/WorkRows";

export type ChatDetailsScreenProps = {
  conversation: Conversation;
  name: string;
  presence?: PresenceEntry; // of the other person of a direct chat
  onChanged: () => Promise<void>; // people or rules changed: the page reads the chat again
  onBack: () => void;
  onLeft: () => void; // this person is not in the chat any more
  onCall?: (kind: CallKind) => void; // left out without the right to call
  onSearch: () => void;
  onMessage: (messageId: string) => void;
  onChat: (id: string) => void; // another chat
  onLastSeen: () => void; // the page that says who can see it
};

// The other rows of the page stand under the people, so the rest comes with a tap and not by itself
const FIRST_PEOPLE = 30;

type OpenSheet = "mute" | "add" | "leave" | "archive" | "block" | null;

/** When the person was there: "Yesterday at 5:40 pm". */
export function seenWords(presence: PresenceEntry | undefined, now: Date): string {
  if (presence?.status === "online") return "Online now";
  if (presence?.status === "in_call") return "In a call now";
  if (presence?.status === "dnd" && !presence.lastSeenAt) return "Online, do not disturb";
  const clock = presence?.lastSeenAt ? clockWords(presence.lastSeenAt) : "";
  return presence?.lastSeenAt && clock ? `${dayWords(presence.lastSeenAt, now)} at ${clock}` : "Not known now";
}

// M7-T13: who is in the chat and what its rules are. A row that this person may not use is not there
export function ChatDetailsScreen(props: ChatDetailsScreenProps) {
  const { name, presence, onChanged, onBack, onLeft, onCall, onSearch, onMessage, onChat, onLastSeen } = props;
  const w = useWorkspace();
  const say = useMessage();
  const { large } = useTextSize();
  const details = useChatDetails(props.conversation, onChanged);
  const { conversation, members, names, rights, direct, me, busy, error } = details;
  const [sheet, setSheet] = useState<OpenSheet>(null);
  const [personId, setPersonId] = useState("");
  const [everyone, setEveryone] = useState(false);
  const [reported, setReported] = useState({ id: "", name: "" }); // stays while its sheet goes down
  const [reporting, setReporting] = useState(false);
  const report = (id: string, person: string) => {
    setReported({ id, name: person });
    setReporting(true);
  };
  const nameOf = (id: string) => names[id] ?? "Company member";

  const open = (next: OpenSheet) => {
    details.clearError();
    setSheet(next);
  };
  const close = () => open(null);
  const choosePerson = (id: string) => {
    details.clearError();
    setPersonId(id);
  };
  async function finish(change: Promise<boolean>, told: string) {
    if (!(await change)) return;
    setSheet(null);
    setPersonId("");
    say({ kind: "done", title: told });
  }
  async function leave(next?: string) {
    if (!(await details.leave(next))) return;
    say({ kind: "done", title: `You left ${name}` });
    onLeft();
  }
  async function write(userId: string) {
    const chat = await details.directChat(userId);
    if (chat) onChat(chat);
  }

  const peer = direct ? w.work?.people.find(({ id }) => id === conversation.peerId) : undefined;
  const kind = conversation.kind === "channel" ? "Channel" : "Group";
  const count = `${members.length} ${members.length === 1 ? "person" : "people"}`;
  const second = direct
    ? peer?.title || w.work?.departments.find(({ id }) => id === peer?.departmentId)?.name
    : [kind, members.length ? count : ""].filter(Boolean).join(", ");
  const firstName = name.split(" ")[0] || name;
  const tiles: { label: string; icon: AppIcon; onPress: () => void }[] = [
    ...(onCall
      ? [
          { label: "Audio", icon: icons.call, onPress: () => onCall("audio") },
          { label: "Video", icon: icons.cameraOn, onPress: () => onCall("video") },
        ]
      : []),
    { label: "Search", icon: icons.search, onPress: onSearch },
    { label: "Mute", icon: icons.pauseAlerts, onPress: () => open("mute") },
  ];

  const now = new Date();
  const meFirst = [...members].sort((a, b) => Number(b.userId === me) - Number(a.userId === me));
  const listed = everyone ? meFirst : meFirst.slice(0, FIRST_PEOPLE);
  const presenceOf = usePresenceOf(details.company, direct ? [] : listed.map(({ userId }) => userId).filter((id) => id !== me));
  const person = members.find(({ userId }) => userId === personId) ?? null;
  const changes = rights.manage && !!person && person.role !== "owner";
  const mayOwn = rights.owner && details.nextOwners.some(({ userId }) => userId === personId);
  const pick = (id: string) => {
    const one = w.work?.people.find((somebody) => somebody.id === id);
    return { id, name: nameOf(id), detail: one?.title || undefined };
  };

  return (
    <Screen title="Chat details" topBar={{ onBack, backLabel: "Back to chat" }} testID="chat-details">
      <View style={styles.head}>
        {direct ? (
          <Avatar person={{ id: conversation.peerId ?? conversation.id, name }} size={avatar.detail} decorative />
        ) : (
          <ChatPicture conversation={conversation} />
        )}
        <Text accessibilityRole="header" style={styles.name}>
          {name}
        </Text>
        {second ? <Text style={styles.second}>{second}</Text> : null}
        <View style={styles.tiles}>
          {tiles.map(({ label, icon, onPress }) => (
            <Tile
              key={label}
              kind="action"
              label={label}
              icon={icon}
              onPress={onPress}
              spokenLabel={label === "Audio" || label === "Video" ? `${label} call` : undefined}
              style={large ? styles.wideTile : styles.tile}
              testID={`details-${label.toLowerCase()}`}
            />
          ))}
        </View>
      </View>

      {error && !sheet && !personId ? (
        <View style={styles.notice}>
          <Notice kind="red" text={error} />
        </View>
      ) : null}

      {direct ? (
        <>
          <SectionTitle title="Last seen" />
          <View style={styles.lastSeen} testID="details-last-seen">
            <icons.time size={size.icon} color={color.ink} strokeWidth={stroke.icon} />
            <Text style={styles.lastSeenWords}>{seenWords(presence, new Date())}</Text>
          </View>
          <ToolRow
            icon={icons.review}
            label="Who can see yours"
            look="tight"
            onPress={onLastSeen}
            testID="details-who-sees"
          />
        </>
      ) : (
        <>
          <SectionTitle title={members.length ? `People, ${members.length}` : "People"} />
          {rights.manage ? (
            <MenuRow icon={icons.invite} label="Add people" onPress={() => open("add")} testID="details-add-people" />
          ) : null}
          {details.ready ? (
            <>
              {listed.map((member, index) => {
                const role = ROLE_WORDS[member.role];
                const mine = member.userId === me;
                const title = mine ? "You" : nameOf(member.userId);
                const seen = mine ? "" : presenceWords(presenceOf(member.userId), now);
                return (
                  <ListRow
                    key={member.userId}
                    look="tight"
                    first={index === 0}
                    title={title}
                    second={seen || undefined}
                    lead={
                      <Avatar person={{ id: member.userId, name: nameOf(member.userId) }} size={avatar.row} decorative />
                    }
                    trail={role ? <Text style={styles.role}>{role}</Text> : undefined}
                    spokenLabel={[title, role, seen].filter(Boolean).join(", ")}
                    onPress={mine ? undefined : () => choosePerson(member.userId)}
                    testID="details-person"
                  />
                );
              })}
              {!everyone && members.length > FIRST_PEOPLE ? (
                <View style={styles.everyone}>
                  <TextButton
                    label={`Show all ${members.length}`}
                    spokenLabel={`Show all ${members.length} people`}
                    onPress={() => setEveryone(true)}
                    testID="details-all-people"
                  />
                </View>
              ) : null}
            </>
          ) : details.failed ? (
            <View style={styles.notice}>
              <Notice
                kind="red"
                text="The people of this chat could not be read."
                action={{ label: "Try again", onPress: details.retry }}
              />
            </View>
          ) : (
            <Loading label="Reading the people" />
          )}
        </>
      )}

      <KeptFor company={details.company} conversation={conversation.id} />

      <SectionTitle title="More in this chat" />
      <SessionRows conversation={conversation} />
      <WorkRows />
      <ThreadRows conversation={conversation.id} forum={conversation.layout === "forum"} />
      <ToolRows conversation={conversation} people={members.length} />
      <ChatAdminRows conversation={conversation} role={members.find(({ userId }) => userId === me)?.role} />

      <View style={styles.last}>
        {rights.archive ? (
          <MenuRow
            icon={conversation.archived ? icons.undo : icons.lock}
            label={conversation.archived ? "Reopen chat" : "Archive chat"}
            onPress={() => (conversation.archived ? void finish(details.archive(false), "Chat reopened") : open("archive"))}
            testID="details-archive"
          />
        ) : null}
        {rights.leave ? (
          <MenuRow icon={icons.signOut} label="Leave chat" danger onPress={() => open("leave")} testID="details-leave" />
        ) : null}
        {rights.block ? (
          <MenuRow
            icon={icons.notAllowed}
            label={`${conversation.blockedByYou ? "Unblock" : "Block"} ${firstName}`}
            danger={!conversation.blockedByYou}
            onPress={() =>
              conversation.blockedByYou ? void finish(details.block(false), `${firstName} is not blocked now`) : open("block")
            }
            testID="details-block"
          />
        ) : null}
        {conversation.kind === "dm" && conversation.peerId ? (
          <MenuRow
            icon={icons.missing}
            label={`Report ${firstName}`}
            danger
            onPress={() => report(conversation.peerId ?? "", name)}
            testID="details-report"
          />
        ) : null}
      </View>

      <PersonSheet
        person={person}
        name={person ? nameOf(person.userId) : ""}
        busy={busy}
        error={error}
        onMessage={() => void write(personId)}
        onRole={changes ? (role) => void finish(details.setRole(personId, role), "Role changed") : undefined}
        onOwner={
          mayOwn
            ? () => void finish(details.setRole(personId, "owner"), `${nameOf(personId)} is the owner now`)
            : undefined
        }
        onRemove={
          changes ? () => person && void finish(details.remove(person), `${nameOf(personId)} was removed`) : undefined
        }
        onReport={() => {
          choosePerson("");
          report(personId, nameOf(personId));
        }}
        onClose={() => choosePerson("")}
      />
      <ReportSheet
        open={reporting}
        company={w.company}
        target={{ kind: "person", userId: reported.id }}
        title={`Report ${reported.name}`}
        intro="The founder, the CEO and the administrators of your company see your report."
        onClose={() => setReporting(false)}
      />
      <AddPeopleSheet
        open={sheet === "add"}
        people={details.others.map(({ id, name: fullName, title }) => ({ id, name: fullName, detail: title || undefined }))}
        busy={busy}
        error={error}
        onAdd={(ids) => void finish(details.add(ids), ids.length > 1 ? `${ids.length} people added` : "Person added")}
        onClose={close}
      />
      <LeaveChatSheet
        open={sheet === "leave"}
        everyone={conversation.public}
        owner={rights.owner}
        people={details.nextOwners.map(({ userId }) => pick(userId))}
        busy={busy}
        error={error}
        onLeave={(next) => void leave(next)}
        onClose={close}
      />
      <MuteSheet open={sheet === "mute"} onClose={close} company={details.company} conversation={conversation.id} />
      <ConfirmSheet
        open={sheet === "archive"}
        title="Archive this chat?"
        detail="Nobody can write or call in it until it is reopened. Everybody can still read it."
        confirmLabel="Archive"
        busy={busy}
        busyLabel="Archiving…"
        error={error || undefined}
        onConfirm={() => void finish(details.archive(true), "Chat archived")}
        onClose={close}
      />
      <ConfirmSheet
        open={sheet === "block"}
        title={`Block ${firstName}?`}
        detail={`You and ${firstName} cannot send each other private messages or call each other until you unblock. ${firstName} is not told.`}
        confirmLabel="Block"
        confirmIcon={icons.notAllowed}
        danger
        busy={busy}
        busyLabel="Blocking…"
        error={error || undefined}
        onConfirm={() => void finish(details.block(true), `${firstName} is blocked`)}
        onClose={close}
      />
    </Screen>
  );
}

const PICTURE_ICON = 46;

// The picture of a group or a channel: its own emoji, or what kind of chat it is
function ChatPicture({ conversation: { icon, kind, spaceId } }: { conversation: Conversation }) {
  const Kind = spaceId ? icons.place : icons.people;
  return (
    <View aria-hidden style={styles.picture}>
      {icon ? (
        <Text style={styles.emoji}>{icon}</Text>
      ) : kind === "channel" && !spaceId ? (
        <Text style={styles.hash}>#</Text>
      ) : (
        <Kind size={PICTURE_ICON} color={color.ink} strokeWidth={stroke.icon} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  head: {
    alignItems: "center",
    gap: space.snug,
    paddingTop: space.xl + space.xxs, // 22 in the design
    paddingHorizontal: space.lg,
    paddingBottom: space.fields,
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  picture: {
    width: avatar.detail,
    height: avatar.detail,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: color.soft,
  },
  emoji: text.emojiBig,
  hash: { ...text.amount, color: color.ink },
  name: { ...text.detailName, color: color.ink, textAlign: "center" },
  second: { ...text.note, color: color.sub, textAlign: "center" },
  tiles: { alignSelf: "stretch", flexDirection: "row", flexWrap: "wrap", gap: space.sm, marginTop: space.md },
  tile: { flex: 1 },
  wideTile: { flexGrow: 1, flexBasis: "45%" },
  notice: { padding: space.lg },
  everyone: { paddingHorizontal: space.lg, alignItems: "flex-start" },
  lastSeen: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.wide,
    paddingHorizontal: space.lg,
    backgroundColor: color.card,
    borderTopWidth: border.line,
    borderBottomWidth: border.line,
    borderColor: color.line,
  },
  lastSeenWords: { ...text.rowTitle, flex: 1, color: color.ink },
  role: { ...text.metaSemi, color: color.sub, textAlign: "right" },
  last: { marginTop: space.block, marginBottom: space.block, borderBottomWidth: border.line, borderBottomColor: color.line },
});
