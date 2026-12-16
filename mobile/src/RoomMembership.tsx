// Connect 2.0 T020 on phones: join/leave with owner handover, history
// visibility, invitations to private rooms (shared through the system sheet),
// public channel bans, and the invitee's pending invitations. The server's
// room permissions decide what is offered; the server enforces them again.
import { useEffect, useState } from "react";
import { Share } from "react-native";
import { Box, Text, TextInput } from "./GluestackUI";
import { Action as Button, ui } from "./ConnectUI";
import { connectStyle } from "./ConnectPresentation";
import { confirmAction } from "./confirmAction";
import { client, NativeApiError } from "./client";
import type { Conversation } from "./Workspace";
import {
  canChooseHistoryVisibility,
  historyRuleText,
  historyVisibilityOf,
  membershipActions,
  membershipErrorText,
  ownerCandidates,
  parseRoomInvitation,
  pendingInvitations,
  planLeave,
  rememberRoomInvitations,
  rememberedRoomInvitations,
  roomInvitationLink,
  showHistoryVisibilityControl,
  visibilityChangeOpensHistory,
  type HistoryVisibility,
  type RoomBan,
  type RoomInvitation,
} from "../../shared/communication/membership";

type Request = <T>(path: string, method?: string, body?: unknown) => Promise<T>;
const defaultRequest: Request = (path, method, body) => client.request(path, method, body);

export function membershipError(e: unknown): string {
  const code = e instanceof NativeApiError ? e.code : undefined;
  return membershipErrorText(code) ?? (e as Error).message;
}

interface MemberRow {
  userId: string;
  role: string;
  active?: boolean;
  displayName?: string;
}

export function RoomMembership({
  company,
  conversation,
  members,
  me,
  people,
  onChanged,
  onError,
  request = defaultRequest,
  share = (message: string) => Share.share({ message }).then(() => undefined),
  origin = client.endpoint,
}: {
  company: string;
  conversation: Conversation;
  members: MemberRow[];
  me: string;
  people: { id: string; name: string; active: boolean }[];
  onChanged: () => Promise<void> | void;
  onError: (message: string) => void;
  request?: Request;
  share?: (message: string) => Promise<void>;
  origin?: string;
}) {
  const actions = membershipActions(conversation.permissions, conversation);
  const visibility = historyVisibilityOf(conversation);
  const mine = members.find((m) => m.userId === me);
  const [transferTo, setTransferTo] = useState("");
  const [invitations, setInvitations] = useState<RoomInvitation[]>([]);
  const [bans, setBans] = useState<RoomBan[]>([]);
  const root = `/companies/${company}/conversations/${conversation.id}`;
  const name = (id: string) => people.find((p) => p.id === id)?.name ?? "Company member";

  useEffect(() => {
    if (!actions.canInvite) return;
    void Promise.resolve()
      .then(() => request<{ invitations?: RoomInvitation[] }>(root + "/invitations"))
      .then((r) => setInvitations(r?.invitations ?? []))
      .catch(() => setInvitations([]));
  }, [root, actions.canInvite, conversation.version]);
  useEffect(() => {
    if (!actions.canBan) return;
    void Promise.resolve()
      .then(() => request<{ bans?: RoomBan[] }>(root + "/bans"))
      .then((r) => setBans(r?.bans ?? []))
      .catch(() => setBans([]));
  }, [root, actions.canBan, conversation.version]);

  async function run(fn: () => Promise<unknown>) {
    try {
      await fn();
      await onChanged();
    } catch (e) {
      onError(membershipError(e));
    }
  }

  async function leave() {
    const plan = planLeave(mine, members, transferTo);
    if (plan.blocked === "no_other_member") {
      onError("You are the only member. Archive the room instead, or add a member who can own it.");
      return;
    }
    if (plan.blocked) {
      onError("Choose a new owner before you leave.");
      return;
    }
    const ok = await confirmAction({
      title: conversation.public ? "Leave this channel?" : "Leave this room?",
      description: conversation.public
        ? "You stop getting its messages and notifications. You can still read it under its history setting and join again."
        : "You lose access to it. Rejoining needs a new invitation and starts with new messages only.",
      confirmLabel: "Leave",
    });
    if (ok) await run(() => request(root + "/leave", "POST", plan.body));
  }

  async function setVisibility(next: HistoryVisibility) {
    if (next === visibility) return;
    if (
      visibilityChangeOpensHistory(visibility, next) &&
      !(await confirmAction({
        title: "Show the full history to every member?",
        description: "Members who joined after this channel switched to “from join” will see earlier messages too.",
        confirmLabel: "Show full history",
      }))
    )
      return;
    await run(() =>
      request(root, "PATCH", { expectedVersion: conversation.version, historyVisibility: next }),
    );
  }

  async function invite(userId: string) {
    try {
      const r = await request<{ token: string }>(root + "/invitations", "POST", { userId });
      // Shared once through the system sheet; the server never returns it again.
      await share(roomInvitationLink(origin, company, r.token)).catch(() => {});
      await onChanged();
    } catch (e) {
      onError(membershipError(e));
    }
  }

  return (
    <Box style={connectStyle.sheetSection}>
      <Text accessibilityRole="header" style={ui.title}>Membership</Text>
      <Text style={ui.subtitle}>{historyRuleText(conversation)}</Text>
      {showHistoryVisibilityControl(actions, visibility) && (
        <Box style={ui.row}>
          {/* Only leadership may reopen full history (T002.01). */}
          <Button
            title="Full history"
            selected={visibility === "full"}
            disabled={visibility !== "full" && !canChooseHistoryVisibility(actions, "full")}
            onPress={() => void setVisibility("full")}
          />
          <Button
            title="From when they join"
            selected={visibility === "from_join"}
            disabled={visibility !== "from_join" && !canChooseHistoryVisibility(actions, "from_join")}
            onPress={() => void setVisibility("from_join")}
          />
        </Box>
      )}
      {actions.canJoin && <Button title="Join channel" onPress={() => void run(() => request(root + "/join", "POST", {}))} />}
      {actions.canLeave && (
        <>
          {mine?.role === "owner" && (
            <>
              <Text style={ui.subtitle}>New owner (required before you leave)</Text>
              <Box style={ui.row}>
                {ownerCandidates(me, members).map((m) => (
                  <Button
                    key={m.userId}
                    title={m.displayName ?? name(m.userId)}
                    selected={transferTo === m.userId}
                    accessibilityLabel={`Make ${m.displayName ?? name(m.userId)} the new owner`}
                    onPress={() => setTransferTo(m.userId)}
                  />
                ))}
              </Box>
            </>
          )}
          <Button title={conversation.public ? "Leave channel" : "Leave room"} onPress={() => void leave()} />
        </>
      )}
      {actions.canInvite && (
        <>
          <Text accessibilityRole="header" style={ui.title}>Invite</Text>
          {people
            .filter((p) => p.active && p.id !== me && !members.some((m) => m.userId === p.id))
            .map((p) => (
              <Button key={p.id} title={"Invite " + p.name} onPress={() => void invite(p.id)} />
            ))}
          {invitations
            .filter((i) => i.status === "pending")
            .map((i) => (
              <Button
                key={i.id}
                title={`Revoke invitation for ${i.inviteeName || name(i.inviteeId)}`}
                onPress={() => void run(() => request(`${root}/invitations/${i.id}`, "DELETE"))}
              />
            ))}
        </>
      )}
      {actions.canBan && (
        <>
          <Text accessibilityRole="header" style={ui.title}>Bans</Text>
          {bans.map((b) => (
            <Button
              key={b.userId}
              title={`Lift ban for ${b.displayName || name(b.userId)}`}
              onPress={() => void run(() => request(`${root}/bans/${b.userId}`, "DELETE"))}
            />
          ))}
          {people
            .filter((p) => p.id !== me && !bans.some((b) => b.userId === p.id))
            .map((p) => (
              <Button
                key={p.id}
                title={"Ban " + p.name}
                onPress={async () => {
                  if (
                    !(await confirmAction({
                      title: "Ban this person?",
                      description:
                        "They lose access to this channel, its messages, calls and notifications, and cannot rejoin until the ban is lifted.",
                      confirmLabel: "Ban",
                    }))
                  )
                    return;
                  await run(() => request(root + "/bans", "POST", { userId: p.id, reason: "" }));
                }}
              />
            ))}
        </>
      )}
    </Box>
  );
}

/** The invitee's pending invitations, and accepting a pasted invitation link. */
export function RoomInvitationsInbox({
  company,
  user,
  onJoined,
  onError,
  request = defaultRequest,
}: {
  company: string;
  user: string;
  onJoined: (conversationId: string) => void;
  onError: (message: string) => void;
  request?: Request;
}) {
  const [rows, setRows] = useState<RoomInvitation[]>(() => rememberedRoomInvitations(company, user));
  const [pasted, setPasted] = useState("");
  const [pasting, setPasting] = useState(false);
  const base = `/companies/${company}/connect/v2/room-invitations`;
  useEffect(() => {
    if (!company || !user) return;
    setRows(rememberedRoomInvitations(company, user));
    let live = true;
    void Promise.resolve()
      .then(() => request<{ invitations?: RoomInvitation[] }>(base))
      .then((r) => {
        if (!live) return;
        const pending = pendingInvitations(r?.invitations ?? []);
        rememberRoomInvitations(company, user, pending);
        setRows(pending);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [company, user]);

  async function respond(path: string, body: unknown, accept: boolean, id?: string) {
    try {
      const r = await request<{ conversationId?: string }>(path, "POST", body);
      const next = rows.filter((row) => row.id !== id);
      setRows(next);
      rememberRoomInvitations(company, user, next);
      if (accept && r?.conversationId) onJoined(r.conversationId);
      return true;
    } catch (e) {
      onError(membershipError(e));
      return false;
    }
  }

  const link = parseRoomInvitation(pasted);
  const usable = link && (!link.companyId || link.companyId === company);
  return (
    <Box style={connectStyle.sheetSection}>
      {rows.map((row) => (
        <Box key={row.id} style={ui.row}>
          <Text style={ui.name}>{row.roomTitle || "Private room"}</Text>
          <Button
            title="Accept"
            accessibilityLabel={`Accept invitation to ${row.roomTitle || "private room"}`}
            onPress={() => void respond(`${base}/${row.id}/accept`, {}, true, row.id)}
          />
          <Button
            title="Decline"
            accessibilityLabel={`Decline invitation to ${row.roomTitle || "private room"}`}
            onPress={() => void respond(`${base}/${row.id}/decline`, {}, false, row.id)}
          />
        </Box>
      ))}
      {pasting ? (
        <TextInput
          accessibilityLabel="Paste an invitation link"
          placeholder="Paste an invitation link"
          value={pasted}
          onChangeText={setPasted}
          autoCapitalize="none"
          autoCorrect={false}
        />
      ) : (
        <Button title="Use an invitation link" onPress={() => setPasting(true)} />
      )}
      {pasting && usable && (
        <Button
          title="Accept invitation"
          onPress={async () => {
            if (!(await respond(base + "/accept", { token: link.token }, true))) return;
            setPasted("");
            setPasting(false);
          }}
        />
      )}
    </Box>
  );
}
