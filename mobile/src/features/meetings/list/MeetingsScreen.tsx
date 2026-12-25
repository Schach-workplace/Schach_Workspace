// M9-T07: the page Meetings: Coming up and Past, Join at the right time, and the answer in the row.
import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, View, type ListRenderItemInfo } from "react-native";
import type { MeetingResponse } from "../../../../../shared/communication/meetings";
import { Button } from "../../../ui/Button";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { FloatingButton, useFloatingSpace } from "../../../ui/FloatingButton";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { dayLabel } from "../../../ui/MonthGrid";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { SearchField } from "../../../ui/SearchField";
import { SectionTitle } from "../../../ui/SectionTitle";
import { Sheet } from "../../../ui/Sheet";
import { color, space } from "../../../ui/theme";
import { companyDate } from "../../../workDates";
import { useClock } from "../../home/useClock";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useMeetingActions } from "../useMeetingActions";
import {
  groupMeetings,
  matchesSearch,
  meetingFacts,
  type ListMeeting,
  type MeetingContext,
  type MeetingFacts,
  type MeetingSide,
} from "./groupMeetings";
import { MeetingRow } from "./MeetingRow";
import { useMeetingList } from "./useMeetingList";
import { useOnReturn } from "./useOnReturn";

/** The server gives the recordings of the whole company only to these. */
export const seesAllRecordings = (role: string | undefined) => ["founder", "ceo", "admin"].includes(role ?? "");

export function MeetingsScreen() {
  const w = useWorkspace();
  // Another company, person or right starts the page again
  return <MeetingsPage key={`${w.company}:${w.session?.user.id}:${w.policyEpoch}`} />;
}

function MeetingsPage() {
  const w = useWorkspace();
  const { company } = w;
  const [side, setSide] = useState<MeetingSide>("next");
  const [search, setSearch] = useState<string | null>(null); // null: the field is closed
  const canCreate = !!w.foreground && !!w.work && w.work.me.role !== "viewer";
  const newMeeting = () => router.push({ pathname: "/meeting/new", params: { company } });

  return (
    <PageFrame
      page="/meetings"
      title="Meetings"
      offlineTitle="Meetings need internet"
      scroll={false}
      actions={[
        {
          icon: search === null ? icons.search : icons.close,
          label: search === null ? "Search" : "Close search",
          onPress: () => setSearch(search === null ? "" : null),
          testID: "meetings-search",
        },
        {
          icon: icons.calendar,
          label: "Calendar",
          onPress: () => router.push({ pathname: "/calendar", params: { company } }),
          testID: "meetings-calendar",
        },
      ]}
      floating={
        canCreate ? (
          <FloatingButton
            main={{ label: "New meeting", icon: icons.newMeeting, onPress: newMeeting, testID: "meetings-new" }}
            second={{
              label: "Start now",
              icon: icons.call,
              onPress: () => router.push({ pathname: "/meeting/new", params: { company, when: "now" } }),
              testID: "meetings-start",
            }}
          />
        ) : undefined
      }
    >
      <MeetingList
        key={side}
        side={side}
        onSide={setSide}
        search={search}
        onSearch={setSearch}
        onNew={canCreate ? newMeeting : undefined}
      />
    </PageFrame>
  );
}

type Entry =
  | { key: string; title: string }
  | { key: string; meeting: ListMeeting; facts: MeetingFacts; first: boolean };
const keyOf = (entry: Entry) => entry.key;

const SAID: Record<MeetingResponse, string> = {
  accepted: "You said yes",
  tentative: "You said maybe",
  declined: "You said no",
  needs_action: "Answer saved",
};

type MeetingListProps = {
  side: MeetingSide;
  onSide: (side: MeetingSide) => void;
  search: string | null;
  onSearch: (search: string) => void;
  onNew?: () => void; // not for a viewer
};

function MeetingList({ side, onSide, search, onSearch, onNew }: MeetingListProps) {
  const underButton = { paddingBottom: useFloatingSpace(2) };
  const w = useWorkspace();
  const { company, work, conversations } = w;
  const me = w.session?.user.id ?? "";
  const clock = useClock(w.foreground);
  const now = clock.getTime();
  const list = useMeetingList(side, clock);
  const say = useMessage();
  const actions = useMeetingActions({ company, userId: me, onSettled: () => void list.reload() });
  const [asking, setAsking] = useState<{ meeting: ListMeeting; answer: MeetingResponse } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  if (list.refused && asking) setAsking(null);
  useOnReturn(() => void list.reload());

  // --- Answer ---------------------------------------------------------------------------------------------
  const again = useRef<(() => void) | null>(null);
  async function send(meeting: ListMeeting, answer: MeetingResponse, allDates: boolean) {
    again.current = () => void send(meeting, answer, allDates);
    if (await actions.answer(meeting, answer, allDates)) say({ kind: "done", title: SAID[answer], detail: meeting.title });
  }
  const { problem } = actions;
  useEffect(() => {
    if (!problem) return;
    say(
      problem.refresh
        ? { kind: "failed", title: "The meeting was changed", detail: "The list is loaded again. Look at it, then answer again." }
        : {
            kind: "failed",
            title: "Answer not saved",
            detail: problem.text,
            action: { label: "Try again", onPress: () => again.current?.() },
          },
    );
  }, [problem, say]);
  const choose = (meeting: ListMeeting, answer: MeetingResponse) =>
    meeting.recurring ? setAsking({ meeting, answer }) : void send(meeting, answer, false);
  const answerFor = (allDates: boolean) => {
    if (!asking) return;
    setAsking(null);
    void send(asking.meeting, asking.answer, allDates);
  };

  // --- Other pages ----------------------------------------------------------------------------------------
  const openMeeting = ({ id, meetingId }: ListMeeting, panel?: "join" | "link") =>
    router.push({ pathname: "/meeting/[id]", params: { company, id: meetingId, occurrence: id, ...(panel ? { panel } : {}) } });
  const openChat = (id: string) => {
    // The chat page shows only the selected chat
    w.select(id);
    router.push({ pathname: "/chat/[id]", params: { id, company } });
  };

  // --- Rows -----------------------------------------------------------------------------------------------
  const { rows, zone } = list;
  const words = search ?? "";
  const people = work?.people;
  const entries = useMemo<Entry[]>(() => {
    const names = new Map(people?.map(({ id, name }) => [id, name]));
    const chats = new Map(conversations?.map((chat) => [chat.id, chat]));
    const context: MeetingContext = { zone, now, me, personName: (id) => names.get(id), chatOf: (id) => chats.get(id) };
    const found = rows.filter((o) => matchesSearch(o, words, context));
    return groupMeetings(found, side, { zone, now }).flatMap((group): Entry[] => [
      { key: group.key, title: group.title },
      ...group.rows.map((meeting, i) => ({
        key: meeting.id,
        meeting,
        facts: meetingFacts(meeting, group.near, context),
        first: i === 0,
      })),
    ]);
  }, [rows, words, side, zone, now, me, people, conversations]);

  const renderItem = ({ item }: ListRenderItemInfo<Entry>) => {
    if (!("meeting" in item)) return <SectionTitle title={item.title} />;
    const { meeting, facts, first } = item;
    // A past call between two has its recap on the page of the meeting
    const opensChat = facts.oneToOne && side === "next";
    return (
      <MeetingRow
        meeting={meeting}
        facts={facts}
        first={first}
        opensChat={opensChat}
        sending={answerOf(actions.busy, meeting.id)}
        onOpen={() => (opensChat ? openChat(meeting.conversationId) : openMeeting(meeting))}
        onJoin={() => openMeeting(meeting, "join")}
        onShare={meeting.canManage ? () => openMeeting(meeting, "link") : undefined}
        onAnswer={(answer) => choose(meeting, answer)}
      />
    );
  };

  async function pull() {
    setRefreshing(true);
    await list.reload();
    setRefreshing(false);
  }

  const past = side === "past";
  const moreLabel = past ? "Show earlier meetings" : "Show later meetings";
  const searchedDays = `${dayLabel(list.from)} to ${dayLabel(list.to)}`;
  const head = (
    <View>
      <View style={styles.head}>
        <ChoiceSwitch<MeetingSide>
          label="Which meetings"
          value={side}
          onChange={onSide}
          options={[
            { value: "next", label: "Coming up" },
            { value: "past", label: "Past" },
          ]}
        />
        {search === null ? null : <SearchField label="Find a meeting" value={search} onChange={onSearch} autoFocus />}
        {list.loaded && list.error ? (
          <Notice
            kind="red"
            text="The meetings could not be updated. You see the ones that were loaded before."
            action={{ label: "Try again", onPress: () => void list.retry() }}
          />
        ) : list.incomplete ? (
          <Notice
            kind="red"
            text="Some meetings could not be loaded."
            action={{ label: "Try again", onPress: () => void list.reload() }}
          />
        ) : null}
      </View>
      {past && seesAllRecordings(work?.me.role) ? (
        <View style={styles.recordings}>
          <ListRow
            first
            testID="meetings-recordings"
            lead={<IconBox icon={icons.record} />}
            title="Company recordings"
            second="All recorded calls and meetings"
            onPress={() => router.push({ pathname: "/meetings", params: { company, view: "recordings" } })}
          />
        </View>
      ) : null}
    </View>
  );

  const nothing = !list.loaded ? (
    list.loading ? (
      <Loading label="Loading your meetings" />
    ) : list.refused ? (
      <ScreenState icon={icons.lock} title="You cannot see meetings here" detail={list.error} />
    ) : (
      <ScreenState
        icon={icons.failed}
        title="We could not load your meetings"
        detail="Check your internet, then try again."
        action={{ label: "Try again", icon: icons.retry, onPress: () => void list.retry() }}
      />
    )
  ) : list.moreState === "loading" ? (
    <Loading label={past ? "Loading earlier meetings" : "Loading later meetings"} />
  ) : words.trim() ? (
    <ScreenState
      icon={icons.search}
      title="No meeting found"
      detail={`We searched ${searchedDays}.`}
      action={{ label: past ? "Search earlier" : "Search later", icon: icons.search, onPress: () => void list.loadMore() }}
    />
  ) : past ? (
    <ScreenState
      icon={icons.meetings}
      title="No past meetings"
      detail={`There was none from ${searchedDays}.`}
      action={{ label: "Show earlier", icon: icons.history, onPress: () => void list.loadMore() }}
    />
  ) : (
    <ScreenState
      icon={icons.meetings}
      title="No meetings planned"
      detail={onNew ? "Plan one, and the people you invite see it here too." : "Meetings that you are invited to stand here."}
      action={onNew ? { label: "New meeting", icon: icons.newMeeting, onPress: onNew } : undefined}
      secondAction={{ label: "Show later", icon: icons.calendar, onPress: () => void list.loadMore() }}
    />
  );

  return (
    <>
      <FlatList
        testID="meeting-list"
        data={entries}
        keyExtractor={keyOf}
        renderItem={renderItem}
        initialNumToRender={12}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.list, onNew && underButton]}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void pull()} tintColor={color.sub} colors={[color.ink]} />
        }
        ListHeaderComponent={head}
        ListEmptyComponent={nothing}
        ListFooterComponent={
          list.loaded ? (
            <View style={styles.foot}>
              {list.moreState === "failed" ? (
                <Notice
                  kind="red"
                  text={past ? "Earlier meetings could not be loaded." : "Later meetings could not be loaded."}
                  action={{ label: "Try again", onPress: () => void list.loadMore() }}
                />
              ) : entries.length ? (
                <Button
                  label={moreLabel}
                  busy={list.moreState === "loading"}
                  busyLabel="Loading…"
                  onPress={() => void list.loadMore()}
                  style={styles.more}
                  testID="meetings-more"
                />
              ) : null}
            </View>
          ) : undefined
        }
      />
      <Sheet open={!!asking} title="Which dates?" onClose={() => setAsking(null)}>
        <MenuRow
          icon={icons.date}
          label="Only this date"
          detail={asking ? dayLabel(startDay(asking.meeting, zone)) : undefined}
          onPress={() => answerFor(false)}
          testID="meeting-answer-one"
        />
        <MenuRow
          icon={icons.repeat}
          label="All dates"
          detail="Every date of this meeting"
          onPress={() => answerFor(true)}
          testID="meeting-answer-all"
        />
      </Sheet>
    </>
  );
}

const startDay = (o: ListMeeting, zone: string) => o.viewerLocalStart?.slice(0, 10) || companyDate(new Date(o.startAt), zone);

/** useMeetingActions names a running answer by the date and the answer. */
function answerOf(busy: string, id: string): MeetingResponse | null {
  const answers: MeetingResponse[] = ["accepted", "tentative", "declined"];
  return answers.find((answer) => busy === id + answer) ?? null;
}

const styles = StyleSheet.create({
  list: { flexGrow: 1 }, // an empty state can stand in the middle
  head: { paddingTop: space.wide, paddingHorizontal: space.lg, gap: space.near },
  recordings: { paddingTop: space.wide },
  foot: { padding: space.lg },
  more: { alignSelf: "center" },
});
