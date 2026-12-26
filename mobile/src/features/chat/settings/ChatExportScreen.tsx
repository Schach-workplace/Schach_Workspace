// No drawing: follows NewExpense
// M7-T20.5 (G-CHAT-C21): a copy of chosen messages. Only the owner of a chat, and only while messages may be
// forwarded. One try keeps one key, so a lost answer never writes a second export into the audit.
import { randomUUID } from "expo-crypto";
import { router } from "expo-router";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { FlatList, StyleSheet, Text, View, type ListRenderItemInfo } from "react-native";
import { automatedLabel } from "../../../../../shared/communication/attribution";
import {
  changedExportSelection,
  EXPORT_SELECTION_LIMIT,
  exportFingerprint,
  exportRequestBody,
  frozenExportRetryKey,
  recallExportRetryKey,
  rememberExportRetryKey,
  toggleExportSelection,
  type ExportSelection,
} from "../../../../../shared/communication/exportSelection";
import { withExternalNames } from "../../../../../shared/communication/externalChannels";
import { chatMediaBody } from "../../../../../shared/communication/media";
import { client } from "../../../client";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { RadioRow } from "../../../ui/RadioRow";
import { ScreenState } from "../../../ui/ScreenState";
import { color, space, text } from "../../../ui/theme";
import { Tick } from "../../../ui/Tick";
import { useLeaveQuestion } from "../../milestones/useLeaveQuestion";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import type { Message } from "../../shell/workspaceTypes";
import { sendTimeWords } from "../later/times";
import { conversationRights } from "../logic/conversationRights";
import { NoRight, RoomState } from "./RoomState";
import { failedMessage, isConflict, useSend } from "./sending";
import { useExportMessages } from "./useExportMessages";
import { isReady, useRoom, type ReadyRoom } from "./useRoom";

export type ChatExportScreenProps = { id: string };

const NEWEST = 20;
const page = { page: "/chat/export", title: "Export messages", offlineTitle: "An export needs internet" };
const keyOf = ({ id }: Message) => id;
const noAnswer = (error: unknown) => (error as { status?: unknown } | null)?.status === 0;

export function ChatExportScreen({ id }: ChatExportScreenProps) {
  const room = useRoom(id);
  if (!isReady(room))
    return (
      <PageFrame {...page}>
        <RoomState room={room} />
      </PageFrame>
    );
  const { canExport } = conversationRights({
    conversation: room.conversation,
    mine: room.mine,
    companyRole: room.companyRole,
    foreground: true, // the frame hides the page while the access is checked
    forwarding: true,
  });
  if (!canExport)
    return (
      <PageFrame {...page} subtitle={room.conversation.title}>
        {room.owner && room.conversation.forwarding !== "selected" ? (
          <ScreenState
            icon={icons.lock}
            title="Messages stay in this chat"
            detail="Forwarding is off. Switch on “Messages may be forwarded” in the chat settings first."
          />
        ) : (
          <NoRight detail="Only the owner of an open chat can export its messages." />
        )}
      </PageFrame>
    );
  return <ExportPage key={`${room.root}:${room.me}`} room={room} />;
}

function ExportPage({ room }: { room: ReadyRoom }) {
  const { conversation, root, timeZone } = room;
  const { strip } = useConnection();
  const say = useMessage();
  const { busy, send } = useSend();
  const history = useExportMessages(root);
  const [olderFailed, setOlderFailed] = useState(false); // then only the button asks again
  const [selection, setSelection] = useState<ExportSelection>({});
  const [purpose, setPurpose] = useState("");
  const [leaves, setLeaves] = useState(false); // the tick
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState(false);
  const [lost, setLost] = useState(false); // no answer: only the same export may go again
  const { freePage, question } = useLeaveQuestion(!!purpose.trim() || !!Object.keys(selection).length, () => undefined);

  const { messages } = history;
  const rows = useMemo(() => messages.filter(({ removed }) => !removed).reverse(), [messages]); // newest first
  const names = useMemo(() => withExternalNames(room.names, messages), [room.names, messages]);
  const live = useRef({ mounted: false, rows });
  useLayoutEffect(() => {
    live.current.rows = rows;
  }, [rows]);
  useLayoutEffect(() => {
    const now = live.current;
    now.mounted = true;
    return () => {
      now.mounted = false;
    };
  }, []);

  const count = Object.keys(selection).length;
  const changed = changedExportSelection(selection, rows);
  const locked = lost || !!busy;
  const problem = !count
    ? { title: "No message chosen", detail: "Choose one message or more." }
    : changed.length
      ? { title: "A message changed", detail: "Look at it again and choose it once more." }
      : !purpose.trim()
        ? { title: "Purpose is missing", detail: "Write why you need this copy." }
        : !leaves
          ? { title: "One tick is missing", detail: "Tick that this copy leaves the app." }
          : null;
  const counted = `${count} ${count === 1 ? "message" : "messages"}`;

  function toggle(message: Message) {
    if (locked) return;
    // A message that changed is chosen again with its new words
    const chosen = selection[message.id] === message.revision;
    const without = toggleExportSelection(selection, message, false).selection;
    if (chosen) {
      setSelection(without);
      return;
    }
    const next = toggleExportSelection(without, message, true);
    if (next.limited)
      say({ kind: "missing", title: `${EXPORT_SELECTION_LIMIT} messages is the most`, detail: "Take one away first." });
    else setSelection(next.selection);
  }
  function chooseNewest() {
    if (locked) return;
    let next: ExportSelection = {};
    for (const message of rows.slice(0, NEWEST)) next = toggleExportSelection(next, message, true).selection;
    setSelection(next);
  }
  async function loadOlder() {
    const came = await history.older();
    setOlderFailed(!came);
    if (!came)
      say({ kind: "failed", title: "Older messages did not load", detail: "Check your internet, then try again." });
  }

  function ask() {
    if (problem) {
      setTried(true);
      say({ kind: "missing", ...problem });
    } else if (phoneOffline(strip))
      say({ kind: "failed", title: "Not exported", detail: "You are offline. Try again when you have internet." });
    else setAsking(true);
  }

  async function exportMessages() {
    setAsking(false); // the share window of the phone cannot open above a sheet
    const allowed = () =>
      live.current.mounted && !changedExportSelection(selection, live.current.rows).length;
    if (!allowed()) return;
    const frozen = frozenExportRetryKey(recallExportRetryKey(root), exportFingerprint(selection, purpose), randomUUID);
    rememberExportRetryKey(root, frozen);
    const answer = await send("export", async () => {
      const result = await client.request<unknown>(
        `${root}/exports`,
        "POST",
        exportRequestBody({
          policyVersion: conversation.version,
          loaded: [...rows].reverse(),
          selection,
          purpose,
          retryKey: frozen.key,
        }),
      );
      if (!allowed()) return false;
      const { shareDocument } = await import("../../../shareDocument");
      await shareDocument("Schach-selected-messages.json", JSON.stringify(result, null, 2), allowed, {
        mimeType: "application/json",
        UTI: "public.json",
        dialogTitle: "Share selected messages",
      });
      return true;
    });
    if (!answer) return;
    // The share page is another app, so this page can be closed meanwhile. The copy went out all the same
    const here = live.current.mounted;
    if (!answer.ok) {
      if (!here) return;
      setLost(noAnswer(answer.error));
      if (isConflict(answer.error)) {
        await Promise.all([room.reload(), history.refresh()]);
        say({
          kind: "failed",
          title: "This chat changed",
          detail: "We loaded the new state. Look at your messages, then export again.",
        });
      } else say(failedMessage(answer.error, "Not exported"));
      return;
    }
    rememberExportRetryKey(root, null); // the next export is a new one
    if (here) setLost(false);
    if (!answer.value) return;
    say({ kind: "done", title: "Copy made", detail: `${counted} of ${conversation.title}` });
    if (!here) return;
    freePage();
    if (router.canGoBack()) router.back();
    else router.dismissTo({ pathname: "/chat/[id]", params: { id: conversation.id, company: room.company } });
  }

  const frame = { ...page, subtitle: conversation.title };
  if (history.state === "loading")
    return (
      <PageFrame {...frame}>
        <Loading label="Loading the messages" />
      </PageFrame>
    );
  if (history.state === "failed")
    return (
      <PageFrame {...frame}>
        <ScreenState
          icon={icons.failed}
          title="We could not load the messages"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: history.tryAgain }}
        />
      </PageFrame>
    );
  if (!rows.length)
    return (
      <PageFrame {...frame}>
        <ScreenState icon={icons.message} title="No messages yet" detail="There is nothing to export in this chat." />
      </PageFrame>
    );

  const renderItem = ({ item }: ListRenderItemInfo<Message>) => (
    <RadioRow
      multiple
      label={(chatMediaBody(item.body, item) || "Message with attachment").slice(0, 140)}
      detail={[
        automatedLabel(item.automation) || names[item.senderId] || "Somebody",
        sendTimeWords(item.createdAt, timeZone, new Date()),
        changed.includes(item.id) ? "Changed, choose it again" : "",
      ]
        .filter(Boolean)
        .join(" · ")}
      selected={selection[item.id] === item.revision}
      onPress={() => toggle(item)}
    />
  );

  return (
    <PageFrame
      {...frame}
      scroll={false}
      testID="chat-export"
      strip={
        <ActionStrip
          note={busy ? "Making the copy" : lost ? "No answer yet" : (problem?.title ?? `${counted} chosen`)}
          noteIcon={problem ? icons.record : icons.message}
        >
          <Button
            label={lost ? "Try again" : "Export"}
            kind="primary"
            icon={lost ? icons.retry : icons.share}
            busy={!!busy}
            busyLabel="Exporting…"
            spokenLabel={lost ? "Try the export again" : "Export messages"}
            testID="export-send"
            onPress={ask}
          />
        </ActionStrip>
      }
    >
      <FlatList<Message>
        style={styles.fill}
        data={rows}
        extraData={selection}
        keyExtractor={keyOf}
        renderItem={renderItem}
        initialNumToRender={12}
        onEndReached={history.hasMore && !history.olderBusy && !olderFailed && !locked ? () => void loadOlder() : undefined}
        onEndReachedThreshold={1}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={
          <View style={styles.head}>
            {lost ? (
              <Notice
                kind="red"
                icon={icons.lock}
                text="We do not know if the copy was made. The page is locked. Try again is safe."
              />
            ) : (
              <Notice text="You get a file with the words of the messages. Photos and files are not in it. Your company can see that you exported." />
            )}
            <Field
              label="Why do you need this copy?"
              required
              multiline
              maxLength={1000}
              editable={!locked}
              value={purpose}
              onChangeText={setPurpose}
              error={tried && !purpose.trim() ? "Write why you need this copy." : undefined}
              testID="export-purpose"
            />
            <Tick
              label="This copy leaves the app and is not protected any more"
              on={leaves}
              onChange={(on) => {
                if (!locked) setLeaves(on);
              }}
            />
            <Text accessibilityLiveRegion="polite" style={styles.count}>
              {`${count} of ${EXPORT_SELECTION_LIMIT} messages chosen`}
            </Text>
            <Button
              label={`Choose the newest ${NEWEST}`}
              icon={icons.checklist}
              style={styles.left}
              onPress={chooseNewest}
            />
          </View>
        }
        ListFooterComponent={
          history.hasMore ? (
            <View style={styles.head}>
              <Button
                label="Show older messages"
                icon={icons.history}
                busy={history.olderBusy}
                busyLabel="Loading…"
                style={styles.left}
                onPress={() => void loadOlder()}
              />
            </View>
          ) : undefined
        }
      />
      <ConfirmSheet
        open={asking}
        title={`Export ${counted}?`}
        detail="Everybody who gets the file can read these messages. You cannot call it back."
        confirmLabel="Export"
        confirmIcon={icons.share}
        onConfirm={() => void exportMessages()}
        onClose={() => setAsking(false)}
      />
      {question}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  head: { paddingVertical: space.lg, paddingHorizontal: space.lg, gap: space.lg },
  left: { alignSelf: "flex-start" },
  count: { ...text.meta, color: color.sub },
});
