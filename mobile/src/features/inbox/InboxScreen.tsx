// M5-T01.3: the tab Inbox. First what waits for an answer, then what is new. One virtual list.
import { useIsFocused } from "expo-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, View, type ListRenderItemInfo } from "react-native";
import { badgeText } from "../../../../shared/communication/notifications";
import { client } from "../../client";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { TextButton } from "../../ui/TextButton";
import { color, space } from "../../ui/theme";
import type { Invitation } from "../auth/useMyInvitations";
import { HOME_ZONE, homeSource } from "../home/homeParts";
import { useClock } from "../home/useClock";
import { notSentMessage } from "../shell/keepForm";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { leftWords, untilWords, type InboxRow as Row, type InboxView } from "./inboxModel";
import { InboxRow } from "./InboxRow";
import { InvitationSheet } from "./InvitationSheet";
import { PauseAlertsSheet } from "./PauseAlertsSheet";
import { useInbox, type Inbox, type InboxPart } from "./useInbox";

export type InboxScreenProps = {
  onOpenTools: () => void; // Later, Hand over and Remove: the old page, until M5-T02 has their sheet
};

// Another company, person or right: the choices of before go away, and the sheets close
export function InboxScreen({ onOpenTools }: InboxScreenProps) {
  const w = useWorkspace();
  return <InboxPage key={`${w.company}:${w.session?.user.id}:${w.policyEpoch}`} onOpenTools={onOpenTools} />;
}

type Entry =
  | { key: string; title: string; tight: boolean }
  | { key: string; row: Row; first: boolean }
  | { key: string; broken: InboxPart };
const keyOf = (entry: Entry) => entry.key;

const BROKEN: Record<InboxPart, string> = {
  items: "Work that needs your answer could not be loaded.",
  invitations: "Invitations to a company could not be loaded.",
  updates: "Updates about your work could not be loaded.",
  chat: "Updates from chats and calls could not be loaded.",
  done: "Finished work could not be loaded.",
};

/** The parts in their order. An empty part has no title. */
function entriesOf({ rows, broken }: Pick<Inbox, "rows" | "broken">): Entry[] {
  const parts: { title: string; rows: readonly Row[]; broken: InboxPart[] }[] = [
    { title: "Needs your answer", rows: rows.answer, broken: ["invitations", "items"] },
    { title: "Updates", rows: rows.updates, broken: ["updates", "chat"] },
    { title: "Later", rows: rows.later, broken: [] },
    { title: "Done", rows: rows.done, broken: ["done"] },
  ];
  const entries: Entry[] = [];
  for (const part of parts) {
    const missing = part.broken.filter((one) => broken.includes(one));
    if (!part.rows.length && !missing.length) continue;
    entries.push(
      { key: `title:${part.title}`, title: part.title, tight: !entries.length },
      ...missing.map((one) => ({ key: `broken:${one}`, broken: one })),
      ...part.rows.map((row, i) => ({ key: row.key, row, first: !i })),
    );
  }
  return entries;
}

function InboxPage({ onOpenTools }: InboxScreenProps) {
  const w = useWorkspace();
  const visible = useIsFocused() && w.appActive;
  const now = useClock(visible);
  const [view, setView] = useState<InboxView>("unread");
  const inbox = useInbox(view, visible, now);
  const { live, status, rows, number, pause } = inbox;
  const say = useMessage();
  const [pausing, setPausing] = useState(false);
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const zone = homeSource(w)?.zone ?? HOME_ZONE;
  const paused = !!pause?.active && !(Date.parse(pause.until ?? "") <= now.getTime());
  const needsInternet = { kind: "failed", title: "This needs internet", detail: "Nothing was changed." } as const;

  async function refresh() {
    const generation = client.generation;
    setRefreshing(true);
    try {
      await inbox.reload();
    } catch (error) {
      if (alive.current && generation === client.generation)
        say(notSentMessage(error, { title: "Inbox not updated", tryAgain: () => void refresh() }));
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }

  const marking = useRef(false);
  // "Try again" is pressed later, when the internet is back: then the newest state counts
  const latest = useRef(async () => {});
  async function markAll() {
    if (marking.current) return;
    marking.current = true;
    const left = leftWords(rows);
    const action = { label: "Try again", onPress: () => void latest.current() };
    try {
      const result = await inbox.markAll();
      if (!alive.current) return;
      if (result === "read") say({ kind: "done", title: "Updates are read", detail: left });
      else if (result === "offline") say({ ...needsInternet, action });
      else if (result === "some")
        say({ kind: "failed", title: "Some updates are still unread", detail: "Try again in a moment.", action });
      else say({ kind: "failed", title: "Updates not marked as read", detail: "Nothing was changed.", action });
    } finally {
      marking.current = false;
    }
  }
  useLayoutEffect(() => {
    latest.current = markAll;
  });

  async function retry(part: InboxPart) {
    const worked = await inbox.retry(part);
    if (!worked && alive.current) say({ kind: "failed", title: BROKEN[part].slice(0, -1), detail: "Try again in a moment." });
  }

  const openRow = (row: Row) => {
    if (row.invitation) setInvitation(inbox.invitations.find(({ id }) => id === row.invitation) ?? null);
    else inbox.open(row);
  };

  const entries = status === "ready" ? entriesOf(inbox) : [];
  const renderItem = ({ item }: ListRenderItemInfo<Entry>) => {
    if ("row" in item) return <InboxRow row={item.row} view={view} first={item.first} onOpen={openRow} />;
    if ("title" in item) return <SectionTitle title={item.title} tight={item.tight} />;
    return (
      <View style={styles.notice}>
        <Notice
          kind="red"
          text={BROKEN[item.broken]}
          action={{ label: "Try again", spokenLabel: `Try again. ${BROKEN[item.broken]}`, onPress: () => void retry(item.broken) }}
        />
      </View>
    );
  };
  const atEnd = () => {
    // After a failure only "Try again" asks, or the list would ask without an end
    if (inbox.older === "") inbox.loadOlder();
  };

  function empty() {
    if (status === "loading") return <Loading label="Loading your Inbox" />;
    if (status === "failed")
      return (
        <ScreenState
          icon={icons.failed}
          title="We could not load your Inbox"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: inbox.retryAll }}
        />
      );
    if (status === "refused")
      return (
        <ScreenState
          icon={icons.notAllowed}
          title="You cannot open the Inbox"
          detail="Your access may have changed. Try again, or ask the person who manages the company."
          action={{ label: "Try again", icon: icons.retry, onPress: inbox.retryAll }}
        />
      );
    if (!live)
      return (
        <ScreenState
          icon={icons.offline}
          title="Not everything is saved here"
          detail="No task that waits for you is saved on this phone. The rest of the Inbox needs internet."
        />
      );
    return <ScreenState icon={icons.inbox} title="Nothing waits for you" detail="New work and updates stand here." />;
  }

  const hasItems = [...rows.answer, ...rows.updates, ...rows.later].some(({ key }) => key.startsWith("item:"));

  return (
    <PageFrame page="/inbox" title="Inbox" saved="inbox" offlineTitle="Inbox needs internet" scroll={false}>
      <FlatList
        testID="inbox-list"
        data={entries}
        keyExtractor={keyOf}
        renderItem={renderItem}
        initialNumToRender={12}
        contentContainerStyle={styles.list}
        onEndReached={inbox.more ? atEnd : undefined}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={color.sub}
            colors={[color.ink]}
          />
        }
        ListHeaderComponent={
          status === "refused" ? undefined : (
            <>
              <View style={styles.switch}>
                <ChoiceSwitch<InboxView>
                  label="What to show"
                  value={view}
                  onChange={setView}
                  options={[
                    { value: "unread", label: number ? `Unread ${badgeText(number)}` : "Unread" },
                    { value: "all", label: "All" },
                  ]}
                />
              </View>
              <View style={styles.links}>
                <TextButton
                  small
                  label="Mark all read"
                  icon={icons.delivered}
                  onPress={() => void markAll()}
                  testID="inbox-mark-all"
                />
                <TextButton
                  small
                  label={
                    !paused
                      ? "Pause alerts"
                      : pause?.until
                        ? `Alerts paused until ${untilWords(pause.until, { zone, now })}`
                        : "Alerts are paused"
                  }
                  icon={icons.pauseAlerts}
                  onPress={() => (live ? setPausing(true) : say(needsInternet))}
                  testID="inbox-pause"
                />
              </View>
            </>
          )
        }
        ListEmptyComponent={empty()}
        ListFooterComponent={
          status === "ready" && entries.length ? (
            <>
              {inbox.older === "loading" ? <Loading label="Loading older updates" /> : null}
              {inbox.older === "failed" ? (
                <View style={styles.notice}>
                  <Notice
                    kind="red"
                    text="Older updates could not be loaded."
                    action={{ label: "Try again", spokenLabel: "Load older updates again", onPress: inbox.loadOlder }}
                  />
                </View>
              ) : null}
              {!live ? (
                <View style={styles.notice}>
                  <Notice
                    text={
                      inbox.savedWithoutUpdates
                        ? "Expenses and updates are not saved on this phone. They need internet."
                        : "Expenses, updates from chats and older updates are not saved on this phone. They need internet."
                    }
                  />
                </View>
              ) : null}
              {live && hasItems ? (
                <TextButton
                  small
                  label="Later, hand over or remove"
                  icon={icons.moreActions}
                  onPress={onOpenTools}
                  style={styles.tools}
                  testID="inbox-tools"
                />
              ) : null}
            </>
          ) : undefined
        }
      />
      <PauseAlertsSheet
        open={pausing && live}
        onClose={() => setPausing(false)}
        company={w.company}
        paused={paused}
        onChanged={() => inbox.readAgain("chat")}
      />
      {invitation && live ? (
        <InvitationSheet
          key={invitation.id}
          invitation={invitation}
          until={untilWords(invitation.expiresAt, { zone, now })}
          onClose={() => setInvitation(null)}
          onAnswered={() => {
            setInvitation(null);
            void inbox.readAgain("invitations");
          }}
        />
      ) : null}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  list: { flexGrow: 1, paddingBottom: space.lg }, // an empty state can stand in the middle
  switch: { paddingTop: space.wide, paddingHorizontal: space.lg },
  links: {
    paddingTop: space.xs,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: space.xl + space.xxs, // 22 in the design
  },
  notice: { paddingVertical: space.sm, paddingHorizontal: space.lg },
  tools: { alignSelf: "flex-start", marginTop: space.md, marginHorizontal: space.lg },
});
