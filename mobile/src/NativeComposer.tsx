import {
  useState,
  useId,
  useSyncExternalStore,
  useRef,
  useEffect,
} from "react";
import {
  markDraftDurable,
  readDraft,
  writeDraft,
  subscribeDraft,
  type DraftScope,
} from "./conversationDrafts";
import { classifySendError, offlineStore } from "../../shared/communication/offline";
import { QueuedMessages, useOfflineStatus } from "./QueuedMessages";
import { Keyboard, ScrollView } from "react-native";
import { Image, Pressable, Text, TextInput, Box } from "./GluestackUI";
import * as Crypto from "expo-crypto";
import { Action, PersonAvatar, ui } from "./ConnectUI";
import type { Member } from "./ChatControls";
import type { Message } from "./Workspace";
import { colors } from "./mobileTheme";
import { connectStyle } from "./ConnectPresentation";
import {
  editedMentions,
  editedMentionAll,
  insertMention,
  readMentionQuery,
  suggestedMentions,
} from "../../shared/communication/mentions";
import {
  applyRichFormat,
  insertAtSelection,
  messageBodyProblem,
  messagePreview,
  sanitizeRichInput,
  type RichFormat,
} from "../../shared/communication/richText";
import { EmojiSheet, FormatBar } from "./RichComposerTools";
import paperclip from "../assets/tabs/paperclip.png";
import { ScheduleSheet, type ScheduleValue } from "./ScheduleSheet";
interface Input {
  body: string;
  clientMessageId: string;
  replyToId: string;
  mentionIds: string[];
  mentionAll: boolean;
  format?: string;
}
export default function NativeComposer({
  scope: providedScope,
  disabled,
  reply,
  onClearReply,
  onSend,
  members,
  names,
  canMentionAll,
  onMedia,
  format,
  durable = false,
  onSchedule,
}: {
  /**
   * T027: schedule the draft instead of sending it now. Scheduling needs a
   * connection (it is never queued offline): the action is disabled offline.
   */
  onSchedule?: (input: Input, when: ScheduleValue) => Promise<void>;
  /**
   * T024: a chat composer whose draft may be kept on the device (where the
   * tenant policy allows) and whose sends can wait for a connection.
   */
  durable?: boolean;
  scope?: DraftScope;
  disabled: boolean;
  reply: Message | null;
  onClearReply?: () => void;
  onSend: (input: Input) => Promise<unknown>;
  members: Member[];
  names: Record<string, string>;
  canMentionAll: boolean;
  onMedia?: () => void;
  /** The negotiated rich format (T021); absent against an older server. */
  format?: string;
}) {
  const id = useId();
  const scope = providedScope ?? {
    serverOrigin: "local",
    companyId: "",
    userId: "",
    conversationId: id,
  };
  const state = useSyncExternalStore(subscribeDraft, () => readDraft(scope));
  const {
    body: draft,
    mentionIds: mentions,
    mentionAll: all,
    pendingPayload: pending,
    busy,
    error,
  } = state;
  const [caret, setCaret] = useState(draft.length);
  const [focused, setFocused] = useState(false);
  const [insertion, setInsertion] = useState<number>();
  const selection = useRef({ start: draft.length, end: draft.length });
  const mention = focused && !disabled && !busy && !pending ? readMentionQuery(draft, caret) : null;
  const suggestions = suggestedMentions(mention, members, names, scope.userId, mentions);
  const suggestEveryone =
    canMentionAll && !!mention && !all && "everyone".startsWith(mention.query.toLowerCase());
  const setDraft = (body: string) => {
    const { start, end } = selection.current;
    const next = body.length - (draft.length - end);
    const caretAt =
      next >= start && body.startsWith(draft.slice(0, start)) && body.slice(next) === draft.slice(end)
        ? next
        : body.length;
    setInsertion(undefined);
    setCaret(caretAt);
    // Until the platform reports the new selection, toolbar edits use the caret.
    selection.current = { start: caretAt, end: caretAt };
    writeDraft(scope, {
      body,
      mentionIds: editedMentions(draft, body, mentions, names),
      mentionAll: editedMentionAll(draft, body, all),
    });
  };
  const [emojiOpen, setEmojiOpen] = useState(false);
  /** Replaces the draft after a toolbar edit and places the caret. */
  function replaceDraft(body: string, caretAt: number) {
    if (body.length > 20000) return;
    writeDraft(scope, {
      body,
      mentionIds: editedMentions(draft, body, mentions, names),
      mentionAll: editedMentionAll(draft, body, all),
    });
    selection.current = { start: caretAt, end: caretAt };
    setCaret(caretAt);
    setInsertion(caretAt);
  }
  function applyFormat(kind: RichFormat) {
    const { start, end } = selection.current;
    const result = applyRichFormat(draft, start, end, kind);
    replaceDraft(result.body, result.end);
  }
  function insertEmoji(emoji: string) {
    const { start, end } = selection.current;
    const result = insertAtSelection(draft, start, end, emoji);
    replaceDraft(result.body, result.end);
    setEmojiOpen(false);
  }
  function chooseMention(name: string, userId?: string) {
    if (!mention) return;
    const added = insertMention(draft, mention, name);
    if (added.body.length > 20000) return;
    writeDraft(scope, {
      body: added.body,
      mentionIds: userId ? [...new Set([...mentions, userId])] : mentions,
      mentionAll: all || !userId,
    });
    selection.current = { start: added.caret, end: added.caret };
    setCaret(added.caret);
    setInsertion(added.caret);
  }
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const offline = useOfflineStatus();
  const { serverOrigin, companyId, userId, conversationId, threadRootId } = scope;
  useEffect(() => {
    if (durable)
      markDraftDurable({ serverOrigin, companyId, userId, conversationId, ...(threadRootId ? { threadRootId } : {}) });
  }, [durable, serverOrigin, companyId, userId, conversationId, threadRootId]);
  const memberEpoch = members.find((m) => m.userId === scope.userId)?.epoch;
  /** T024: this composer's sends can wait for a connection right now. */
  const queueable = () => durable && offlineStore.serves(scope);
  async function enqueue(frozen: Input, attempts = 0) {
    try {
      await offlineStore.enqueue(scope, frozen, { attempts, ...(memberEpoch ? { memberEpoch } : {}) });
      if (alive.current) onClearReply?.();
      return true;
    } catch (e) {
      writeDraft(scope, { error: (e as Error).message, busy: false });
      return false;
    }
  }
  const [scheduling, setScheduling] = useState<Input | null>(null);
  /** The draft as a schedule payload, or null with the problem shown. */
  function prepareSchedule() {
    const body = format ? sanitizeRichInput(draft) : draft;
    const problem = messageBodyProblem(body, format ?? "");
    if (problem) {
      writeDraft(scope, { error: problem });
      return;
    }
    setScheduling({
      body,
      clientMessageId: Crypto.randomUUID(),
      replyToId: reply?.id ?? scope.threadRootId ?? "",
      mentionIds: [...mentions],
      mentionAll: all,
      ...(format ? { format } : {}),
    });
  }
  async function send() {
    if (disabled || readDraft(scope).busy || !draft.trim()) return;
    // T021: a rich message drops hidden controls and is checked like the server.
    const body = format ? sanitizeRichInput(draft) : draft;
    const problem = pending ? "" : messageBodyProblem(body, format ?? "");
    if (problem) {
      writeDraft(scope, { error: problem });
      return;
    }
    const input = Object.freeze({
      ...(pending ?? {
        body,
        clientMessageId: Crypto.randomUUID(),
        replyToId: reply?.id ?? scope.threadRootId ?? "",
        mentionIds: mentions,
        mentionAll: all,
        ...(format ? { format } : {}),
      }),
      mentionIds: [...mentions],
    });
    // A retry uses its original selection even if directory input changed.
    const frozen = pending ?? input;
    // Offline, or behind earlier queued messages of this room: wait in line.
    if (!pending && queueable() && (offlineStore.offline || offlineStore.has(scope.conversationId))) {
      await enqueue(frozen as Input);
      return;
    }
    writeDraft(scope, {
      pendingPayload: frozen,
      replyToId: frozen.replyToId,
      busy: true,
      error: "",
    });
    // The frozen payload is on the device before the request leaves it, so a
    // crash can only resend the same client ID.
    if (queueable()) await offlineStore.persistNow();
    try {
      await onSend(frozen as Input);
      if (readDraft(scope).pendingPayload !== frozen) return;
      writeDraft(scope, {
        body: "",
        pendingPayload: null,
        mentionIds: [],
        mentionAll: false,
        replyToId: "",
        error: "",
        busy: false,
      });
      if (alive.current) onClearReply?.();
    } catch (e) {
      if (readDraft(scope).pendingPayload !== frozen) return;
      // No answer (connection lost): the same payload waits in the queue and
      // is sent under its client ID when the connection returns.
      if (queueable() && classifySendError(e) === "transient" && (await enqueue(frozen as Input, 1))) return;
      if (readDraft(scope).pendingPayload === frozen)
        writeDraft(scope, { error: (e as Error).message, busy: false });
    }
  }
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
              disabled={!!pending || busy}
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
              onPress={() => chooseMention(name, id)}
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
              onPress={() => chooseMention("everyone")}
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
          disabled={busy || !!pending}
          emojiOpen={emojiOpen}
          onFormat={applyFormat}
          onEmoji={() => setEmojiOpen((open) => !open)}
        />
      )}
      {emojiOpen && !disabled && <EmojiSheet onPick={insertEmoji} onClose={() => setEmojiOpen(false)} />}
      <Box style={connectStyle.composerRow}>
        {onMedia && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={offline && durable ? "Attach media (needs a connection)" : "Attach media"}
            disabled={disabled || busy || !!pending || (offline && durable)}
            accessibilityState={{ disabled: disabled || busy || !!pending || (offline && durable) }}
            style={({ pressed }) => [ui.action, connectStyle.attachButton, pressed && ui.pressed]}
            onPress={() => {
              Keyboard.dismiss();
              onMedia();
            }}
          >
            <Image
              accessible={false}
              source={paperclip}
              style={[
                connectStyle.attachIcon,
                (disabled || busy || pending || (offline && durable)) && connectStyle.attachIconDisabled,
              ]}
            />
          </Pressable>
        )}
        <TextInput
          placeholderTextColor={colors.secondary}
          accessibilityLabel="Message"
          placeholder={disabled ? "Read-only conversation" : "Message…"}
          multiline
          maxLength={20000}
          style={[ui.input, connectStyle.composerInput, focused && { borderColor: colors.focus }]}
          editable={!disabled && !pending && !busy}
          selection={insertion === undefined ? undefined : { start: insertion, end: insertion }}
          value={draft}
          onFocus={() => {
            setCaret(draft.length);
            setFocused(true);
          }}
          onBlur={() => setFocused(false)}
          onSelectionChange={({ nativeEvent }) => {
            const next = nativeEvent.selection;
            selection.current = next;
            setInsertion(undefined);
            setCaret(next.start === next.end ? next.start : -1);
          }}
          onChangeText={setDraft}
        />
        <Action
          primary
          busy={busy}
          title={pending && !busy ? "Retry same message" : "Send"}
          accessibilityLabel={busy ? "Sending…" : pending ? "Retry same message" : "Send"}
          disabled={disabled || busy || !draft.trim()}
          onPress={() => void send()}
        />
      </Box>
      {onSchedule && !!draft.trim() && (
        <Action
          quiet
          title="Schedule"
          accessibilityLabel={offline ? "Schedule send (needs a connection)" : "Schedule send"}
          disabled={disabled || busy || !!pending || !draft.trim() || offline}
          onPress={prepareSchedule}
        />
      )}
      {scheduling && onSchedule && (
        <ScheduleSheet
          preview={messagePreview(scheduling.body, { format: scheduling.format }, 200)}
          onClose={() => setScheduling(null)}
          onSubmit={async (when) => {
            await onSchedule(scheduling, when);
            setScheduling(null);
            writeDraft(scope, { body: "", mentionIds: [], mentionAll: false, replyToId: "", error: "" });
            if (alive.current) onClearReply?.();
          }}
        />
      )}
      {pending && !busy && (
        <Action
          title="Return to draft"
          onPress={() => {
            writeDraft(scope, { pendingPayload: null, error: "" });
          }}
        />
      )}
    </Box>
  );
}
