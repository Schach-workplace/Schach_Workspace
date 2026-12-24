import { useState } from "react";
import type { DraftScope } from "./conversationDrafts";
import { QueuedMessages } from "./QueuedMessages";
import { Keyboard, ScrollView } from "react-native";
import { Image, Pressable, Text, TextInput, Box } from "./GluestackUI";
import { Action, PersonAvatar, ui } from "./ConnectUI";
import type { Member } from "./ChatControls";
import type { Message } from "./Workspace";
import { colors } from "./mobileTheme";
import { connectStyle } from "./ConnectPresentation";
import { messagePreview } from "../../shared/communication/richText";
import { COMPOSER_MAX_LENGTH, useComposer, type ComposerInput } from "./features/chat/logic/useComposer";
import { EmojiSheet, FormatBar } from "./RichComposerTools";
import paperclip from "../assets/tabs/paperclip.png";
import { ScheduleSheet, type ScheduleValue } from "./ScheduleSheet";
// The logic is in features/chat/logic/useComposer.ts; this is only the old view.
export default function NativeComposer({
  disabled,
  reply,
  onClearReply,
  onMedia,
  format,
  durable = false,
  onSchedule,
  ...options
}: {
  /**
   * T027: schedule the draft instead of sending it now. Scheduling needs a
   * connection (it is never queued offline): the action is disabled offline.
   */
  onSchedule?: (input: ComposerInput, when: ScheduleValue) => Promise<void>;
  /**
   * T024: a chat composer whose draft may be kept on the device (where the
   * tenant policy allows) and whose sends can wait for a connection.
   */
  durable?: boolean;
  scope?: DraftScope;
  disabled: boolean;
  reply: Message | null;
  onClearReply?: () => void;
  onSend: (input: ComposerInput) => Promise<unknown>;
  members: Member[];
  names: Record<string, string>;
  canMentionAll: boolean;
  onMedia?: () => void;
  /** The negotiated rich format (T021); absent against an older server. */
  format?: string;
}) {
  const composer = useComposer<ScheduleValue>({
    ...options,
    disabled,
    reply,
    onClearReply,
    format,
    durable,
    onSchedule,
  });
  const { scope, body: draft, busy, pending, error, offline, focused, suggestions, suggestEveryone, scheduling } = composer;
  const [emojiOpen, setEmojiOpen] = useState(false);
  const mediaDisabled = disabled || busy || pending || (offline && durable);
  return (
    <Box style={[ui.composer, connectStyle.composerGroup]}>
      {reply && (
        <Box style={ui.quote}>
          <Text numberOfLines={2} style={ui.subtitle}>
            Reply to {messagePreview(reply.body, { format: reply.format })}
          </Text>
          {onClearReply && (
            <Action
              title="Cancel reply"
              disabled={pending || busy}
              onPress={onClearReply}
            />
          )}
        </Box>
      )}
      {(suggestions.length > 0 || suggestEveryone) && (
        <ScrollView
          accessibilityLabel="Mention suggestions"
          keyboardShouldPersistTaps="always"
          showsVerticalScrollIndicator={false}
          style={connectStyle.mentionSuggestions}
        >
          {suggestions.map(({ id, name }) => (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityLabel={"Mention " + name}
              style={({ pressed }) => [connectStyle.mentionOption, pressed && ui.pressed]}
              onPress={() => composer.chooseMention(name, id)}
            >
              <Box accessible={false} importantForAccessibility="no-hide-descendants">
                <PersonAvatar name={name} />
              </Box>
              <Text style={ui.name}>{name}</Text>
            </Pressable>
          ))}
          {suggestEveryone && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Mention everyone"
              accessibilityHint="Limited to once every five minutes"
              style={({ pressed }) => [connectStyle.mentionOption, pressed && ui.pressed]}
              onPress={() => composer.chooseMention("everyone")}
            >
              <Text style={ui.name}>Everyone</Text>
            </Pressable>
          )}
        </ScrollView>
      )}
      {durable && <QueuedMessages conversationId={scope.conversationId} threadRootId={scope.threadRootId ?? ""} />}
      {!!error && (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
          style={ui.error}
        >
          {error}
          {pending && " Your message is waiting for confirmation."}
        </Text>
      )}
      {!disabled && (
        <FormatBar
          formatting={!!format}
          disabled={busy || pending}
          emojiOpen={emojiOpen}
          onFormat={composer.applyFormat}
          onEmoji={() => setEmojiOpen((open) => !open)}
        />
      )}
      {emojiOpen && !disabled && (
        <EmojiSheet
          onPick={(emoji) => {
            composer.insertEmoji(emoji);
            setEmojiOpen(false);
          }}
          onClose={() => setEmojiOpen(false)}
        />
      )}
      <Box style={connectStyle.composerRow}>
        {onMedia && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={offline && durable ? "Attach media (needs a connection)" : "Attach media"}
            disabled={mediaDisabled}
            accessibilityState={{ disabled: mediaDisabled }}
            style={({ pressed }) => [ui.action, connectStyle.attachButton, pressed && ui.pressed]}
            onPress={() => {
              Keyboard.dismiss();
              onMedia();
            }}
          >
            <Image
              accessible={false}
              source={paperclip}
              style={[connectStyle.attachIcon, mediaDisabled && connectStyle.attachIconDisabled]}
            />
          </Pressable>
        )}
        <TextInput
          placeholderTextColor={colors.secondary}
          accessibilityLabel="Message"
          placeholder={disabled ? "Read-only conversation" : "Message…"}
          multiline
          maxLength={COMPOSER_MAX_LENGTH}
          style={[ui.input, connectStyle.composerInput, focused && { borderColor: colors.focus }]}
          editable={!disabled && !pending && !busy}
          selection={composer.selection}
          value={draft}
          onFocus={composer.onFocus}
          onBlur={composer.onBlur}
          onSelectionChange={({ nativeEvent }) => composer.onSelectionChange(nativeEvent.selection)}
          onChangeText={composer.setBody}
        />
        <Action
          primary
          busy={busy}
          title={pending && !busy ? "Retry same message" : "Send"}
          accessibilityLabel={busy ? "Sending…" : pending ? "Retry same message" : "Send"}
          disabled={disabled || busy || !draft.trim()}
          onPress={() => void composer.send()}
        />
      </Box>
      {onSchedule && !!draft.trim() && (
        <Action
          quiet
          title="Schedule"
          accessibilityLabel={offline ? "Schedule send (needs a connection)" : "Schedule send"}
          disabled={disabled || busy || pending || !draft.trim() || offline}
          onPress={composer.prepareSchedule}
        />
      )}
      {scheduling && onSchedule && (
        <ScheduleSheet
          preview={messagePreview(scheduling.body, { format: scheduling.format }, 200)}
          onClose={composer.cancelSchedule}
          onSubmit={composer.schedule}
        />
      )}
      {pending && !busy && <Action title="Return to draft" onPress={composer.returnToDraft} />}
    </Box>
  );
}
