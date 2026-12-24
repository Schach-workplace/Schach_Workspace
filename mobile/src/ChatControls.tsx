import { useState } from "react";
import { Text, TextInput, Box } from "./GluestackUI";
import { conversationParticipantNames } from "../../shared/communication/identity";
import { confirmAction } from "./confirmAction";
import { Action as Button, PersonAvatar, ui } from "./ConnectUI";
import {
  useWorkspace,
  type Message,
  type Conversation,
} from "./Workspace";
import { colors } from "./mobileTheme";
import { connectStyle } from "./ConnectPresentation";
import MessageInteractions from "./MessageInteractions";
import { EDIT_MAX_LENGTH, messageRights, useMessageActions } from "./features/chat/logic/useMessageActions";
import { EmojiSheet, FormatBar } from "./RichComposerTools";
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
  const [remind, setRemind] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const mine = members.find((m) => m.userId === w.session?.user.id);
  const { canManage: manage, canEdit, canRemove, canReact, canPin } = messageRights({
    conversation,
    message,
    members,
    me: w.session?.user.id,
    companyRole: w.work?.me.role,
  });
  const [role, setRole] = useState("member");
  const names = conversationParticipantNames(conversation, w.work?.people ?? []);
  const actions = useMessageActions({
    company: w.company,
    conversationId: conversation.id,
    message,
    format,
    names,
    onRefresh,
    onDone: onClose,
    onError: w.setError,
  });
  const { root, act } = actions;
  return (
    <Box style={connectStyle.sheetSection}>
      {message ? (
        <>
          <Text style={ui.subtitle}>
            Message revision {message.revision}
          </Text>
          {/* T050: a workflow's words cannot be rewritten, only removed. */}
          {canEdit && (
            <>
              <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Edit your message</Text>
              <FormatBar
                formatting={!!format}
                disabled={false}
                emojiOpen={emojiOpen}
                onFormat={actions.applyFormat}
                onEmoji={() => setEmojiOpen((open) => !open)}
              />
              {emojiOpen && (
                <EmojiSheet
                  onPick={(emoji) => {
                    actions.insertEmoji(emoji);
                    setEmojiOpen(false);
                  }}
                  onClose={() => setEmojiOpen(false)}
                />
              )}
              <TextInput
                placeholderTextColor={colors.secondary}
                accessibilityLabel="Edit selected message"
                multiline
                style={[ui.input, connectStyle.composerInput]}
                maxLength={EDIT_MAX_LENGTH}
                value={actions.text}
                selection={actions.selection}
                onSelectionChange={({ nativeEvent }) => actions.onSelectionChange(nativeEvent.selection)}
                onChangeText={actions.setText}
              />
              <Button title="Save edited revision" onPress={() => void actions.saveEdit()} />
            </>
          )}
          {canRemove && (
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
                  await actions.remove();
                }}
              />
            </>
          )}
          {!message.removed && (
            <Box style={connectStyle.field}>
              <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Share</Text>
              <Button title="Share message text" onPress={() => void actions.shareText()} />
              <Button title="Share message link" onPress={() => void actions.shareLink()} />
            </Box>
          )}
          <MessageInteractions
            root={root}
            message={message}
            canReact={canReact}
            canPin={canPin}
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
            onPress={() => void actions.saveWithReminder(remind)}
          />
          <Button title="Remove private save" onPress={() => void actions.unsave()} />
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
