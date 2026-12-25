// M11-T25.2 and .3: Team requests. "For us" is work that another team asks for, "From us" is what this person asked for.
// M11-T26.2: "From chat" is what somebody made out of a chat message. It stands here only when there is something.
import { router } from "expo-router";
import { useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { ChoiceSwitch } from "../../ui/ChoiceSwitch";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { FloatingButton, useFloatingSpace } from "../../ui/FloatingButton";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { useMessage } from "../../ui/Message";
import { ReasonSheet } from "../../ui/ReasonSheet";
import { ScreenState } from "../../ui/ScreenState";
import { color, space, text } from "../../ui/theme";
import { firstName, HOME_ZONE } from "../home/homeParts";
import { keptForms } from "../shell/keepForm";
import { spokenMessage } from "../shell/messages";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { ChatRequestsList } from "./ChatRequestsList";
import { RequestRow, whoAsks, type RequestAction } from "./RequestRow";
import type { Timeline } from "./requestTimeline";
import { RequestTimelineSheet, timelineForm } from "./RequestTimelineSheet";
import { useChatRequests } from "./useChatRequests";
import { mayAnswer, useWorkRequests, type RequestPerson, type RequestResult, type WorkRequest } from "./useWorkRequests";

export type RequestsView = "for" | "from" | "chat";
export type RequestsScreenProps = {
  start?: RequestsView;
};

// Another company, person or right: open rows and sheets of before go away
export function RequestsScreen(props: RequestsScreenProps) {
  const w = useWorkspace();
  return <RequestsPage key={`${w.company}:${w.session?.user.id}:${w.policyEpoch}`} {...props} />;
}

/** The name of the typed reason in the list of unsaved forms. */
const declineForm = (company: string, id: string) => `requests/decline:${company}:${id}`;
const keyOf = ({ id }: WorkRequest) => id;

function RequestsPage({ start }: RequestsScreenProps) {
  const underButton = { paddingBottom: useFloatingSpace() };
  const w = useWorkspace();
  const { company } = w;
  const requests = useWorkRequests();
  const { status, busy, sent } = requests;
  const chat = useChatRequests();
  const say = useMessage();
  const [chosen, setChosen] = useState(start);
  const [opened, setOpened] = useState("");
  // The form over this page sent a request: it stands in "From us"
  const [shownSent, setShownSent] = useState(sent);
  if (shownSent !== sent) {
    setShownSent(sent);
    setChosen("from");
  }
  // It stays while the list is read again
  const [hasChat, setHasChat] = useState(start === "chat");
  const nowChat = start === "chat" || chat.rows.length > 0;
  if (chat.status !== "loading" && chat.status !== "failed" && nowChat !== hasChat) setHasChat(nowChat);
  // Closing keeps the request and its people, so that the words do not change while the sheet goes down
  const [sheet, setSheet] = useState<{
    action: RequestAction;
    request: WorkRequest;
    people: RequestPerson[];
    open: boolean;
  } | null>(null);
  const [error, setError] = useState("");
  const [now] = useState(() => new Date());

  const zone = w.work?.company.timezone || HOME_ZONE;
  const hasTeam = requests.hasTeam && status !== "refused";
  const lists: { value: RequestsView; label: string }[] = [
    ...(hasTeam ? [{ value: "for" as const, label: "For us" }] : []),
    { value: "from", label: "From us" },
    ...(hasChat ? [{ value: "chat" as const, label: "From chat" }] : []),
  ];
  const view = lists.find(({ value }) => value === chosen)?.value ?? lists[0].value;
  const rows = view === "for" ? requests.forUs : requests.fromUs;
  const canAsk = status === "ready" && !!w.work && w.work.me.role !== "viewer";
  const onAsk = () => router.push({ pathname: "/team-requests", params: { company, view: "new" } });
  function reload() {
    requests.reload();
    chat.reload();
  }

  const request = sheet?.request;
  // Only while the server still says the same: another version was answered or changed by somebody else
  const same = (one: WorkRequest) => one.id === request?.id && one.version === request.version;
  const isOpen = (action: RequestAction) =>
    !!sheet?.open &&
    sheet.action === action &&
    (action === "withdraw"
      ? requests.fromUs.some((one) => same(one) && one.state === "open")
      : requests.forUs.some((one) => same(one) && mayAnswer(one)));
  const close = () => setSheet((last) => last && { ...last, open: false });

  function ask(action: RequestAction, about: WorkRequest) {
    setError("");
    setSheet({ action, request: about, people: requests.peopleOf(about.departmentId), open: true });
  }

  /** true: the server did it. Everything that did not work is told here. */
  function worked(result: RequestResult): boolean {
    if (result.kind === "nothing") return false;
    if (result.kind === "failed") {
      setError(spokenMessage(result.message)); // the sheet stays open with the typed words
      return false;
    }
    close();
    if (result.kind === "answered")
      say({ kind: "info", title: "Somebody already answered this request", detail: "The list is new now." });
    else if (result.kind === "gone") say({ kind: "failed", title: "This request is not available any more" });
    return result.kind === "done";
  }

  async function accept(timeline: Timeline) {
    if (!sheet || !request) return;
    setError("");
    const person = sheet.people.find(({ id }) => id === timeline.personId)?.name;
    const result = await requests.accept(request, timeline);
    if (result.kind !== "nothing" && result.kind !== "failed") keptForms.drop(timelineForm(company, request.id));
    if (!worked(result)) return;
    setOpened(request.id); // its facts have the link to the new task
    say({ kind: "done", title: "Request accepted", detail: person ? `${person} has a new task.` : undefined });
  }

  async function decline(reason: string) {
    if (!request) return;
    setError("");
    const result = await requests.decline(request, reason);
    if (result.kind !== "nothing" && result.kind !== "failed") keptForms.drop(declineForm(company, request.id));
    if (worked(result))
      say({
        kind: "refused",
        title: "Request declined",
        detail: `${firstName(request.requestedByName) || "The person who asked"} can see your reason.`,
      });
  }

  async function withdraw() {
    if (!request) return;
    setError("");
    if (worked(await requests.withdraw(request))) say({ kind: "done", title: "Request withdrawn" });
  }

  const askButton = { label: "Ask a team", icon: icons.add, onPress: onAsk };

  function empty() {
    if (status === "loading") return <Loading label="Loading team requests" />;
    if (status === "refused")
      return (
        <ScreenState
          icon={icons.notAllowed}
          title="You cannot open Team requests"
          detail="Your access may have changed. Ask the person who manages the company."
        />
      );
    if (status === "failed")
      return (
        <ScreenState
          icon={icons.failed}
          title="We could not load the requests"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: reload }}
        />
      );
    if (view === "for")
      return (
        <ScreenState
          icon={icons.requests}
          title="Nothing is waiting for your team"
          detail="Work that another team asks for stands here."
        />
      );
    return (
      <ScreenState
        icon={icons.requests}
        title="No requests from you yet"
        detail={canAsk ? "Ask another team for work. Their answer stands here." : "Work that you ask for stands here."}
        action={canAsk ? askButton : undefined}
      />
    );
  }

  const header =
    lists.length > 1 ? (
      <View style={styles.switch}>
        <ChoiceSwitch<RequestsView> label="Which requests" value={view} onChange={setChosen} options={lists} />
      </View>
    ) : undefined;

  return (
    <PageFrame
      page="/team-requests"
      title="Team requests"
      subtitle="Work asked from another team"
      offlineTitle="Team requests need internet"
      scroll={false}
      floating={canAsk ? <FloatingButton main={{ ...askButton, testID: "requests-ask" }} /> : undefined}
    >
      {view === "chat" ? (
        <ChatRequestsList
          chat={chat}
          header={header}
          room={canAsk ? underButton.paddingBottom : 0}
          zone={zone}
          now={now}
          nameOf={(id) => w.work?.people.find((person) => person.id === id)?.name}
          onOpen={(id) => router.push({ pathname: "/intake/[id]", params: { company, id } })}
        />
      ) : (
        <FlatList
          testID="requests-list"
          data={rows}
          keyExtractor={keyOf}
          initialNumToRender={12}
          renderItem={({ item, index }) => (
            <RequestRow
              request={item}
              first={index === 0}
              own={view === "from"}
              open={opened === item.id}
              zone={zone}
              now={now}
              onToggle={(id) => setOpened(opened === id ? "" : id)}
              onAction={ask}
              onOpenTask={(id) => router.push({ pathname: "/task/[id]", params: { company, id } })}
            />
          )}
          contentContainerStyle={[styles.list, canAsk && underButton]}
          refreshControl={
            // The list itself says that it loads
            <RefreshControl refreshing={false} onRefresh={reload} tintColor={color.sub} colors={[color.ink]} />
          }
          ListHeaderComponent={header}
          ListEmptyComponent={empty()}
        />
      )}
      {request && sheet?.action === "accept" ? (
        <RequestTimelineSheet
          key={request.id}
          open={isOpen("accept")}
          request={request}
          people={sheet.people}
          form={timelineForm(company, request.id)}
          zone={zone}
          now={now}
          busy={busy}
          error={error}
          onAccept={(timeline) => void accept(timeline)}
          onClose={close}
        />
      ) : null}
      <ReasonSheet
        open={isOpen("decline")}
        title="Decline this request?"
        label={`Tell ${firstName(request?.requestedByName ?? "") || "the person"} why`}
        help="The person who asked reads your reason."
        maxLength={1000}
        confirmLabel="Decline request"
        confirmIcon={icons.close}
        busy={busy}
        busyLabel="Declining…"
        error={error}
        draft={request ? keptForms.read<string>(declineForm(company, request.id)) : undefined}
        onDraft={(words) => {
          if (!request) return;
          const form = declineForm(company, request.id);
          if (words.trim()) keptForms.keep(form, words);
          else keptForms.drop(form);
        }}
        onConfirm={(reason) => void decline(reason)}
        onClose={close}
      >
        {request ? <About request={request} /> : null}
      </ReasonSheet>
      <ConfirmSheet
        open={isOpen("withdraw")}
        title="Withdraw this request?"
        detail="The other team cannot plan it any more."
        confirmLabel="Withdraw request"
        confirmIcon={icons.undo}
        danger
        final
        busy={busy}
        busyLabel="Withdrawing…"
        error={error}
        onConfirm={() => void withdraw()}
        onClose={close}
      >
        {request ? <About request={request} /> : null}
      </ConfirmSheet>
    </PageFrame>
  );
}

function About({ request }: { request: WorkRequest }) {
  return (
    <View>
      <Text style={styles.name}>{request.title}</Text>
      <Text style={styles.asks}>{whoAsks(request)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { flexGrow: 1 }, // an empty state can stand in the middle
  switch: { paddingVertical: space.wide, paddingHorizontal: space.lg },
  name: { ...text.workTitle, color: color.ink },
  asks: { ...text.note, color: color.sub },
});
