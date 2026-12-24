// M7-T05: the dark bar at the bottom of a chat, a thread or the chat of a meeting. Give it to <Screen strip>:
// Screen keeps it above the keyboard, and it holds the space of the home bar itself.
// It keeps the draft, sends, and tells every failure with the message card, so the page does not tell it again.
import { useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { StyleSheet, Text, View, type ImageSourcePropType, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AttachmentTransfer } from "../../../../../shared/communication/media";
import {
  OFFLINE_MAX_QUEUED,
  OFFLINE_MAX_QUEUED_PER_ROOM,
  OfflineQueueFullError,
  offlineStore,
} from "../../../../../shared/communication/offline";
import { RICH_TEXT_LIMITS } from "../../../../../shared/communication/richText";
import { readDraft, writeDraft, type DraftScope } from "../../../conversationDrafts";
import { useKeyboardOpen } from "../../../ui/ActionStrip";
import { icons } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { color, size, space, text } from "../../../ui/theme";
import { splitSentence } from "../../shell/messages";
import { useComposer, type ComposerInput, type ComposerMember } from "../logic/useComposer";
import type { useMessageActions } from "../logic/useMessageActions";
import { BarButton } from "./BarButton";
import { FormatRow } from "./FormatRow";
import { MentionList } from "./MentionList";
import { MessageField } from "./MessageField";
import { MicrophoneOffSheet } from "./MicrophoneOffSheet";
import { ReadOnlyLine } from "./ReadOnlyLine";
import { ReplyLine } from "./ReplyLine";
import { useVoiceNote, type VoiceNote } from "./useVoiceNote";
import { VoiceRecorderBar } from "./VoiceRecorderBar";

/** What the page and its slots (emoji drawer, attach panel) can do with the box: <MessageBox ref={box}>. */
export type MessageBoxHandle = {
  focus: () => void; // opens the keyboard
  blur: () => void; // closes the keyboard
  insertEmoji: (emoji: string) => void; // at the caret
  eraseLetter: () => void; // delete key of the emoji drawer: one letter or one emoji before the caret
  startMention: () => void; // writes @, so that the list of people opens
  showFormats: () => void; // opens the row of formats, or closes it
  sendLater: () => void; // checks the text, then opens later.sheet
  startVoice: () => void; // records a voice note, or says why not
};

/** The text of a message that is changed: edit={{ ...useMessageActions(...), onCancel }} */
export type MessageBoxEdit = Pick<
  ReturnType<typeof useMessageActions>,
  "text" | "setText" | "selection" | "onSelectionChange" | "applyFormat" | "insertEmoji" | "saveEdit"
> & { onCancel: () => void };

export type MessageBoxProps<When = string> = {
  ref?: Ref<MessageBoxHandle>;
  scope: DraftScope; // the chat, or the thread with threadRootId. Another scope starts a new box
  to: string; // person, group or channel. Spoken: "Message Aditi Rao"
  readOnly?: string | null; // why nobody can write: readOnlyText[reason]. Then the sentence stands here instead
  members: readonly ComposerMember[];
  names: Record<string, string>; // name of each user ID
  photos?: Record<string, ImageSourcePropType | null | undefined>; // for the list after @
  canMentionAll: boolean; // conversationRights().canMentionAll
  format?: string; // the rich format of the server. Without it there are no formats
  durable?: boolean; // the draft stays on the phone and messages can wait for internet
  reply?: { id: string; name: string; words: string } | null; // the message that is answered, words in one line
  onClearReply?: () => void;
  onSend: (input: ComposerInput) => Promise<unknown>; // throws the error of the client when it did not work
  edit?: MessageBoxEdit | null; // set: the box holds the text of an old message, and its button saves it
  voice?: {
    onSent: () => Promise<void>; // the note is in the chat: read the messages again
    onTransfer?: (value: AttachmentTransfer | null) => void;
  }; // left out: no microphone (threads, chat of a meeting)
  open?: "emoji" | "attach" | null; // the panel that the page shows right under the box
  onEmoji?: () => void; // opens the drawer, or closes it when open is "emoji": then call focus() too
  onAttach?: () => void;
  onCamera?: () => void;
  onFocus?: () => void; // the keyboard comes: close the panel
  later?: {
    onSchedule: (input: ComposerInput, when: When) => Promise<void>; // throws when the server refuses
    sheet: (sheet: {
      input: ComposerInput;
      onSubmit: (when: When) => Promise<void>; // throws like onSchedule. The text stays in the box then
      onClose: () => void;
    }) => ReactNode;
  };
};

export function MessageBox<When = string>(props: MessageBoxProps<When>) {
  const { companyId, conversationId, threadRootId } = props.scope;
  const key = [companyId, conversationId, threadRootId].join(":");
  // Whoever may not write any more cannot record either: a note in progress ends
  return props.voice && !props.readOnly ? (
    <BoxWithVoice key={key} {...props} voice={props.voice} />
  ) : (
    <Box key={key} {...props} note={null} />
  );
}

function BoxWithVoice<When>(props: MessageBoxProps<When> & { voice: NonNullable<MessageBoxProps["voice"]> }) {
  const { scope, voice } = props;
  const note = useVoiceNote({ company: scope.companyId, conversation: scope.conversationId, ...voice });
  return (
    <>
      <Box {...props} note={note} />
      <MicrophoneOffSheet open={note.micOff} onClose={note.closeMicOff} />
    </>
  );
}

const LIMIT = RICH_TEXT_LIMITS.maxCharacters;
const COUNT_FROM = LIMIT - 500;
// The server counts signs, not the units of JavaScript: an emoji is one
const countSigns = (words: string) => (words.length < COUNT_FROM ? words.length : [...words].length);
const characters = (count: number) => `${count} character${count === 1 ? "" : "s"}`;
// The last letter, or the whole emoji: two letters of a flag, or a sign with its skin colour and what is joined
// to it. Written with ranges, because not every phone knows \p{Emoji_Modifier} (see parts/bigEmoji.ts)
const LAST_SIGN =
  /(?:[\u{1F1E6}-\u{1F1FF}]{2}|[^\u200D](?:[\uFE0F\u20E3]|[\u{1F3FB}-\u{1F3FF}])*(?:\u200D[^\u200D](?:[\uFE0F\u20E3]|[\u{1F3FB}-\u{1F3FF}])*)*|[\s\S])$/u;

type Range = { start: number; end: number };

function Box<When>({
  ref,
  scope,
  to,
  readOnly,
  members,
  names,
  photos,
  canMentionAll,
  format,
  durable = false,
  reply = null,
  onClearReply,
  onSend,
  edit = null,
  note,
  open = null,
  onEmoji,
  onAttach,
  onCamera,
  onFocus,
  later,
}: Omit<MessageBoxProps<When>, "voice"> & { note: VoiceNote | null }) {
  const say = useMessage();
  const { bottom } = useSafeAreaInsets();
  const keyboardOpen = useKeyboardOpen();
  const field = useRef<TextInputInstance>(null);
  const place = useRef<Range | null>(null); // the caret, as the phone told it last
  const trouble = useRef<{ code?: string; status?: number }>({}); // of the last failure
  const [formats, setFormats] = useState(false);
  const [saving, setSaving] = useState(false);

  const composer = useComposer<When>({
    scope,
    disabled: !!readOnly,
    reply,
    onClearReply,
    onSend: async (input) => {
      try {
        return await onSend(input);
      } catch (error) {
        trouble.current = error as { code?: string; status?: number };
        throw error;
      }
    },
    members,
    names,
    canMentionAll,
    format,
    durable,
    onSchedule: later?.onSchedule,
  });

  const words = edit ? edit.text : composer.body;
  const writer = edit ?? composer;
  const setWords = edit ? edit.setText : composer.setBody;
  const written = !!words.trim();
  // A message without an answer is sent again as it is, so its text cannot change now
  const locked = edit ? saving : composer.busy || composer.pending;
  const busy = edit ? saving : composer.busy;
  const signs = countSigns(words);

  function tell() {
    const { error, pendingPayload } = readDraft(composer.scope);
    if (!error) return;
    if (!pendingPayload) {
      if (error !== new OfflineQueueFullError().message) return say({ kind: "missing", ...splitSentence(error) });
      const here = offlineStore.items(scope.conversationId).length >= OFFLINE_MAX_QUEUED_PER_ROOM;
      return say({
        kind: "missing",
        title: here
          ? `${OFFLINE_MAX_QUEUED_PER_ROOM} messages are waiting here`
          : `${OFFLINE_MAX_QUEUED} messages are waiting for internet`,
        detail: "Your text stays in the box.",
      });
    }
    if (trouble.current.code === "mention_rate") {
      // Refused for sure: the text can be changed at once
      composer.returnToDraft();
      return say({
        kind: "refused",
        title: "Everyone can be called once in 5 minutes",
        detail: "Your text stays in the box.",
      });
    }
    const noAnswer = trouble.current.status === 0;
    say({
      kind: "failed",
      title: "Message not sent",
      detail: noAnswer ? "Check your connection." : error,
      action: {
        label: "Try again",
        onPress: () => {
          if (readDraft(composer.scope).pendingPayload) void again.current();
        },
      },
    });
  }
  async function send() {
    if (readDraft(composer.scope).busy) return;
    // An old reason must not be told again
    if (!composer.pending) writeDraft(composer.scope, { error: "" });
    trouble.current = {};
    await composer.send();
    tell();
  }
  // The card stays while the page changes. Its button must send the same message, not a new one
  const again = useRef(send);
  useLayoutEffect(() => {
    again.current = send;
  });

  /** False: the person was told what is wrong with the text. */
  function ready() {
    if (!written) {
      say({ kind: "missing", title: "Write a message first" });
      field.current?.focus();
      return false;
    }
    if (signs > LIMIT) {
      say({ kind: "missing", title: "This message is too long", detail: "Split it into two." });
      return false;
    }
    return true;
  }
  async function save() {
    if (!edit || !ready()) return;
    setSaving(true);
    try {
      await edit.saveEdit();
    } finally {
      setSaving(false);
    }
  }

  function insert(sign: string) {
    if (!locked) writer.insertEmoji(sign);
  }
  function caret(): Range {
    const { start, end } = writer.selection ?? place.current ?? { start: words.length, end: words.length };
    return { start: Math.min(start, words.length), end: Math.min(end, words.length) };
  }
  function moveTo(next: Range) {
    place.current = next;
    writer.onSelectionChange(next);
  }
  useImperativeHandle(ref, () => ({
    focus: () => field.current?.focus(),
    blur: () => field.current?.blur(),
    insertEmoji: insert,
    eraseLetter: () => {
      if (locked) return;
      const { start, end } = caret();
      const from = start < end ? start : start - (LAST_SIGN.exec(words.slice(0, start))?.[0].length ?? 0);
      if (from === end) return;
      setWords(words.slice(0, from) + words.slice(end));
      moveTo({ start: from, end: from });
    },
    startMention: () => {
      const { start } = caret();
      insert(start === 0 || /\s/u.test(words.charAt(start - 1)) ? "@" : " @");
      field.current?.focus();
    },
    showFormats: () => {
      if (format) setFormats((shown) => !shown);
      else say({ kind: "info", title: "Formats do not work on this server yet" });
    },
    sendLater: () => {
      if (composer.offline) return say({ kind: "missing", title: "You need internet to send a message later" });
      if (composer.busy || composer.pending)
        return say({ kind: "missing", title: "The last message is not sent yet", detail: "Send it again first." });
      if (!ready()) return;
      writeDraft(composer.scope, { error: "" });
      composer.prepareSchedule();
      tell();
    },
    startVoice: () => {
      if (!note || note.active) return;
      // The recorder stands in the place of the text
      if (edit || written || composer.pending || composer.busy)
        return say({ kind: "missing", title: "Send your text first", detail: "Then record the voice note." });
      note.start();
    },
  }));

  if (readOnly) return <ReadOnlyLine text={readOnly} />;

  const records = !!note && !edit && !written && !composer.pending && !composer.busy;
  const main = edit
    ? { icon: icons.check, label: "Save the change", busyLabel: "Saving", onPress: () => void save() }
    : records
      ? { icon: icons.micOn, label: "Record a voice note", onPress: note.start }
      : {
          icon: icons.send,
          label: composer.pending ? "Send the same message again" : "Send",
          busyLabel: "Sending",
          onPress: () => {
            if (composer.pending || ready()) void send();
          },
        };
  const recording = !edit && !!note?.active;

  return (
    <View testID="message-box">
      {edit || recording ? null : (
        <MentionList
          people={composer.suggestions}
          photos={photos}
          everyone={composer.suggestEveryone}
          onChoose={composer.chooseMention}
        />
      )}
      <View style={[styles.bar, { paddingBottom: keyboardOpen || open ? space.sm : Math.max(bottom, space.block) }]}>
        {recording ? (
          <VoiceRecorderBar voice={note} />
        ) : (
          <>
            {edit ? (
              <ReplyLine
                icon={icons.edit}
                title="Change your message"
                closeLabel="Stop changing the message"
                onClose={edit.onCancel}
              />
            ) : composer.pending && !composer.busy ? (
              <ReplyLine
                icon={icons.missing}
                title="Not sent"
                words="Send tries the same message again."
                action={{ label: "Change the text", onPress: composer.returnToDraft }}
              />
            ) : reply ? (
              <ReplyLine
                icon={icons.reply}
                title={`Answer to ${reply.name}`}
                words={reply.words}
                closeLabel="Do not answer this message"
                onClose={composer.busy ? undefined : onClearReply}
              />
            ) : null}
            {formats && format ? (
              <FormatRow
                onFormat={(kind) => {
                  if (!locked) writer.applyFormat(kind);
                }}
                onClose={() => setFormats(false)}
              />
            ) : null}
            {signs >= COUNT_FROM ? (
              <Text style={styles.count} testID="message-count">
                {signs > LIMIT ? `${characters(signs - LIMIT)} too many` : `${characters(LIMIT - signs)} left`}
              </Text>
            ) : null}
            <View style={styles.row}>
              <MessageField
                key={edit ? "edit" : "write"}
                ref={field}
                autoFocus={!!edit}
                spokenLabel={edit ? "Change your message" : `Message ${to}`}
                value={words}
                selection={writer.selection}
                editable={!locked}
                onChangeText={setWords}
                onSelectionChange={moveTo}
                onFocus={() => {
                  place.current = null;
                  if (!edit) composer.onFocus();
                  onFocus?.();
                }}
                onBlur={edit ? undefined : composer.onBlur}
                emojiOpen={open === "emoji"}
                onEmoji={onEmoji}
                onAttach={edit ? undefined : onAttach}
                onCamera={edit ? undefined : onCamera}
              />
              <BarButton place="main" {...main} busy={busy} testID="message-main" />
            </View>
          </>
        )}
      </View>
      {later && composer.scheduling
        ? later.sheet({
            input: composer.scheduling,
            onSubmit: composer.schedule,
            onClose: composer.cancelSchedule,
          })
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { gap: space.sm, paddingTop: space.sm, paddingHorizontal: space.sm, backgroundColor: color.bar },
  row: { flexDirection: "row", alignItems: "flex-end", gap: space.sm, minHeight: size.composer },
  count: { ...text.meta, color: color.onBar, paddingHorizontal: space.md },
});
