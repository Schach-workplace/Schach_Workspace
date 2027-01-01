import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Keyboard, StyleSheet, View } from "react-native";
import { EXTERNAL_CHANNEL_NOTICE, withExternalNames } from "../../../../shared/communication/externalChannels";
import { conversationDisplayName, conversationParticipantNames } from "../../../../shared/communication/identity";
import { offlineStore } from "../../../../shared/communication/offline";
import { navCacheKey, readNavCache, roomAllows } from "../../../../shared/communication/spaces";
import { client } from "../../client";
import { readDraft, subscribeDraft } from "../../conversationDrafts";
import { useConnectCapabilities, useMessageFormat } from "../../messageFormat";
import { copyText } from "../../ui/copyText";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { Screen } from "../../ui/Screen";
import { ScreenState } from "../../ui/ScreenState";
import { color, space } from "../../ui/theme";
import { BasePage, OverPages } from "../../ui/OverPage";
import type { CallKind } from "../../../../shared/communication/meetings";
import { useRecordingConsent } from "../calls/engine/useRecordingConsent";
import { ConsentSheet } from "../calls/incoming/ConsentSheet";
import { useChatCall } from "../calls/start/useChatCall";
import { LeaveForm } from "../shell/LeaveForm";
import { notAvailableText } from "../shell/accessRule";
import { splitSentence } from "../shell/messages";
import { NeedsInternet } from "../shell/NeedsInternet";
import { isOffline } from "../shell/PageFrame";
import { SwitchCompanySheet } from "../shell/SwitchCompanySheet";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { Message } from "../shell/workspaceTypes";
import { useScheduledMessages } from "./later/useSchedule";
import { asksToJoin, JoinChannel } from "./channels/JoinChannel";
import { ChatMenuSheet } from "./ChatMenuSheet";
import { MessageBox, type MessageBoxHandle } from "./composer/MessageBox";
import { ConversationTopBar } from "./ConversationTopBar";
import { MessageReactions, ReactionDrawer } from "./emoji/MessageReactions";
import { ForwardScreen } from "./forward/ForwardScreen";
import { whyNoForward } from "./forward/forwardWords";
import { ScheduleSheet } from "./later/ScheduleSheet";
import { chatPicture } from "./list/chatPicture";
import { conversationRights, readOnlyText, type ReadOnlyReason } from "./logic/conversationRights";
import { useActivity } from "./logic/useActivity";
import { useChatBack } from "./logic/useChatBack";
import { useConversationHistory, useHistoryEvents } from "./logic/useConversationHistory";
import { useConversationRealtime } from "./logic/useConversationRealtime";
import { SavedMessages } from "./offline/SavedMessages";
import { useKeepChat, useSavedChat } from "./offline/useSavedChat";
import { useMessageJump } from "./logic/useMessageJump";
import { useReadPosition, useReceipts } from "./logic/useReceipts";
import { useSendMessage, type ScheduleTime } from "./logic/useSendMessage";
import { useSentNotice } from "./logic/useSentNotice";
import { useSourceGuard, type OpenChat } from "./logic/useSourceGuard";
import { useThread } from "./logic/useThread";
import { MessageList } from "./MessageList";
import { shortWords, type MessageTools } from "./MessageRow";
import { chatEntries, isChatCall, type ChatEntry } from "./parts/chatEntries";
import type { LinkTarget } from "./parts/MessageText";
import { VoiceWaveforms } from "./parts/VoiceWaveforms";
import { textToCopy } from "./select/messageWords";
import { chosenMessages, selectionRights } from "./select/selection";
import { SelectionBar } from "./select/SelectionBar";
import { useEditMessage } from "./select/useEditMessage";
import { AttachPages, AttachPanelSlot, AttachSlot } from "./slots/AttachSlot";
import { openChatPage } from "./slots/chatPages";
import { DetailsSlot } from "./slots/DetailsSlot";
import { EmojiSlot, emojiReady } from "./slots/EmojiSlot";
import { InCallSlot } from "./slots/InCallSlot";
import { ScheduledSlot } from "./slots/ScheduledSlot";
import { SelectionSlot } from "./slots/SelectionSlot";
import { ThreadSlot } from "./slots/ThreadSlot";
import { ToolPages } from "./slots/ToolPages";
import { ViewerSlot, type ViewerSlotProps } from "./slots/ViewerSlot";
import { makeTask } from "./slots/WorkActions";
import { WorkPages } from "./slots/WorkPages";
import { replyCounts } from "./threads/threadWords";
import { TypingBubble } from "./TypingBubble";
import { WaitingMessages } from "./WaitingMessages";
import { openChatPage as openWorkPage } from "./work/chatPages";

export type ConversationScreenProps = {
  messageId?: string; // the message of the link that opened the chat
  recordId?: string; // a poll or decision of a link: it opens on top
  write?: boolean; // the person comes to write: the message box is ready to type
};

// How long a message stays marked after a jump
const MARK_MS = 2000;
const WHY_READ_ONLY: Record<ReadOnlyReason, string> = {
  ...readOnlyText,
  viewer: "You can read this chat but not write in it.",
};

// One chat: with a person, a group or a channel. The route gives it a new key for another chat, person or access
export function ConversationScreen(props: ConversationScreenProps) {
  return (
    <VoiceWaveforms>
      <Conversation {...props} />
    </VoiceWaveforms>
  );
}

function Conversation({ messageId: target = "", recordId, write = false }: ConversationScreenProps) {
  const w = useWorkspace();
  const say = useMessage();
  const { back, label: backLabel } = useChatBack(w.company);
  const connection = useConnection();
  const offline = isOffline(connection.strip);

  const userId = w.session?.user.id ?? "";
  const chat: OpenChat = {
    company: w.company,
    conversation: w.selected,
    userId,
    foreground: w.foreground,
    onScreen: w.onScreen,
    policyEpoch: w.policyEpoch,
  };
  const messageFormat = useMessageFormat(w.company, userId);
  const capabilities = useConnectCapabilities(w.company, userId);
  const schedules = useScheduledMessages(w.company, userId, !!capabilities?.scheduledSend);
  const guard = useSourceGuard(chat);
  const position = useReadPosition<ChatEntry>(chat, target);
  const history = useConversationHistory({ chat, guard, position, onBoundary: () => w.invalidatePrivateViews() });
  const { conversation, members, mine, messages, calls, hasMore, olderBusy, error, draftScope } = history;
  useKeepChat(chat, history);
  const kept = useSavedChat(chat, !conversation && offline && error !== notAvailableText);
  const entries = useMemo(() => chatEntries(messages, calls, hasMore).reverse(), [messages, calls, hasMore]);
  const receipts = useReceipts<ChatEntry>({
    chat,
    device: w.device ?? "",
    isAlive: guard.isAlive,
    history,
    position,
    hasEntries: entries.length > 0,
  });
  const threads = useThread({ guard, foreground: w.foreground, onScreen: w.onScreen, onFailed: history.sourceFailed });
  // Without the target of the link: it would open a thread for a message that is not loaded, this page loads up to it
  const jump = useMessageJump({
    guard,
    selected: w.selected,
    indexOf: (id) => entries.findIndex((entry) => entry.id === id && !isChatCall(entry)),
    history,
    position,
    thread: threads,
  });
  const sender = useSendMessage({ chat, guard, history, thread: threads, scheduleKey: schedules.key });
  useConversationRealtime({ chat, history, onReceipts: receipts.refresh });
  useSentNotice(w.selected);
  const waits = useSyncExternalStore(
    (changed) => offlineStore.subscribe(changed),
    () => offlineStore.items(w.selected).some((one) => !one.threadRootId),
  );
  // The message box keeps a refused message; it stands in the chat too
  const refused = useSyncExternalStore(subscribeDraft, () => {
    const draft = readDraft(draftScope);
    return !!draft.error && !!draft.pendingPayload;
  });

  const { readOnly, reason, canMentionAll, forwardable } = conversationRights({
    conversation,
    mine,
    companyRole: w.work?.me.role,
    foreground: w.foreground,
    forwarding: !!capabilities?.forwarding,
  });
  const mayCall = !readOnly && roomAllows(conversation?.permissions, "call");
  const direct = conversation?.kind === "dm";
  const people = w.work?.people ?? [];
  const names = withExternalNames(conversationParticipantNames(conversation, people, members), messages);
  const listed = conversation ?? w.conversations.find(({ id }) => id === w.selected);
  const title = listed && error !== notAvailableText ? conversationDisplayName(listed, people) : "Chat";
  // The spaces that the list has read already: they say if the chat belongs to a project
  const spaces = readNavCache(navCacheKey({ serverOrigin: client.endpoint, companyId: w.company, userId }))?.spaces;
  const picture = listed && error !== notAvailableText ? chatPicture(listed, spaces) : undefined;
  const activity = useActivity({
    company: w.company,
    room: conversation && !readOnly ? draftScope.conversationId : "",
    draftScope,
    names,
    peerId: direct ? conversation?.peerId : undefined,
  });
  // T044: a recorded call asks for consent in this chat before joining
  const consent = useRecordingConsent();
  const starting = useChatCall({
    w,
    name: title,
    accessKey: history.accessKey,
    allowed: mayCall,
    offline,
    isSameChat: guard.isSameChat,
    ask: consent.ask,
  });
  const openRecap = (call: string) =>
    router.push({ pathname: "/meeting/recap", params: { company: w.company, call, chat: w.selected } });
  const openCalls = (kind?: CallKind) =>
    router.push({ pathname: "/calls", params: { company: w.company, conversation: w.selected, kind } });
  const replies = useMemo(() => replyCounts(messages), [messages]);

  const box = useRef<MessageBoxHandle>(null);
  const ready = !!conversation && !readOnly;
  useEffect(() => {
    if (write && ready) box.current?.focus();
  }, [write, ready]);
  const [menu, setMenu] = useState(false);
  const [details, setDetails] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [panel, setPanel] = useState<"emoji" | "attach" | "camera" | null>(null);
  const [shown, setShown] = useState<ViewerSlotProps["shown"]>(null);
  const [playing, setPlaying] = useState("");
  const [chosenIds, setChosenIds] = useState<string[]>([]);
  const [anyEmoji, setAnyEmoji] = useState(""); // the message that gets an emoji from the drawer
  const [more, setMore] = useState(false);
  const [forwarding, setForwarding] = useState<Message[]>([]);
  const editing = useEditMessage({
    company: w.company,
    conversationId: w.selected,
    format: messageFormat,
    names,
    newest: (id) => guard.engineRef.current?.messages.find((one) => one.id === id),
    onRefresh: history.load,
  });
  useHistoryEvents(history, {
    sourcesChanged(changed, created) {
      const { ids, untouched } = guard.resetSources(changed, created, threads.sources);
      threads.sourcesChanged(ids, untouched);
    },
    applied: receipts.applied,
    roomClosed() {
      threads.drop();
      jump.drop();
      receipts.forget();
      setMenu(false);
      setDetails(false);
      setPanel(null);
      setShown(null);
      setPlaying("");
      setChosenIds([]);
      setMore(false);
      setForwarding([]);
      editing.stop();
    },
  });

  // --- Going to one message -------------------------------------------------------------------------------
  const [wanted, setWanted] = useState("");
  const found = !!wanted && entries.some(({ id }) => id === wanted);
  function goTo(id: string) {
    setWanted(id);
    jump.start(id);
  }
  useEffect(() => {
    if (!found) return;
    const timer = setTimeout(() => setWanted(""), MARK_MS);
    return () => clearTimeout(timer);
  }, [found, wanted]);
  const wentTo = useRef("");
  const openTarget = useEffectEvent(() => {
    if (!target || !conversation || wentTo.current === target) return;
    wentTo.current = target;
    goTo(target);
  });
  useEffect(() => {
    let waits = true;
    void Promise.resolve().then(() => {
      if (waits) openTarget();
    });
    return () => {
      waits = false;
    };
  }, [target, conversation?.id]);
  const { notice, dismissNotice } = jump;
  const tellNotice = useEffectEvent(() => {
    if (!notice) return;
    say({ kind: "info", ...splitSentence(notice) });
    dismissNotice();
  });
  useEffect(() => {
    tellNotice();
  }, [notice]);

  // An error of an action, as on every new page (PageFrame)
  const { actionError, clearActionError } = w;
  useEffect(() => {
    if (!actionError) return;
    say({ kind: "failed", ...splitSentence(actionError) });
    clearActionError();
  }, [actionError, clearActionError, say]);

  // --- Other pages ----------------------------------------------------------------------------------------
  function openLink({ companyId, conversationId, messageId }: LinkTarget) {
    if (companyId && companyId !== w.company) {
      say({ kind: "info", title: "This message is in another company", detail: "Switch the company to open it." });
      setSwitching(true);
      return;
    }
    if (conversationId === w.selected) {
      goTo(messageId);
      return;
    }
    openChat(conversationId, messageId);
  }
  const openDetails = () => setDetails(true);
  /** Closes what lies over the chat first. */
  function showInChat(id: string) {
    setDetails(false);
    goTo(id);
  }
  function openChat(id: string, messageId?: string) {
    w.select(id);
    router.replace({ pathname: "/chat/[id]", params: { id, company: w.company, messageId } });
  }
  async function readAgain() {
    await w.refresh();
    await history.load();
  }
  function answer(message: Message | null) {
    editing.stop();
    sender.chooseReply(message);
    box.current?.focus();
  }
  const newMeeting = () =>
    router.push({ pathname: "/meeting/new", params: { company: w.company, conversation: w.selected } });
  /** The drawer stands in the place of the keyboard. */
  function switchEmoji() {
    if (panel === "emoji") {
      setPanel(null);
      box.current?.focus();
    } else {
      box.current?.blur();
      setPanel("emoji");
    }
  }

  // --- Chosen messages --------------------------------------------------------------------------------------
  // An open thread lies over the chat, and its answers may not be loaded in the chat itself
  const inThread = !!threads.thread;
  const onlyInThread = threads.sources.filter(({ id }) => !messages.some((one) => one.id === id));
  const chosen = chosenMessages([...messages, ...onlyInThread], chosenIds);
  const one = chosen.length === 1 ? chosen[0] : null;
  const rights = conversation
    ? selectionRights({
        chosen,
        conversation,
        members,
        me: userId,
        companyRole: w.work?.me.role,
        readOnly,
        receipts: receipts.receiptView,
      })
    : null;
  function choose({ id }: Message) {
    setPanel(null);
    setChosenIds((now) => (now.includes(id) ? now.filter((other) => other !== id) : [...now, id]));
  }
  function chooseNothing() {
    setChosenIds([]);
    setMore(false);
    setAnyEmoji("");
  }
  function reacted() {
    chooseNothing();
    void history.load();
  }
  function forward(list: Message[]) {
    const why = whyNoForward({ messages: list, offered: !!capabilities?.forwarding, forwardable });
    if (why) say(why);
    else setForwarding(list);
  }
  function copy() {
    const words = textToCopy(chosen, names);
    if (!words) {
      say({ kind: "missing", title: "There is no text to copy" });
      return;
    }
    void copyText(words, chosen.length === 1 ? "Message" : "Messages", say);
    chooseNothing();
  }
  function edit(message: Message) {
    // The message box of the chat changes it, also when it was chosen in a thread
    threads.close();
    threads.setListOpen(false);
    chooseNothing();
    editing.start(message);
  }
  const reactTo = one && rights?.react && !inThread ? one : null;
  const selectionBar =
    chosen.length && rights ? (
      <SelectionBar
        count={chosen.length}
        // The box of a thread answers the thread already
        onReply={
          one && rights.reply && !inThread
            ? () => {
                chooseNothing();
                answer(one);
              }
            : undefined
        }
        onForward={() => forward(chosen)}
        onCopy={copy}
        onTask={
          one && !readOnly
            ? () => {
                chooseNothing();
                makeTask(one);
              }
            : undefined
        }
        onMore={one ? () => setMore(true) : undefined}
        onClose={chooseNothing}
      />
    ) : null;

  const tools: MessageTools = {
    company: w.company,
    conversation: w.selected,
    foreground: w.foreground,
    me: userId,
    direct,
    names,
    receipts: receipts.receiptView,
    tasks: w.work?.tasks ?? [],
    original: (id) => messages.find((one) => one.id === id),
    roomTitle: (id) => {
      const room = w.conversations.find((one) => one.id === id);
      return room && conversationDisplayName(room, people);
    },
    playing,
    onPlay: setPlaying,
    onOptions: choose,
    chosen: chosen.map(({ id }) => id),
    onGoTo: goTo,
    onLink: openLink,
    onLinkFailed: () => say({ kind: "failed", title: "The link did not open", detail: "Your phone has no app for it." }),
    onTask: (id) => router.push({ pathname: "/task/[id]", params: { id, company: w.company } }),
    onView: (message, mediaId) => setShown({ message, mediaId }),
    onBoard: (board) => void openWorkPage({ page: "boards", ...board }),
  };
  const { reply } = guard.picked;
  const attachOpen = panel === "emoji" ? null : panel;

  return (
    <OverPages>
      <StatusBar style="light" />
      <LeaveForm />
      <BasePage>
      <Screen
        testID="conversation"
        scroll={false}
        offlineAware={connection.strip ? { ...connection.strip, savedAt: kept?.savedAt ?? null, chat: !kept } : false}
        topBar={
          selectionBar && !inThread ? (
            selectionBar
          ) : (
            <ConversationTopBar
              name={title}
              peerId={listed?.peerId}
              direct={listed?.kind === "dm"}
              picture={picture}
              people={members.length}
              outside={conversation?.externalShared}
              offline={offline}
              typists={activity.typists}
              presence={activity.presence}
              onBack={back}
              backLabel={backLabel}
              onDetails={conversation ? openDetails : undefined}
              onCall={mayCall ? (kind) => void starting.call(kind) : undefined}
              onMenu={conversation ? () => setMenu(true) : undefined}
            />
          )
        }
        strip={
          conversation ? (
            <View>
              <View style={styles.above}>
                <ScheduledSlot
                  company={w.company}
                  conversation={w.selected}
                  offered={!!capabilities?.scheduledSend}
                  canWrite={!readOnly}
                />
                {conversation.externalShared && !readOnly ? <Notice text={EXTERNAL_CHANNEL_NOTICE} /> : null}
                {readOnly ? null : (
                  <AttachSlot
                    company={w.company}
                    conversation={w.selected}
                    open={attachOpen}
                    onClose={() => setPanel(null)}
                    onSent={history.load}
                  />
                )}
              </View>
              {reactTo && anyEmoji === reactTo.id ? (
                <ReactionDrawer root={guard.root} message={reactTo} onClose={() => setAnyEmoji("")} onDone={reacted} />
              ) : null}
              {asksToJoin(conversation) ? <JoinChannel conversation={conversation} onJoined={readAgain} /> : <MessageBox<ScheduleTime>
                ref={box}
                scope={draftScope}
                to={title}
                readOnly={reason && WHY_READ_ONLY[reason]}
                members={members}
                names={names}
                canMentionAll={canMentionAll}
                format={messageFormat}
                durable
                reply={
                  reply && {
                    id: reply.id,
                    name: reply.senderId === userId ? "yourself" : (names[reply.senderId] ?? "Company member"),
                    words: shortWords(reply, names, 200),
                  }
                }
                onClearReply={() => sender.chooseReply(null)}
                onSend={sender.send}
                edit={editing.box}
                later={
                  capabilities?.scheduledSend
                    ? {
                        onSchedule: sender.schedule,
                        sheet: ({ input, onSubmit, onClose }) => (
                          <ScheduleSheet message={input} onSubmit={onSubmit} onClose={onClose} />
                        ),
                      }
                    : undefined
                }
                voice={{ onSent: history.load }}
                open={panel === "camera" ? "attach" : panel}
                onEmoji={emojiReady ? switchEmoji : undefined}
                onAttach={() => setPanel((now) => (now === "attach" ? null : "attach"))}
                onCamera={() => setPanel("camera")}
                onFocus={() => setPanel(null)}
              />}
              {readOnly ? null : (
                <AttachPanelSlot
                  company={w.company}
                  conversation={w.selected}
                  open={attachOpen}
                  onClose={() => setPanel(null)}
                  onVoice={() => box.current?.startVoice()}
                  onSchedule={capabilities?.scheduledSend ? () => box.current?.sendLater() : undefined}
                  onTask={() => router.push({ pathname: "/task/new", params: { company: w.company } })}
                  onPoll={() => openChatPage(w.selected, { kind: "request", message: null })}
                  onMeeting={newMeeting}
                  onBold={() => box.current?.showFormats()}
                />
              )}
              <EmojiSlot
                open={panel === "emoji"}
                onEmoji={(emoji) => box.current?.insertEmoji(emoji)}
                onErase={() => box.current?.eraseLetter()}
                onKeyboard={switchEmoji}
                onClose={() => setPanel(null)}
              />
            </View>
          ) : undefined
        }
      >
        {conversation ? (
          <>
            <InCallSlot conversation={conversation} onOpen={() => openCalls()} />
            {error && !offline ? (
              <View style={styles.above}>
                <Notice kind="red" text={error} action={{ label: "Try again", onPress: history.reload }} />
              </View>
            ) : null}
            {jump.searching ? (
              <View style={styles.above}>
                <Notice text="Finding the message…" />
              </View>
            ) : null}
            <MessageList
              listRef={position.listRef}
              entries={entries}
              tools={{ ...tools, answers: replies, onThread: (message) => void threads.open(message) }}
              canWrite={!readOnly}
              fromJoining={conversation.historyVisibility === "from_join" && (mine?.historyFromSequence ?? 0) > 1}
              hasMore={hasMore}
              olderBusy={olderBusy}
              onOlder={() => void history.older().catch(history.olderFailed)}
              newCount={position.newCount}
              onNewest={receipts.showNewest}
              marked={found ? wanted : ""}
              scrolling={{ ...receipts.list, onScrollToIndexFailed: jump.onScrollToIndexFailed }}
              call={{
                onCall: starting.free ? ({ kind }) => void starting.call(kind) : undefined,
                onOpen: (call) => (call.state === "active" ? openCalls(call.kind) : openRecap(call.id)),
                onRecap: ({ id }) => openRecap(id),
              }}
              after={
                <>
                  <WaitingMessages scope={draftScope} />
                  <TypingBubble typists={activity.typists} />
                </>
              }
              over={
                reactTo && anyEmoji !== reactTo.id
                  ? {
                      message: reactTo,
                      children: (
                        <MessageReactions
                          key={reactTo.id}
                          root={guard.root}
                          message={reactTo}
                          onMore={() => {
                            Keyboard.dismiss();
                            setAnyEmoji(reactTo.id);
                          }}
                          onDone={reacted}
                        />
                      ),
                    }
                  : undefined
              }
              waits={waits || refused}
            />
          </>
        ) : error === notAvailableText ? (
          <ScreenState
            icon={icons.lock}
            title="You cannot open this chat"
            detail="It was closed, or you are not in it any more."
            action={{ label: "Back to chats", onPress: () => router.replace("/(tabs)/chats") }}
          />
        ) : offline && (kept || waits) ? (
          <SavedMessages
            copy={kept ?? null}
            me={userId}
            direct={listed?.kind === "dm"}
            names={names}
            after={<WaitingMessages scope={draftScope} box={false} />}
            offline
          />
        ) : offline ? (
          <NeedsInternet title="This chat needs internet" onRetry={history.reload} />
        ) : error ? (
          <ScreenState
            icon={icons.failed}
            title="The chat did not open"
            detail={error}
            action={{ label: "Try again", icon: icons.retry, onPress: history.reload }}
          />
        ) : (
          <Loading label="Opening the chat" />
        )}
      </Screen>
      </BasePage>

      {conversation ? (
        <>
          <ChatMenuSheet
            open={menu}
            onClose={() => setMenu(false)}
            company={w.company}
            conversation={w.selected}
            onDetails={openDetails}
            onSearch={() =>
              router.replace({ pathname: "/(tabs)/chats", params: { company: w.company, room: w.selected } })
            }
            onMeeting={readOnly ? undefined : newMeeting}
            onAskAi={() => router.push({ pathname: "/ai-chat", params: { company: w.company } })}
          />
          <DetailsSlot
            open={details}
            conversation={conversation}
            onChanged={readAgain}
            onClose={() => setDetails(false)}
            onCall={mayCall ? (kind) => void starting.call(kind) : undefined}
            onMessage={goTo}
          />
          <ToolPages
            recordId={recordId}
            conversation={conversation}
            members={members}
            names={names}
            messages={messages}
            hasMore={hasMore}
            olderBusy={olderBusy}
            onOlder={() => void history.older().catch(history.olderFailed)}
            canWrite={!readOnly}
            onGoTo={showInChat}
            onOpenChat={openChat}
            onSent={() => void history.load()}
          />
          <WorkPages
            conversation={conversation}
            messages={messages}
            chat={[w.company, userId, w.selected].join(":")}
            onMessage={(id) => {
              setDetails(false);
              goTo(id);
            }}
          />
          <ThreadSlot
            threads={threads}
            names={names}
            chat={{
              conversation,
              scope: draftScope,
              tools,
              members,
              canMentionAll,
              format: messageFormat,
              readOnly: reason && WHY_READ_ONLY[reason],
              onSend: sender.sendReply,
              onShowInChat: showInChat,
              error,
              // A link goes to its message, also in a forum
              startWithList: !target && !recordId,
            }}
          />
          {selectionBar && inThread ? <View style={styles.bar}>{selectionBar}</View> : null}
          {rights ? (
            <SelectionSlot
              open={more}
              message={one}
              company={w.company}
              conversation={conversation}
              rights={rights}
              canWrite={!readOnly}
              names={names}
              receipts={receipts.receiptView}
              onRefresh={history.load}
              onEdit={() => {
                if (one) edit(one);
              }}
              onThread={() => {
                chooseNothing();
                if (one) void threads.open(one);
              }}
              onClose={() => setMore(false)}
              onDone={chooseNothing}
            />
          ) : null}
          <ViewerSlot
            company={w.company}
            conversation={w.selected}
            shown={shown}
            onClose={() => setShown(null)}
            names={names}
            onReply={readOnly ? undefined : answer}
            onForward={(message) => forward([message])}
          />
          {readOnly ? null : (
            <AttachPages
              company={w.company}
              conversation={w.selected}
              open={attachOpen}
              onClose={() => setPanel(null)}
            />
          )}
          {forwarding.length ? (
            <ForwardScreen
              conversation={w.selected}
              messages={forwarding}
              words={forwarding.map((message) => shortWords(message, names, 60)).join(", ")}
              onBack={() => setForwarding([])}
              onSent={() => {
                setForwarding([]);
                chooseNothing();
              }}
            />
          ) : null}
        </>
      ) : null}
      <ConsentSheet view={consent.view} onAnswer={consent.answer} />
      <SwitchCompanySheet open={switching} onClose={() => setSwitching(false)} />
    </OverPages>
  );
}

const styles = StyleSheet.create({
  above: { paddingHorizontal: space.md, backgroundColor: color.page },
  bar: { position: "absolute", top: 0, left: 0, right: 0 }, // over the top bar of the thread
});
