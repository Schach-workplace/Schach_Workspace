import { useRef, useState } from "react";
import { Share } from "react-native";
import { Text, TextInput, Box } from "./GluestackUI";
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
import MessageInteractions from "./MessageInteractions";
import { messageEdit } from "../../shared/communication/messageEdit";
import { messageLink } from "../../shared/communication/messageLink";
import {
  applyRichFormat,
  insertAtSelection,
  messageBodyProblem,
  messageMentionTargets,
  messagePlainText,
  type RichFormat,
} from "../../shared/communication/richText";
import { EmojiSheet, FormatBar } from "./RichComposerTools";
import { roomAllows } from "../../shared/communication/spaces";
import { historyRuleText } from "../../shared/communication/membership";
import { RoomMembership } from "./RoomMembership";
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
  format,
}: {
  /** The negotiated rich format (T021); absent against an older server. */
  format?: string;
  conversation: Conversation;
  members: Member[];
  message: Message | null;
  onRefresh: () => Promise<void>;
  onClose: () => void;
}) {
  const w = useWorkspace();
  const [edit, setEdit] = useState(message?.body ?? "");
  const [remind, setRemind] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [editSelection, setEditSelection] = useState<{ start: number; end: number }>();
  const selection = useRef({ start: edit.length, end: edit.length });
  function changeEdit(result: { body: string; end: number }) {
    if (result.body.length > 20000) return;
    setEdit(result.body);
    selection.current = { start: result.end, end: result.end };
    setEditSelection({ start: result.end, end: result.end });
  }
  const formatEdit = (kind: RichFormat) =>
    changeEdit(applyRichFormat(edit, selection.current.start, selection.current.end, kind));
  const insertEmoji = (emoji: string) => {
    changeEdit(insertAtSelection(edit, selection.current.start, selection.current.end, emoji));
    setEmojiOpen(false);
  };
  /** T021.03: share through the system sheet (copy is one of its targets). */
  async function share(text: string) {
    if (!text) return;
    try {
      await Share.share({ message: text });
    } catch (e) {
      w.setError((e as Error).message);
    }
  }
  const mine = members.find((m) => m.userId === w.session?.user.id);
  const readOnly =
    w.work?.me.role === "viewer" ||
    mine?.role === "viewer" ||
    conversation.archived ||
    conversation.postingBlocked;
  // T019 (review item 6): in an announcement channel readers may not send
  // (or edit), but may react and remove their own earlier messages. The
  // server's room permissions decide; older servers omit react/removeOwn.
  const permissions = conversation.permissions;
  const canSend = !readOnly && roomAllows(permissions, "post");
  const canReact = !readOnly && roomAllows(permissions, "react");
  const canRemoveOwn = !readOnly && roomAllows(permissions, "removeOwn");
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
    <Box style={connectStyle.sheetSection}>
      {message ? (
        <>
          <Text style={ui.subtitle}>
            Message revision {message.revision}
          </Text>
          {/* T050: a workflow's words cannot be rewritten, only removed. */}
          {message.senderId === w.session?.user.id && canSend && !message.automation && (
            <>
              <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Edit your message</Text>
              <FormatBar
                formatting={!!format}
                disabled={false}
                emojiOpen={emojiOpen}
                onFormat={formatEdit}
                onEmoji={() => setEmojiOpen((open) => !open)}
              />
              {emojiOpen && <EmojiSheet onPick={insertEmoji} onClose={() => setEmojiOpen(false)} />}
              <TextInput
                placeholderTextColor={colors.secondary}
                accessibilityLabel="Edit selected message"
                multiline
                style={[ui.input, connectStyle.composerInput]}
                maxLength={20000}
                value={edit}
                selection={editSelection}
                onSelectionChange={({ nativeEvent }) => {
                  selection.current = nativeEvent.selection;
                  setEditSelection(undefined);
                }}
                onChangeText={setEdit}
              />
              <Button
                title="Save edited revision"
                onPress={() => {
                  const payload = messageEdit(message, edit, format, names);
                  const problem = messageBodyProblem(payload.body, format ?? message.format ?? "");
                  if (problem) {
                    w.setError(problem);
                    return;
                  }
                  void act(root + "/messages/" + message.id, payload, "PATCH");
                }}
              />
            </>
          )}
          {message.senderId === w.session?.user.id && canRemoveOwn && (
            <>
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
          {!message.removed && (
            <Box style={connectStyle.field}>
              <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Share</Text>
              <Button title="Share message text" onPress={() =>
                  void share(
                    messagePlainText(message.body, {
                      format: message.format,
                      mentions: messageMentionTargets(message, names),
                    }),
                  )
                } />
              <Button
                title="Share message link"
                onPress={() =>
                  void share(
                    messageLink(client.endpoint, {
                      companyId: w.company,
                      conversationId: conversation.id,
                      messageId: message.id,
                    }),
                  )
                }
              />
            </Box>
          )}
          <MessageInteractions
            root={root}
            message={message}
            canReact={canReact}
            canPin={manage && canSend}
          />
          <Box style={connectStyle.field}>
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
          </Box>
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
            {conversation.kind === "dm" ? "A private chat between two people." : historyRuleText(conversation)}
          </Text>
          {conversation.kind !== "dm" && w.company && (
            <RoomMembership
              company={w.company}
              conversation={conversation}
              members={members}
              me={w.session?.user.id ?? ""}
              people={w.work?.people ?? []}
              onChanged={onRefresh}
              onError={w.setError}
            />
          )}
          {members.map((m) => (
            <Box key={m.userId} style={[connectStyle.conversation, connectStyle.sheetSection]}>
              <Box style={ui.conversation}>
                <PersonAvatar name={names[m.userId] ?? "Company member"} />
                <Box style={connectStyle.conversationText}>
                  <Text style={ui.name}>{names[m.userId] ?? "Company member"}</Text>
                  <Text style={ui.subtitle}>{m.role.charAt(0).toUpperCase() + m.role.slice(1)}</Text>
                </Box>
              </Box>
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
            </Box>
          ))}
          {manage && conversation.kind !== "dm" && (
            <>
              <Text accessibilityRole="header" style={ui.title}>Add participants</Text>
              <Box style={ui.row}>
                {["member", "viewer", "moderator"].map((r) => (
                  <Button
                    key={r}
                    title={r.charAt(0).toUpperCase() + r.slice(1)}
                    selected={role === r}
                    onPress={() => setRole(r)}
                  />
                ))}
              </Box>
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
          <Text accessibilityRole="header" style={ui.title}>Work publication</Text>
          <Text style={ui.subtitle}>Always enabled for participants who can post.</Text>
          {mine?.role === "owner" && w.work?.me.role !== "viewer" && (
            <Button
              title={
                conversation.forwarding === "deny"
                  ? "Allow selected forwarding and export"
                  : "Restrict message forwarding and export"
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
    </Box>
  );
}
