import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { conversationParticipantNames } from "../../shared/communication/identity";
import { confirmAction } from "./confirmAction";
import { Action as Button, PersonAvatar, ui } from "./ConnectUI";
import { client } from "./client";
import {
  useWorkspace,
  type Message,
  type Conversation,
} from "./Workspace";
import { colors } from "./mobileTheme";
import { connectStyle } from "./ConnectPresentation";
export interface Member {
  displayName?: string;
  userId: string;
  role: string;
  epoch: number;
  active?: boolean;
  historyFromSequence?: number;
  readSequence?: number;
}
export default function ChatControls({
  conversation,
  members,
  message,
  onRefresh,
  onClose,
}: {
  conversation: Conversation;
  members: Member[];
  message: Message | null;
  onRefresh: () => Promise<void>;
  onClose: () => void;
}) {
  const w = useWorkspace();
  const [edit, setEdit] = useState(message?.body ?? "");
  const [remind, setRemind] = useState("");
  const mine = members.find((m) => m.userId === w.session?.user.id);
  const readOnly =
    w.work?.me.role === "viewer" ||
    mine?.role === "viewer" ||
    conversation.archived ||
    conversation.postingBlocked;
  const manage =
    w.work?.me.role !== "viewer" &&
    ["owner", "moderator"].includes(mine?.role ?? "");
  const [role, setRole] = useState("member");
  const names = conversationParticipantNames(conversation, w.work?.people ?? []);
  const root = `/companies/${w.company}/conversations/${conversation.id}`;
  async function act(path: string, body: unknown, method = "POST") {
    try {
      await client.request(path, method, body);
      await onRefresh();
      onClose();
    } catch (e) {
      w.setError((e as Error).message);
    }
  }
  return (
    <View style={connectStyle.sheetSection}>
      {message ? (
        <>
          <Text style={ui.subtitle}>
            Message revision {message.revision}
          </Text>
          {message.senderId === w.session?.user.id && !readOnly && (
            <>
              <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Edit your message</Text>
              <TextInput
                placeholderTextColor={colors.secondary}
                accessibilityLabel="Edit selected message"
                multiline
                style={[ui.input, connectStyle.composerInput]}
                value={edit}
                onChangeText={setEdit}
              />
              <Button
                title="Save edited revision"
                onPress={() =>
                  void act(
                    root + "/messages/" + message.id,
                    { expectedRevision: message.revision, body: edit },
                    "PATCH",
                  )
                }
              />
              <Button
                title="Remove selected message"
                onPress={async () => {
                  if (
                    !(await confirmAction({
                      title: "Remove message?",
                      description:
                        "This removes the message for conversation participants.",
                      confirmLabel: "Remove message",
                    }))
                  )
                    return;
                  await act(
                    root + "/messages/" + message.id,
                    {
                      expectedRevision: message.revision,
                      removed: true,
                    },
                    "PATCH",
                  );
                }}
              />
            </>
          )}
          <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Reactions and pins</Text>
          <Button
            disabled={readOnly}
            title="React 👍"
            onPress={() =>
              void act(root + "/messages/" + message.id + "/reactions", {
                emoji: "👍",
                active: true,
              })
            }
          />
          <Button
            disabled={readOnly}
            title="Remove my 👍 reaction"
            onPress={() =>
              void act(root + "/messages/" + message.id + "/reactions", {
                emoji: "👍",
                active: false,
              })
            }
          />
          {manage && (
            <Button
              disabled={readOnly}
              title="Pin selected message"
              onPress={() =>
                void act(root + "/messages/" + message.id + "/pin", {
                  expectedRevision: message.revision,
                  pinned: true,
                })
              }
            />
          )}
          <View style={connectStyle.field}>
            <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Private reminder</Text>
            <Text style={ui.subtitle}>Enter a future date, time and timezone offset.</Text>
            <TextInput
              placeholderTextColor={colors.secondary}
              accessibilityLabel="Private reminder with offset"
              style={[ui.input, connectStyle.search]}
              placeholder="2026-12-18T16:00:00+05:30"
              value={remind}
              onChangeText={setRemind}
            />
          </View>
          <Button
            title="Save with private reminder"
            disabled={!remind}
            onPress={() =>
              void act(root + "/messages/" + message.id + "/save", {
                saved: true,
                remindAt: remind,
              })
            }
          />
          <Button
            title="Remove private save"
            onPress={() =>
              void act(root + "/messages/" + message.id + "/save", {
                saved: false,
              })
            }
          />
        </>
      ) : (
        <>
          <Text accessibilityRole="header" style={ui.title}>Participants</Text>
          <Text style={ui.subtitle}>
            {conversation.kind === "dm"
              ? "A private chat between two people."
              : conversation.public
                ? "Available to active company members."
                : "New and returning participants can see messages sent after they join."}
          </Text>
          {members.map((m) => (
            <View key={m.userId} style={[connectStyle.conversation, connectStyle.sheetSection]}>
              <View style={ui.conversation}>
                <PersonAvatar name={names[m.userId] ?? "Company member"} />
                <View style={connectStyle.conversationText}>
                  <Text style={ui.name}>{names[m.userId] ?? "Company member"}</Text>
                  <Text style={ui.subtitle}>{m.role.charAt(0).toUpperCase() + m.role.slice(1)}</Text>
                </View>
              </View>
              {manage && conversation.kind !== "dm" && m.role !== "owner" && (
                <>
                  <Button
                    title="Remove participant"
                    onPress={async () => {
                      const name = names[m.userId] ?? "This person";
                      if (
                        !(await confirmAction({
                          title: "Remove this participant?",
                          description: `${name} will lose their membership in this conversation.`,
                          confirmLabel: "Remove participant",
                        }))
                      )
                        return;
                      await act(root + "/members", {
                        expectedVersion: conversation.version,
                        userId: m.userId,
                        active: false,
                        role: m.role,
                      });
                    }}
                  />
                  {mine?.role === "owner" && (
                    <Button
                      title="Transfer ownership to this participant"
                      onPress={() =>
                        void act(root + "/members", {
                          expectedVersion: conversation.version,
                          userId: m.userId,
                          active: true,
                          role: "owner",
                        })
                      }
                    />
                  )}
                </>
              )}
            </View>
          ))}
          {manage && conversation.kind !== "dm" && (
            <>
              <Text accessibilityRole="header" style={ui.title}>Add participants</Text>
              <View style={ui.row}>
                {["member", "viewer", "moderator"].map((r) => (
                  <Button
                    key={r}
                    title={r.charAt(0).toUpperCase() + r.slice(1)}
                    selected={role === r}
                    onPress={() => setRole(r)}
                  />
                ))}
              </View>
              {w.work?.people
                .filter(
                  (p) => p.active && !members.some((m) => m.userId === p.id),
                )
                .map((p) => (
                  <Button
                    key={p.id}
                    title={"Add " + p.name}
                    onPress={() =>
                      void act(root + "/members", {
                        expectedVersion: conversation.version,
                        userId: p.id,
                        active: true,
                        role,
                      })
                    }
                  />
                ))}
            </>
          )}
          {manage && <Text accessibilityRole="header" style={ui.title}>Conversation settings</Text>}
          {manage && (
            <Button
              title={
                conversation.archived
                  ? "Reopen conversation"
                  : "Archive conversation"
              }
              onPress={() =>
                void act(
                  root,
                  {
                    expectedVersion: conversation.version,
                    archived: !conversation.archived,
                  },
                  "PATCH",
                )
              }
            />
          )}
          {mine?.role === "owner" && w.work?.me.role !== "viewer" && (
            <Button
              title={
                conversation.forwarding === "deny"
                  ? "Allow explicit selected publication"
                  : "Deny work publication"
              }
              onPress={() =>
                void act(
                  root,
                  {
                    expectedVersion: conversation.version,
                    forwarding:
                      conversation.forwarding === "deny" ? "selected" : "deny",
                  },
                  "PATCH",
                )
              }
            />
          )}
          {conversation.kind === "dm" && conversation.peerId && (
            <>
              <Text accessibilityRole="header" style={ui.title}>Privacy</Text>
              <Button
                title={conversation.blockedByYou ? "Unblock direct messages and calls" : "Block direct messages and calls"}
                onPress={async () => {
                  const blocked = !conversation.blockedByYou;
                  if (blocked && !(await confirmAction({
                    title: "Block direct messages and calls?",
                    description: "Neither of you can send new private messages or start private calls until the block is removed.",
                    confirmLabel: "Block",
                  }))) return;
                  void act(`/companies/${w.company}/communication/blocks`, {
                    userId: conversation.peerId,
                    blocked,
                  });
                }}
              />
            </>
          )}
        </>
      )}
    </View>
  );
}
