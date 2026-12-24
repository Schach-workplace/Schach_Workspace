// No drawing: follows CompanySettings
// M7-T20.2 (G-CHAT-C16): who can join. A private chat: invitations. An open channel: banned people, and which old
// messages new people see.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  canChooseHistoryVisibility,
  historyVisibilityOf,
  membershipActions,
  pendingInvitations,
  roomInvitationLink,
  showHistoryVisibilityControl,
  type HistoryVisibility,
  type RoomBan,
  type RoomInvitation,
} from "../../../../../shared/communication/membership";
import { client } from "../../../client";
import { Avatar } from "../../../ui/Avatar";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { FieldFrame } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { PersonPicker } from "../../../ui/PersonPicker";
import { RadioRow } from "../../../ui/RadioRow";
import { ReasonSheet } from "../../../ui/ReasonSheet";
import { SectionTitle } from "../../../ui/SectionTitle";
import { TextButton } from "../../../ui/TextButton";
import { avatar, color, space, text } from "../../../ui/theme";
import { deadlineLocalTime, formatWorkDate } from "../../../workDates";
import { isOffline, PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { LinkOnceSheet } from "./LinkOnceSheet";
import { NoRight, RoomState } from "./RoomState";
import { failedMessage, isConflict, useSend } from "./sending";
import { isReady, useRoom, type ReadyRoom } from "./useRoom";

export type ChatAccessScreenProps = { id: string };

const page = { page: "/chat/access", title: "Who can join", offlineTitle: "This page needs internet" };

export function ChatAccessScreen({ id }: ChatAccessScreenProps) {
  const room = useRoom(id);
  if (!isReady(room))
    return (
      <PageFrame {...page}>
        <RoomState room={room} />
      </PageFrame>
    );
  return <AccessPage key={`${room.root}:${room.me}`} room={room} />;
}

type PartProps = { room: ReadyRoom };

function AccessPage({ room }: PartProps) {
  const { conversation, reader } = room;
  const actions = membershipActions(conversation.permissions, conversation);
  const history = showHistoryVisibilityControl(actions, historyVisibilityOf(conversation));
  const none = reader || !(actions.canInvite || actions.canBan || history);
  return (
    <PageFrame {...page} subtitle={conversation.title} testID="chat-access" onRefresh={() => void room.reload()}>
      {none ? (
        <NoRight detail="Only the owner and the moderators of this chat decide who can join." />
      ) : (
        <View style={styles.page}>
          {actions.canInvite ? <Invitations room={room} /> : null}
          {history ? <OldMessages room={room} /> : null}
          {actions.canBan ? <Bans room={room} /> : null}
        </View>
      )}
    </PageFrame>
  );
}

/** One list of the server. "failed" keeps nothing: the page says it and offers Try again. */
function useRows<T>(path: string, read: (raw: unknown) => T[]) {
  const [known, setKnown] = useState<{ path: string; rows: T[] | null } | null>(null);
  const load = useCallback(async () => {
    const rows = await client.request<unknown>(path).then(read, () => null);
    return { path, rows };
  }, [path, read]);
  useEffect(() => {
    let current = true;
    void load().then((next) => {
      if (current) setKnown(next);
    });
    return () => {
      current = false;
    };
  }, [load]);
  const now = known?.path === path ? known : null;
  return {
    loading: !now,
    failed: !!now && !now.rows,
    rows: now?.rows ?? [],
    reload: async () => setKnown(await load()),
  };
}

const readInvitations = (raw: unknown) =>
  pendingInvitations((raw as { invitations?: RoomInvitation[] } | null)?.invitations ?? []);
const readBans = (raw: unknown) => (raw as { bans?: RoomBan[] } | null)?.bans ?? [];

/** Says it when there is no internet: nothing is sent then. */
function useOnline() {
  const { strip } = useConnection();
  const say = useMessage();
  return (title: string) => {
    if (!isOffline(strip)) return true;
    say({ kind: "failed", title, detail: "You are offline. Try again when you have internet." });
    return false;
  };
}

const HOURS = [
  { value: "1", label: "1 hour" },
  { value: "24", label: "1 day" },
  { value: "168", label: "7 days" },
  { value: "720", label: "30 days" },
] as const;
type Hours = (typeof HOURS)[number]["value"];

function Invitations({ room }: PartProps) {
  const { conversation, root, people, members, me, names, timeZone } = room;
  const say = useMessage();
  const online = useOnline();
  const { busy, send } = useSend();
  const list = useRows(`${root}/invitations`, readInvitations);
  const [person, setPerson] = useState("");
  const [hours, setHours] = useState<Hours>("168");
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState(false);
  const [taking, setTaking] = useState<RoomInvitation | null>(null);
  const [link, setLink] = useState({ url: "", name: "" });

  const inside = new Set(members.map(({ userId }) => userId));
  const choices = people.filter(({ id, active }) => active && id !== me && !inside.has(id));
  const nameOf = (id: string) => people.find((one) => one.id === id)?.name ?? names[id] ?? "Somebody";
  const invitedName = (one: RoomInvitation) => one.inviteeName || nameOf(one.inviteeId);

  async function invite() {
    if (!online("Invitation not made")) return;
    const answer = await send("invite", () =>
      client.request<{ token: string }>(`${root}/invitations`, "POST", {
        userId: person,
        expiresInHours: Number(hours),
      }),
    );
    if (!answer) return;
    setAsking(false);
    if (!answer.ok) {
      say(failedMessage(answer.error, "Invitation not made"));
      return;
    }
    setLink({ url: roomInvitationLink(client.endpoint, room.company, answer.value.token), name: nameOf(person) });
    setPerson("");
    setTried(false);
    await list.reload();
  }
  async function takeBack() {
    if (!taking || !online("Invitation not taken back")) return;
    const answer = await send("take", () =>
      client.request(`${root}/invitations/${encodeURIComponent(taking.id)}`, "DELETE"),
    );
    if (!answer) return;
    setTaking(null);
    if (answer.ok) say({ kind: "done", title: "Invitation taken back" });
    else say(failedMessage(answer.error, "Invitation not taken back"));
    await list.reload();
  }

  return (
    <>
      <SectionTitle title="Invite a person" />
      <View style={styles.form}>
        <PersonPicker
          label="Person"
          required
          icon={icons.person}
          people={choices.map(({ id, name, title }) => ({ id, name, detail: title || undefined }))}
          value={person ? [person] : []}
          onChange={([id = ""]) => setPerson(id)}
          error={tried && !person ? "Choose a person." : undefined}
        />
        <FieldFrame label="The invitation ends after" loose>
          <ChoiceSwitch label="The invitation ends after" options={HOURS} value={hours} onChange={setHours} />
        </FieldFrame>
        <Button
          label="Make invitation"
          kind="primary"
          icon={icons.invite}
          testID="access-invite"
          style={styles.left}
          onPress={() => {
            setTried(true);
            if (person) setAsking(true);
            else say({ kind: "missing", title: "Person is missing", detail: "Choose who you want to invite." });
          }}
        />
      </View>
      <SectionTitle title="Open invitations" />
      <Rows
        list={list}
        empty="No open invitations."
        render={(one, index) => (
          <ListRow
            key={one.id}
            first={!index}
            title={invitedName(one)}
            second={`Ends ${formatWorkDate(one.expiresAt, timeZone)}, ${deadlineLocalTime(one.expiresAt, timeZone)}`}
            lead={<Avatar decorative person={{ id: one.inviteeId, name: invitedName(one) }} size={avatar.row} />}
            end={
              <TextButton
                label="Take back"
                spokenLabel={`Take back the invitation for ${invitedName(one)}`}
                onPress={() => setTaking(one)}
              />
            }
          />
        )}
      />
      <ConfirmSheet
        open={asking}
        title={`Invite ${nameOf(person)}?`}
        detail={`${nameOf(person)} will see all messages of ${conversation.title}, also the old ones. A person who was in it before sees only new ones.`}
        confirmLabel="Make invitation"
        confirmIcon={icons.invite}
        busy={busy === "invite"}
        busyLabel="Making…"
        onConfirm={() => void invite()}
        onClose={() => setAsking(false)}
      />
      <ConfirmSheet
        open={!!taking}
        title="Take this invitation back?"
        detail="The link stops at once. You can invite this person again."
        confirmLabel="Take back"
        danger
        busy={busy === "take"}
        busyLabel="Taking back…"
        onConfirm={() => void takeBack()}
        onClose={() => setTaking(null)}
      />
      <LinkOnceSheet url={link.url} name={link.name} onClose={() => setLink({ url: "", name: "" })} />
    </>
  );
}

const SEEN: readonly { value: HistoryVisibility; label: string; detail: string }[] = [
  { value: "full", label: "All messages", detail: "Also the messages from before they joined" },
  { value: "from_join", label: "Only from the day they join", detail: "Older messages stay hidden for them" },
];

function OldMessages({ room }: PartProps) {
  const { conversation } = room;
  const actions = membershipActions(conversation.permissions, conversation);
  const now = historyVisibilityOf(conversation);
  const say = useMessage();
  const online = useOnline();
  const { busy, send } = useSend();
  const [next, setNext] = useState<HistoryVisibility | null>(null);
  // Only the leaders of the company may show old messages again
  const forGood = next === "from_join" && !actions.canSetHistoryFull;

  async function change() {
    if (!next || !online("Not changed")) return;
    const answer = await send("history", () => room.patch({ historyVisibility: next }));
    if (!answer) return;
    setNext(null);
    if (answer.ok) say({ kind: "done", title: "Changed for new people" });
    else if (isConflict(answer.error))
      say({ kind: "failed", title: "Someone changed this chat", detail: "This is the new state. Choose again." });
    else say(failedMessage(answer.error, "Not changed"));
    await room.reload();
  }
  return (
    <>
      <SectionTitle title="New people see" />
      <View style={styles.form}>
        <Card flush>
          <View accessibilityRole="radiogroup" accessibilityLabel="New people see">
            {SEEN.map(({ value, label, detail }) => (
              <RadioRow
                key={value}
                label={label}
                detail={detail}
                selected={now === value}
                onPress={() => {
                  if (value !== now && canChooseHistoryVisibility(actions, value)) setNext(value);
                }}
              />
            ))}
          </View>
        </Card>
      </View>
      <ConfirmSheet
        open={!!next}
        title={next === "full" ? "Show all old messages?" : "Hide old messages from new people?"}
        detail={
          next === "full"
            ? "Everybody in this channel will see all messages, also people who joined later."
            : forGood
              ? "New people see only messages from the day they join. Only an admin of your company can change this back."
              : "New people see only messages from the day they join."
        }
        confirmLabel={next === "full" ? "Show all messages" : "Hide old messages"}
        busy={!!busy}
        busyLabel="Changing…"
        onConfirm={() => void change()}
        onClose={() => setNext(null)}
      />
    </>
  );
}

function Bans({ room }: PartProps) {
  const { root, people, names, me, timeZone } = room;
  const say = useMessage();
  const online = useOnline();
  const { busy, send } = useSend();
  const list = useRows(`${root}/bans`, readBans);
  const [person, setPerson] = useState("");
  const [lifting, setLifting] = useState<RoomBan | null>(null);
  const nameOf = (id: string) => people.find((one) => one.id === id)?.name ?? names[id] ?? "Somebody";
  const bannedName = (one: RoomBan) => one.displayName || nameOf(one.userId);
  const choices = people.filter(({ id }) => id !== me && !list.rows.some(({ userId }) => userId === id));

  async function ban(reason: string) {
    if (!online("Not banned")) return;
    const answer = await send("ban", () => client.request(`${root}/bans`, "POST", { userId: person, reason }));
    if (!answer) return;
    setPerson("");
    if (answer.ok) say({ kind: "done", title: `${nameOf(person)} is banned` });
    else say(failedMessage(answer.error, "Not banned"));
    await Promise.all([list.reload(), room.reload()]);
  }
  async function lift() {
    if (!lifting || !online("Ban not lifted")) return;
    const answer = await send("lift", () =>
      client.request(`${root}/bans/${encodeURIComponent(lifting.userId)}`, "DELETE"),
    );
    if (!answer) return;
    setLifting(null);
    if (answer.ok) say({ kind: "done", title: "Ban lifted", detail: `${bannedName(lifting)} can join again.` });
    else say(failedMessage(answer.error, "Ban not lifted"));
    await list.reload();
  }

  return (
    <>
      <SectionTitle title="Banned people" />
      <Rows
        list={list}
        empty="Nobody is banned."
        render={(one, index) => (
          <ListRow
            key={one.userId}
            first={!index}
            title={bannedName(one)}
            second={[one.reason || "No reason written", formatWorkDate(one.createdAt, timeZone)].join(" · ")}
            lead={<Avatar decorative person={{ id: one.userId, name: bannedName(one) }} size={avatar.row} />}
            end={
              <TextButton
                label="Lift the ban"
                spokenLabel={`Lift the ban for ${bannedName(one)}`}
                onPress={() => setLifting(one)}
              />
            }
          />
        )}
      />
      {list.loading || list.failed ? null : (
        <View style={styles.form}>
          <PersonPicker
            label="Ban a person"
            icon={icons.notAllowed}
            people={choices.map(({ id, name, title }) => ({ id, name, detail: title || undefined }))}
            value={person ? [person] : []}
            onChange={([id = ""]) => setPerson(id)}
          />
        </View>
      )}
      <ReasonSheet
        open={!!person}
        title={`Ban ${nameOf(person)}?`}
        label="Why?"
        detail="This person cannot open the channel, its messages and its calls, until you lift the ban."
        help="The owner and the moderators see the reason."
        minLength={1}
        maxLength={500}
        confirmLabel="Ban"
        danger
        busy={busy === "ban"}
        busyLabel="Banning…"
        onConfirm={(reason) => void ban(reason)}
        onClose={() => setPerson("")}
      />
      <ConfirmSheet
        open={!!lifting}
        title="Lift this ban?"
        detail={lifting ? `${bannedName(lifting)} can join the channel again and read its messages.` : undefined}
        confirmLabel="Lift the ban"
        busy={busy === "lift"}
        busyLabel="Lifting…"
        onConfirm={() => void lift()}
        onClose={() => setLifting(null)}
      />
    </>
  );
}

type RowsProps<T> = {
  list: { loading: boolean; failed: boolean; rows: T[]; reload: () => Promise<void> };
  empty: string;
  render: (one: T, index: number) => ReactNode;
};

function Rows<T>({ list, empty, render }: RowsProps<T>) {
  if (list.loading) return <Loading label="Loading the list" />;
  if (list.failed)
    return (
      <View style={styles.form}>
        <Notice
          kind="red"
          text="The list did not load. Check your internet."
          action={{ label: "Try again", onPress: () => void list.reload() }}
        />
      </View>
    );
  if (!list.rows.length) return <Text style={styles.empty}>{empty}</Text>;
  return <View>{list.rows.map(render)}</View>;
}

const styles = StyleSheet.create({
  page: { paddingBottom: space.xxl },
  form: { paddingVertical: space.sm, paddingHorizontal: space.lg, gap: space.fields },
  left: { alignSelf: "flex-start" },
  empty: { ...text.meta, color: color.sub, paddingVertical: space.sm, paddingHorizontal: space.lg },
});
