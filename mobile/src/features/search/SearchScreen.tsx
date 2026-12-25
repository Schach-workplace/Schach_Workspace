// M3-T04.3: one search for tasks, people, projects, chats and messages (screens/Search.html).
import { router, useFocusEffect, useIsFocused } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect } from "react";
import { AccessibilityInfo, BackHandler, Platform, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { attributedAuthor, automatedLabel } from "../../../../shared/communication/attribution";
import { externalAuthorName } from "../../../../shared/communication/externalChannels";
import {
  SEARCH_LIMITS,
  parseSearchQuery,
  recentSearches,
  recentSearchKey,
  rememberSearch,
  searchSnippet,
  searchTerms,
} from "../../../../shared/communication/search";
import { client } from "../../client";
import { Avatar } from "../../ui/Avatar";
import { IconBox } from "../../ui/IconBox";
import { icons, type AppIcon } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { Notice } from "../../ui/Notice";
import { Screen } from "../../ui/Screen";
import { ScreenState } from "../../ui/ScreenState";
import { SearchField } from "../../ui/SearchField";
import type { StatusName } from "../../ui/StatusBox";
import { StatusWord } from "../../ui/StatusWord";
import { IconButton } from "../../ui/TopBar";
import { border, color, size, space, text } from "../../ui/theme";
import { AccessFailed } from "../shell/AccessFailed";
import { NeedsInternet } from "../shell/NeedsInternet";
import { isOffline } from "../shell/PageFrame";
import { pageOf } from "../shell/tabs";
import { useConnection } from "../shell/useConnection";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { openedRecently, type OpenedKind, type OpenedRecord } from "./openedRecently";
import { SearchGroup } from "./SearchGroup";
import { chatWords, useOpenedRows, type OpenedRow } from "./useOpenedRows";
import { useSearch, type FoundMessage } from "./useSearch";
import { useSearchData, type PhonePerson } from "./useSearchData";

const PLACEHOLDER = "Search tasks, people, chats";

const ICON: Record<Exclude<OpenedKind, "person">, AppIcon> = {
  task: icons.tasks,
  project: icons.projects,
  chat: icons.chat,
  meeting: icons.meetings,
};
const TASK_STATUS: Readonly<Record<string, StatusName>> = {
  backlog: "backlog",
  todo: "todo",
  in_progress: "inProgress",
  in_review: "review",
  blocked: "blocked",
  done: "done",
  cancelled: "cancelled",
};

/** The page of one person in one company: words and results never go with a switch. */
export function SearchScreen() {
  const { company, session } = useWorkspace();
  return <SearchPage key={company + ":" + session?.user.id} />;
}

function SearchPage() {
  const w = useWorkspace();
  const { company, policyEpoch } = w;
  const userId = w.session?.user.id ?? "";
  const focused = useIsFocused();
  const connection = useConnection("tasks");
  const offline = isOffline(connection.strip);
  const data = useSearchData();
  const { scope, people, departments, chats } = data;
  const online = data.live && !offline;
  const search = useSearch({
    company, userId, policyEpoch, online, people, tasks: data.tasks, projects: data.projects,
  });
  const opened = useOpenedRows(company, policyEpoch, data);
  const { query, groups, problem, loading, found } = search;

  const wordsKey = recentSearchKey({ serverOrigin: client.endpoint, companyId: company, userId });
  const keepWords = () => {
    if (query) rememberSearch(wordsKey, query);
  };
  const lastWords = query ? [] : recentSearches(wordsKey);

  function open({ kind, id }: OpenedRecord, more: { occurrence?: string; messageId?: string } = {}) {
    keepWords();
    void openedRecently.remember(scope, { kind, id });
    const { occurrence, messageId } = more;
    switch (kind) {
      case "task":
        return router.push({ pathname: "/task/[id]", params: { id, company } });
      case "project":
        return router.push({ pathname: "/project/[id]", params: { id, company } });
      case "person":
        return router.push({ pathname: "/people/[id]", params: { id, company } });
      case "meeting":
        return router.push({ pathname: "/meeting/[id]", params: { id, company, occurrence: occurrence ?? "" } });
      case "chat":
        // The chat page shows only the selected chat. In a channel the person can join there
        w.select(id);
        return router.push({ pathname: "/chat/[id]", params: { id, company, ...(messageId ? { messageId } : {}) } });
    }
  }

  // After a return to the app the access is checked first: that is a wait, not missing internet
  const waiting = loading || (!online && !offline);
  const nothingFound = !!query && !problem && online && !waiting && !search.failed && !found;
  const firstWait = waiting && !found;
  const count = `${found}${search.foundMore ? " or more" : ""} found`;
  const summary =
    !query || problem || nothingFound || firstWait
      ? ""
      : waiting
        ? "Searching…"
        : online
          ? found
            ? count
            : "" // A group failed and says so: "0 found" would be a guess
          : found
            ? `${count} on this phone`
            : "Nothing found on this phone";

  const personWords = (id: string, title?: string) => {
    const place = departments.find((one) => one.id === people.find((person) => person.id === id)?.departmentId)?.name;
    // Two people can have the same name, so the department stands here too
    return [title, place].filter(Boolean).join(", ") || undefined;
  };
  const chatName = (id: string, title?: string) => chats.find((chat) => chat.id === id)?.name || title || "Chat";

  const results = (
    <>
      {summary ? <Line live>{summary}</Line> : null}
      {problem ? (
        <View style={styles.notice}>
          <Notice text={problem} />
        </View>
      ) : null}
      <SearchGroup
        title="Tasks"
        part={groups.tasks}
        row={(task) => {
          const status = TASK_STATUS[task.status];
          return (
            <ListRow
              key={task.id}
              title={task.title}
              lead={<IconBox icon={icons.tasks} />}
              second={
                <>
                  {task.code ? <Text style={styles.second}>{task.code}</Text> : null}
                  {status ? <StatusWord of={status} withIcon /> : null}
                </>
              }
              onPress={() => open({ kind: "task", id: task.id })}
              testID={`search-task-${task.id}`}
            />
          );
        }}
      />
      <SearchGroup
        title="People"
        part={groups.people}
        row={(person) => (
          <ListRow
            key={person.id}
            title={person.name}
            lead={<PersonMark person={person} />}
            second={personWords(person.id, person.title)}
            onPress={() => open({ kind: "person", id: person.id })}
            testID={`search-person-${person.id}`}
          />
        )}
      />
      <SearchGroup
        title="Projects"
        part={groups.projects}
        row={(project) => (
          <ListRow
            key={project.id}
            title={project.name}
            lead={<IconBox icon={icons.projects} />}
            second="Project"
            onPress={() => open({ kind: "project", id: project.id })}
            testID={`search-project-${project.id}`}
          />
        )}
      />
      <SearchGroup
        title="Chats"
        part={groups.chats}
        row={(chat) => (
          <ListRow
            key={chat.id}
            title={chatName(chat.id, chat.title)}
            lead={<IconBox icon={icons.chat} />}
            second={[chatWords(chat.kind), chat.joined ? "" : "Not joined", chat.archived ? "Archived" : ""]
              .filter(Boolean)
              .join(", ")}
            onPress={() => open({ kind: "chat", id: chat.id })}
            testID={`search-chat-${chat.id}`}
          />
        )}
      />
      <SearchGroup
        title="Messages"
        part={groups.messages}
        row={(message) => (
          <ListRow
            key={message.id}
            title={chatName(message.conversationId, message.room?.title)}
            lead={<IconBox icon={icons.message} />}
            second={<MessageWords message={message} query={query} people={people} />}
            onPress={() => open({ kind: "chat", id: message.conversationId }, { messageId: message.id })}
            testID={`search-message-${message.id}`}
          />
        )}
      />
      {offline && !problem ? (
        <View style={styles.notice}>
          <Notice icon={icons.offline} text="People, chats and messages need internet." />
        </View>
      ) : null}
      {nothingFound ? (
        <ScreenState icon={icons.search} title="Nothing found" detail="Try another name or code." />
      ) : firstWait ? (
        <Loading label="Searching" />
      ) : null}
    </>
  );

  const start = (
    <>
      {opened.length ? (
        <>
          <Line>Opened recently</Line>
          {opened.map((row) => (
            <ListRow
              key={row.kind + row.id}
              title={row.title}
              lead={<OpenedMark row={row} />}
              second={row.second}
              onPress={() => open(row, { occurrence: row.occurrence })}
              testID={`search-opened-${row.kind}-${row.id}`}
            />
          ))}
        </>
      ) : null}
      {lastWords.length ? (
        <>
          <Line>Last searches</Line>
          {lastWords.map((words) => (
            <ListRow
              key={words}
              title={words}
              lead={<IconBox icon={icons.history} />}
              spokenLabel={`Search again: ${words}`}
              onPress={() => search.setText(words)}
            />
          ))}
        </>
      ) : null}
      {opened.length || lastWords.length ? null : (
        <ScreenState icon={icons.search} title={PLACEHOLDER} detail="What you open will show here." />
      )}
      <Text style={styles.example}>For messages you can also type from:name, in:chat or has:file.</Text>
    </>
  );

  return (
    <>
      {focused ? <StatusBar style="light" /> : null}
      <Screen
        topBar={<SearchBar value={search.text} onChange={search.setText} onSubmit={keepWords} company={company} />}
        offlineAware={connection.strip ?? false}
        aboveTabs={pageOf("/search").bar}
        testID="search-page"
      >
        {data.ready ? (
          query ? results : start
        ) : offline ? (
          <NeedsInternet
            title="Search needs internet"
            reason={connection.strip?.server ? "accessUnknown" : "nothingSaved"}
            onRetry={() => void connection.retry()}
          />
        ) : w.accessFailure ? (
          <AccessFailed failure={w.accessFailure} onRetry={() => void connection.retry()} />
        ) : (
          <Loading label="Checking your access" />
        )}
      </Screen>
    </>
  );
}

type SearchBarProps = { value: string; onChange: (value: string) => void; onSubmit: () => void; company: string };

/** The top bar of this page holds the field in place of a title. */
function SearchBar({ value, onChange, onSubmit, company }: SearchBarProps) {
  const { top } = useSafeAreaInsets();
  const history = router.canGoBack();
  const home = useCallback(() => router.dismissTo({ pathname: "/(tabs)/home", params: { company } }), [company]);
  const back = () => (history ? router.back() : home());
  // Opened by a link: the Android back key goes to Home too, and does not close the app
  useFocusEffect(
    useCallback(() => {
      if (history) return;
      const listener = BackHandler.addEventListener("hardwareBackPress", () => {
        home();
        return true;
      });
      return () => listener.remove();
    }, [history, home]),
  );
  return (
    <View style={[styles.bar, { paddingTop: top }]}>
      <View accessible accessibilityRole="header" accessibilityLabel="Search" style={styles.heading} />
      <IconButton icon={icons.back} label={history ? "Back" : "Back to Home"} onPress={back} back />
      <View style={styles.field}>
        <SearchField
          onBar
          label="Search this company"
          placeholder={PLACEHOLDER}
          value={value}
          onChange={onChange}
          onSubmit={onSubmit}
        />
      </View>
    </View>
  );
}

/** The small grey title of a list. live: the number of hits is read out when it changes. */
function Line({ children, live = false }: { children: string; live?: boolean }) {
  useEffect(() => {
    // iOS has no live region
    if (live && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(children);
  }, [live, children]);
  return (
    <Text
      accessibilityRole={live ? undefined : "header"}
      accessibilityLiveRegion={live ? "polite" : "none"}
      style={styles.line}
    >
      {children}
    </Text>
  );
}

function PersonMark({ person }: { person: Pick<PhonePerson, "id" | "name"> }) {
  return <Avatar person={person} size={size.iconBox} decorative />;
}

function OpenedMark({ row }: { row: OpenedRow }) {
  if (row.kind === "person") return <PersonMark person={{ id: row.id, name: row.title }} />;
  return <IconBox icon={ICON[row.kind]} />;
}

type MessageWordsProps = { message: FoundMessage; query: string; people: readonly PhonePerson[] };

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
    <Text style={[styles.second, styles.words]}>
      {sender ? `${sender}: ` : ""}
      {clippedStart ? "… " : ""}
      {segments.length
        ? segments.map((part, i) =>
            part.match ? (
              <Text key={i} style={styles.hit}>
                {part.text}
              </Text>
            ) : (
              part.text
            ))
        : "File"}
      {clippedEnd ? " …" : ""}
    </Text>
  );
}

const styles = StyleSheet.create({
  heading: { position: "absolute", width: border.line, height: border.line }, // only spoken
  bar: {
    backgroundColor: color.bar,
    paddingLeft: space.xxs,
    paddingRight: space.near,
    paddingBottom: size.topBarBottomMain, // 8 in the design
    flexDirection: "row",
    alignItems: "center",
  },
  field: { flex: 1, minWidth: 0 },
  line: {
    ...text.label,
    color: color.sub,
    paddingTop: space.wide,
    paddingHorizontal: space.lg,
    paddingBottom: space.near,
  },
  notice: { paddingHorizontal: space.lg, paddingVertical: space.md },
  second: { ...text.meta, color: color.sub },
  words: { flexShrink: 1 },
  hit: { ...text.metaStrong, color: color.ink },
  example: { ...text.meta, color: color.sub, padding: space.lg },
});
