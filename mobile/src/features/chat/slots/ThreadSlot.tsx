import { useCallback, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { DEFAULT_THREAD_FILTER, threadClosedText, type ThreadFilter } from "../../../../../shared/communication/threads";
import { client } from "../../../client";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { Screen } from "../../../ui/Screen";
import { ScreenState } from "../../../ui/ScreenState";
import { splitSentence } from "../../shell/messages";
import type { Message } from "../../shell/workspaceTypes";
import type { useThread } from "../logic/useThread";
import { ThreadListScreen } from "../threads/ThreadListScreen";
import { ThreadScreen, type ThreadChat } from "../threads/ThreadScreen";
import type { ThreadCommand } from "../threads/useThreadList";
import { useBackKey } from "../viewer/useBackKey";
import { useShowChatPages } from "./chatPages";

export type ThreadSlotProps = {
  threads: ReturnType<typeof useThread>;
  names: Record<string, string>;
  // Without it the threads stand on the page of before
  chat?: ThreadChat & { startWithList?: boolean }; // true: a forum channel opens with its topics
};

// M7-T16: the threads of a chat and one open thread, as pages over the conversation
export function ThreadSlot({ threads, names, chat }: ThreadSlotProps) {
  return chat ? <ThreadPages threads={threads} names={names} chat={chat} /> : null;
}

function ThreadPages({ threads, names, chat }: Required<ThreadSlotProps>) {
  const { thread, closed, listOpen, setListOpen } = threads;
  const { conversation, tools } = chat;
  const forum = conversation.layout === "forum";
  const noun = forum ? "Topic" : "Thread";
  const [filter, setFilter] = useState<ThreadFilter>(DEFAULT_THREAD_FILTER);
  const [opening, setOpening] = useState(false);
  const attempt = useRef(0);
  const showList = useCallback(() => setListOpen(true), [setListOpen]);
  useShowChatPages(conversation.id, "threads", showList); // for the row in the chat details

  const command: ThreadCommand = (path, method, body) =>
    client.request(`/companies/${tools.company}/conversations/${conversation.id}${path}`, method, body);

  const started = useRef(false);
  const start = useEffectEvent(() => {
    if (started.current) return;
    started.current = true;
    if (forum && chat.startWithList) setListOpen(true);
  });
  useEffect(() => {
    let waits = true;
    void Promise.resolve().then(() => {
      if (waits) start();
    });
    return () => {
      waits = false;
    };
  }, []);

  async function open(first: Message) {
    const id = ++attempt.current;
    setOpening(true);
    await threads.open(first);
    if (id === attempt.current) setOpening(false);
  }
  function back() {
    attempt.current++;
    setOpening(false);
    threads.close();
    if (closed) threads.dismissClosed();
  }
  function leave() {
    back();
    setListOpen(false);
  }

  const page = closed ? (
    <StatePage title={noun} onBack={back}>
      <ScreenState
        icon={icons.message}
        {...closedWords(threadClosedText(closed))}
        action={{ label: listOpen ? "Back to the list" : "Back to the chat", onPress: back }}
      />
    </StatePage>
  ) : thread ? (
    <ThreadScreen
      key={thread.root.id}
      chat={chat}
      thread={thread}
      summary={threads.summary}
      onSummary={threads.summaryChanged}
      command={command}
      olderBusy={threads.olderBusy}
      onOlder={() => void threads.loadOlder()}
      onBack={back}
      onLeave={leave}
    />
  ) : opening ? (
    <StatePage title={noun} onBack={back}>
      <Loading label={`Opening the ${noun.toLowerCase()}`} />
    </StatePage>
  ) : listOpen ? (
    <ThreadListScreen
      forum={forum}
      tags={conversation.forumTags ?? []}
      names={names}
      me={tools.me}
      filter={filter}
      onFilter={setFilter}
      command={command}
      problem={chat.error}
      onOpen={(first) => void open(first)}
      onBack={() => setListOpen(false)}
    />
  ) : null;
  return page ? (
    <View accessibilityViewIsModal style={styles.over}>
      {page}
    </View>
  ) : null;
}

function closedWords(text: string) {
  const { title, detail } = splitSentence(text);
  return { title, detail: detail ?? "Go back and choose another one." };
}

function StatePage({ title, onBack, children }: { title: string; onBack: () => void; children: ReactNode }) {
  useBackKey(onBack);
  return (
    <Screen title={title} topBar={{ onBack }}>
      {children}
    </Screen>
  );
}

const styles = StyleSheet.create({ over: { ...StyleSheet.absoluteFill } });
