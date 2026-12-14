import {
  useState,
  useId,
  useSyncExternalStore,
  useRef,
  useEffect,
} from "react";
import {
  readDraft,
  writeDraft,
  subscribeDraft,
  type DraftScope,
} from "./conversationDrafts";
import { FlatList, Text, TextInput, View } from "react-native";
import * as Crypto from "expo-crypto";
import { Action, Sheet, ui } from "./ConnectUI";
import type { Member } from "./ChatControls";
import type { Message } from "./Workspace";
import { copy as copyStyle } from "./copy";
import { colors, space } from "./mobileTheme";
import { connectStyle } from "./ConnectPresentation";
interface Input {
  body: string;
  clientMessageId: string;
  replyToId: string;
  mentionIds: string[];
  mentionAll: boolean;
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
}: {
  scope?: DraftScope;
  disabled: boolean;
  reply: Message | null;
  onClearReply?: () => void;
  onSend: (input: Input) => Promise<unknown>;
  members: Member[];
  names: Record<string, string>;
  canMentionAll: boolean;
  onMedia?: () => void;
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
  const setDraft = (body: string) => writeDraft(scope, { body });
  const setMentions = (fn: (ids: string[]) => string[]) =>
    writeDraft(scope, { mentionIds: fn(readDraft(scope).mentionIds) });
  const setAll = (fn: (v: boolean) => boolean) =>
    writeDraft(scope, { mentionAll: fn(readDraft(scope).mentionAll) });
  const [showMentions, setShowMentions] = useState(false);
  const [query, setQuery] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function send() {
    if (disabled || readDraft(scope).busy || !draft.trim()) return;
    const input = Object.freeze({
      ...(pending ?? {
        body: draft,
        clientMessageId: Crypto.randomUUID(),
        replyToId: reply?.id ?? scope.threadRootId ?? "",
        mentionIds: mentions,
        mentionAll: all,
      }),
      mentionIds: [...mentions],
    });
    // A retry uses its original selection even if directory input changed.
    const frozen = pending ?? input;
    writeDraft(scope, {
      pendingPayload: frozen,
      replyToId: frozen.replyToId,
      busy: true,
      error: "",
    });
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
      if (readDraft(scope).pendingPayload === frozen)
        writeDraft(scope, { error: (e as Error).message, busy: false });
    }
  }
  return (
    <View style={[ui.composer, connectStyle.composerGroup]}>
      {reply && (
        <View style={ui.quote}>
          <Text numberOfLines={2} style={ui.subtitle}>
            Reply to {reply.body}
          </Text>
          {onClearReply && (
            <Action
              title="Cancel reply"
              disabled={!!pending || busy}
              onPress={onClearReply}
            />
          )}
        </View>
      )}
      <TextInput
        placeholderTextColor={colors.secondary}
        accessibilityLabel="Message"
        placeholder={disabled ? "Read-only conversation" : "Write a message…"}
        multiline
        maxLength={20000}
        style={[
          ui.input,
          connectStyle.composerInput,
        ]}
        editable={!disabled && !pending && !busy}
        value={draft}
        onChangeText={setDraft}
      />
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
      <View style={[ui.row, { gap: space.sm }]}>
        {onMedia && (
          <Action
            title="Attach"
            accessibilityLabel="Attach media"
            quiet
            disabled={disabled || busy}
            onPress={onMedia}
          />
        )}
        <Action
          title="Mention"
          accessibilityLabel="Mention participants"
          quiet
          selected={!!(mentions.length || all)}
          disabled={disabled || !!pending || busy}
          onPress={() => setShowMentions(true)}
        />
        <Action
          primary
          busy={busy}
          title={busy ? "Sending…" : pending ? "Retry same message" : "Send"}
          disabled={disabled || busy || !draft.trim()}
          style={{ marginStart: "auto" }}
          onPress={() => void send()}
        />
      </View>
      {pending && !busy && (
        <Action
          title="Return to draft"
          onPress={() => {
            writeDraft(scope, { pendingPayload: null, error: "" });
          }}
        />
      )}
      {showMentions && (
        <Sheet
          scroll={false}
          keyboard
          title="Mention participants"
          onClose={() => setShowMentions(false)}
        >
          <View>
            <Text style={copyStyle.text}>Find participant</Text>
            <TextInput
              accessibilityLabel="Find participant"
              placeholder="Search by name"
              placeholderTextColor={colors.secondary}
              value={query}
              onChangeText={setQuery}
              style={ui.input}
            />
          </View>
          <Text style={copyStyle.text}>
            Selected:{" "}
            {mentions.map((id) => names[id] ?? "Company member").join(", ") ||
              "None"}
          </Text>
          <FlatList
            data={members.filter(
              (m) =>
                m.active &&
                (names[m.userId] ?? "Company member")
                  .toLowerCase()
                  .includes(query.toLowerCase()),
            )}
            keyExtractor={(m) => m.userId}
            ListEmptyComponent={
              <Text style={ui.subtitle}>No participants match your search.</Text>
            }
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            renderItem={({ item: m }) => (
              <Action
                key={m.userId}
                title={names[m.userId] ?? "Company member"}
                selected={mentions.includes(m.userId)}
                onPress={() =>
                  setMentions((ids) =>
                    ids.includes(m.userId)
                      ? ids.filter((id) => id !== m.userId)
                      : [...ids, m.userId],
                  )
                }
              />
            )}
          />
          {canMentionAll && (
            <>
              <Action
                title="Mention everyone"
                selected={all}
                onPress={() => setAll((v) => !v)}
              />
              <Text style={ui.subtitle}>Limited to once per five minutes.</Text>
            </>
          )}
          <Action primary title="Done" onPress={() => setShowMentions(false)} />
        </Sheet>
      )}
    </View>
  );
}
