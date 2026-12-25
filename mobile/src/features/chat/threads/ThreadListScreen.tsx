// No drawing: follows Chats
import { FlatList, StyleSheet, View } from "react-native";
import {
  DEFAULT_THREAD_FILTER,
  THREAD_LIST_INCOMPLETE_TEXT,
  type ThreadFilter,
  type ThreadListRow,
} from "../../../../../shared/communication/threads";
import { Avatar } from "../../../ui/Avatar";
import { Button } from "../../../ui/Button";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { CountBadge } from "../../../ui/CountBadge";
import { FilterChip } from "../../../ui/FilterChip";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { Meta } from "../../../ui/Meta";
import { Notice } from "../../../ui/Notice";
import { Screen } from "../../../ui/Screen";
import { ScreenState } from "../../../ui/ScreenState";
import { avatar, space } from "../../../ui/theme";
import { NeedsInternet } from "../../shell/NeedsInternet";
import { isOffline } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import type { Message } from "../../shell/workspaceTypes";
import { shortWords } from "../MessageRow";
import { useBackKey } from "../viewer/useBackKey";
import { answersWords, momentWords, newAnswersWords, threadNoun } from "./threadWords";
import { useThreadList, type ThreadCommand } from "./useThreadList";

export type ThreadListScreenProps = {
  forum: boolean; // a forum channel: its first messages are topics
  tags: string[]; // that the forum offers
  names: Record<string, string>;
  me: string;
  filter: ThreadFilter; // kept by the page, so that it is the same after a thread
  onFilter: (filter: ThreadFilter) => void;
  command: ThreadCommand;
  problem?: string; // why a thread did not open
  onOpen: (first: Message) => void;
  onBack: () => void;
};

const SHOWN = [
  { value: "all", label: "All" },
  { value: "following", label: "Following" },
] as const;
const keyOf = ({ rootId }: ThreadListRow<Message>) => rootId;

// M7-T16.1: the threads of a chat, or the topics of a forum channel
export function ThreadListScreen(props: ThreadListScreenProps) {
  const { forum, tags, names, me, filter, onFilter, command, problem, onOpen, onBack } = props;
  const { rows, hasMore, complete, busy, error, more, retry } = useThreadList(command, filter);
  const { strip } = useConnection();
  useBackKey(onBack);
  const noun = threadNoun(forum);
  const filtered = !!filter.tag || !!filter.resolved;

  const status = (resolved: "true" | "false") =>
    onFilter({ ...filter, resolved: filter.resolved === resolved ? "" : resolved });

  const row = (item: ThreadListRow<Message>, first: boolean) => {
    const { root } = item;
    const name = root.senderId === me ? "You" : (root.external?.name ?? names[root.senderId] ?? "Company member");
    const words = shortWords(root, names, 160);
    const at = momentWords(item.lastReplyAt ?? root.createdAt, new Date());
    const unread = newAnswersWords(item.unread);
    const facts = [
      answersWords(item.replyCount),
      item.lastReplyAt ? `last answer ${at}` : `written ${at}`,
      forum ? (item.resolved ? "Resolved" : "Open") : "",
      item.tags.length ? `Tags: ${item.tags.join(", ")}` : "",
    ].filter(Boolean);
    return (
      <ListRow
        first={first}
        title={words}
        lead={<Avatar person={{ id: root.senderId, name: names[root.senderId] ?? name }} size={avatar.row} decorative />}
        second={
          <>
            <Meta icon={icons.message}>{`${name}, ${answersWords(item.replyCount)}`}</Meta>
            <Meta icon={icons.time}>{at}</Meta>
            {forum ? <Meta icon={item.resolved ? icons.done : icons.todo}>{item.resolved ? "Resolved" : "Open"}</Meta> : null}
            {item.tags.length ? <Meta icon={icons.tag}>{item.tags.join(", ")}</Meta> : null}
          </>
        }
        trail={item.unread ? <CountBadge count={item.unread} spokenLabel={unread} /> : undefined}
        spokenLabel={[`${/[.!?…]$/.test(words) ? words : `${words}.`} From ${name}`, ...facts, unread].filter(Boolean).join(", ")}
        onPress={() => onOpen(root)}
        testID="thread-row"
      />
    );
  };

  const empty = busy ? (
    <Loading label={`Reading the ${noun}s`} />
  ) : error && isOffline(strip) ? (
    <NeedsInternet title={`The ${noun}s need internet`} onRetry={() => void retry()} />
  ) : error ? (
    <ScreenState
      icon={icons.failed}
      title={`The ${noun}s did not open`}
      detail={error}
      action={{ label: "Try again", icon: icons.retry, onPress: () => void retry() }}
    />
  ) : filtered ? (
    <ScreenState
      icon={icons.filters}
      title={`No ${noun} fits`}
      detail="Take a filter away to see more."
      action={{ label: "Take filters away", onPress: () => onFilter({ ...DEFAULT_THREAD_FILTER, following: filter.following }) }}
    />
  ) : filter.following ? (
    <ScreenState
      icon={icons.inbox}
      title={`You do not follow a ${noun} here`}
      detail={`Open a ${noun} and choose Follow. Then you hear about every new answer.`}
      action={{ label: `Show all ${noun}s`, onPress: () => onFilter({ ...filter, following: false }) }}
    />
  ) : (
    <ScreenState
      icon={icons.message}
      title={`No ${noun}s yet`}
      detail={
        forum
          ? "Write a message in the channel. It becomes a topic that others can answer."
          : "Hold a message in the chat and answer it. The answers then stand here together."
      }
      action={{ label: "Back to the chat", onPress: onBack }}
    />
  );

  return (
    <Screen
      title={forum ? "Topics" : "Threads"}
      topBar={{ onBack, backLabel: "Back to chat" }}
      offlineAware={strip ? { ...strip, savedAt: null } : false}
      scroll={false}
      testID="thread-list"
    >
      <FlatList
        data={rows}
        keyExtractor={keyOf}
        renderItem={({ item, index }) => row(item, index === 0)}
        initialNumToRender={12}
        // After an error only the button asks again
        onEndReached={hasMore && !busy && !error ? () => void more() : undefined}
        onEndReachedThreshold={1}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View style={styles.filters}>
            <ChoiceSwitch
              label={`Which ${noun}s`}
              options={SHOWN}
              value={filter.following ? "following" : "all"}
              onChange={(shown) => onFilter({ ...filter, following: shown === "following" })}
            />
            {forum ? (
              <View style={styles.chips}>
                <FilterChip label="Open" on={filter.resolved === "false"} onPress={() => status("false")} testID="threads-open" />
                <FilterChip
                  label="Resolved"
                  on={filter.resolved === "true"}
                  onPress={() => status("true")}
                  testID="threads-resolved"
                />
                {tags.map((tag) => (
                  <FilterChip
                    key={tag}
                    label={tag}
                    icon={icons.tag}
                    spokenLabel={`Tag ${tag}`}
                    on={filter.tag === tag}
                    onPress={() => onFilter({ ...filter, tag: filter.tag === tag ? "" : tag })}
                  />
                ))}
              </View>
            ) : null}
            {problem ? <Notice kind="red" text={problem} /> : null}
            {!complete ?<Notice text={THREAD_LIST_INCOMPLETE_TEXT} /> : null}
          </View>
        }
        ListEmptyComponent={empty}
        ListFooterComponent={
          rows.length && (hasMore || error) ? (
            <View style={styles.more}>
              {error ? <Notice kind="red" text={error} /> : null}
              {hasMore ? <Button kind="line" label="Show more" busy={busy} busyLabel="Reading…" onPress={() => void more()} /> : null}
            </View>
          ) : undefined
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { flexGrow: 1, paddingBottom: space.block },
  filters: { gap: space.md, padding: space.lg },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  more: { gap: space.md, padding: space.lg },
});
