import { StyleSheet, Text, View } from "react-native";
import { attributedAuthor, automatedLabel } from "../../../../../shared/communication/attribution";
import { externalAuthorName } from "../../../../../shared/communication/externalChannels";
import {
  SEARCH_LIMITS,
  parseSearchQuery,
  searchSnippet,
  searchTerms,
} from "../../../../../shared/communication/search";
import { Avatar } from "../../../ui/Avatar";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { avatar, color, space, text } from "../../../ui/theme";
import { SearchGroup } from "../../search/SearchGroup";
import type { FoundMessage } from "../../search/useSearch";
import { ChatRow } from "./ChatRow";
import type { AnyChat, ChatRowInfo } from "./chatRows";
import type { useListSearch } from "./useListSearch";

export type SearchResultsProps = {
  search: ReturnType<typeof useListSearch>;
  offline: boolean;
  people: readonly { id: string; name: string; title?: string }[];
  infoOf: (chat: AnyChat) => ChatRowInfo;
  onOpenChat: (id: string, messageId?: string) => void;
  onOpenPerson: (id: string) => void;
};

// Chats, messages and people in one list. It stands in place of the chat list while something is searched.
export function SearchResults({ search, offline, people, infoOf, onOpenChat, onOpenPerson }: SearchResultsProps) {
  const { query, problem, loading, failed, found, otherChats } = search;
  const chatRow = (chat: AnyChat) => (
    <ChatRow key={chat.id} chat={infoOf(chat)} onPress={() => onOpenChat(chat.id)} testID="found-chat" />
  );
  if (problem)
    return (
      <View style={styles.notice}>
        <Notice text={problem} />
      </View>
    );
  return (
    <>
      <SearchGroup title="Chats" part={search.chats} row={chatRow} />
      {otherChats ? <SearchGroup title="Other chats" part={otherChats} row={chatRow} /> : null}
      <SearchGroup
        title="Messages"
        part={search.messages}
        row={(message) => (
          <ListRow
            key={message.id}
            title={infoOf(message.room ?? { id: message.conversationId, title: "", kind: "" }).name}
            lead={<IconBox icon={icons.message} />}
            second={<MessageWords message={message} query={query} people={people} />}
            onPress={() => onOpenChat(message.conversationId, message.id)}
            testID="found-message"
          />
        )}
      />
      <SearchGroup
        title="People"
        part={search.people}
        row={(person) => (
          <ListRow
            key={person.id}
            title={person.name}
            second={person.title}
            lead={<Avatar person={person} size={avatar.people} decorative />}
            onPress={() => onOpenPerson(person.id)}
            testID="found-person"
          />
        )}
      />
      {offline ? (
        <View style={styles.notice}>
          <Notice icon={icons.offline} text="People and messages need internet." />
        </View>
      ) : loading ? (
        found ? null : <Loading label="Searching" />
      ) : found || failed ? null : (
        <ScreenState
          icon={icons.search}
          title="Nothing found"
          detail={search.filterCount ? "Try another word, or clear the filters." : "Try another name or word."}
          action={{
            label: search.filterCount ? "Clear filters" : "Clear",
            icon: icons.close,
            onPress: search.clear,
          }}
        />
      )}
    </>
  );
}

type MessageWordsProps = { message: FoundMessage; query: string; people: SearchResultsProps["people"] };

/** Who wrote it, and the words around the first hit. Markup never shows. */
function MessageWords({ message, query, people }: MessageWordsProps) {
  const { segments, clippedStart, clippedEnd } = searchSnippet(
    message.body, message.format, searchTerms(parseSearchQuery(query).text), SEARCH_LIMITS.snippetLength,
  );
  const person = people.find(({ id }) => id === message.senderId)?.name;
  const sender = message.external
    ? externalAuthorName(message.external)
    : person
      ? attributedAuthor(person, message.automation)
      : automatedLabel(message.automation);
  return (
    <Text style={styles.words}>
      {sender ? `${sender}: ` : ""}
      {clippedStart ? "… " : ""}
      {segments.length
        ? segments.map((part, i) => (part.match ? <Text key={i} style={styles.hit}>{part.text}</Text> : part.text))
        : "File"}
      {clippedEnd ? " …" : ""}
    </Text>
  );
}

const styles = StyleSheet.create({
  notice: { paddingHorizontal: space.lg, paddingVertical: space.md },
  words: { ...text.meta, color: color.sub, flexShrink: 1 },
  hit: { ...text.metaStrong, color: color.ink },
});
