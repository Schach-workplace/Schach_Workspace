// No drawing: follows CompanySettings
// M7-T20.3 (G-CHAT-C19): people from outside the company in one channel. Everybody in the channel sees who they are;
// only an admin of the company invites them and ends their access.
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  EXTERNAL_DAY_CHOICES,
  externalGuestsPath,
  externalRevokePath,
  MAX_EXTERNAL_NAME,
  MAX_EXTERNAL_ORGANIZATION,
  parseExternalGuests,
  parseIssuedInvitation,
  type ExternalGuest,
  type ExternalGuestList,
  type ExternalHistory,
} from "../../../../../shared/communication/externalChannels";
import { client } from "../../../client";
import { Button } from "../../../ui/Button";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { Field, FieldFrame } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { LoadMore, useRowsInSteps } from "../../../ui/loadMore";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { StatusBox, type StatusName } from "../../../ui/StatusBox";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { useLeaveQuestion } from "../../milestones/useLeaveQuestion";
import { isRefused } from "../../shell/accessRule";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { sendTimeWords } from "../later/times";
import { LinkOnceSheet } from "./LinkOnceSheet";
import { RoomState } from "./RoomState";
import { failedMessage, useSend } from "./sending";
import { isReady, useRoom, type ReadyRoom } from "./useRoom";

export type ChatGuestsScreenProps = { id: string };

const page = { page: "/chat/guests", title: "People from outside", offlineTitle: "This page needs internet" };

export function ChatGuestsScreen({ id }: ChatGuestsScreenProps) {
  const room = useRoom(id);
  if (!isReady(room))
    return (
      <PageFrame {...page}>
        <RoomState room={room} />
      </PageFrame>
    );
  return <GuestsPage key={`${room.root}:${room.me}`} room={room} />;
}

type Known = { path: string; state: "ready" | "off" | "failed"; list: ExternalGuestList | null };

/** The server answers "not found" while the company has not switched this on. */
function useExternalGuests(company: string, id: string) {
  const path = `/companies/${company}${externalGuestsPath(id)}`;
  const [known, setKnown] = useState<Known | null>(null);
  const load = useCallback(
    () =>
      client.request<unknown>(path).then(
        (raw): Known => ({ path, state: "ready", list: parseExternalGuests(raw) }),
        (error: unknown): Known => ({ path, state: isRefused(error) ? "off" : "failed", list: null }),
      ),
    [path],
  );
  useEffect(() => {
    let current = true;
    void load().then((next) => {
      if (current) setKnown(next);
    });
    return () => {
      current = false;
    };
  }, [load]);
  const now = known?.path === path ? known : null;
  return {
    state: now?.state ?? ("loading" as const),
    list: now?.list ?? null,
    reload: async () => setKnown(await load()),
  };
}

const LOOK: Record<ExternalGuest["state"], { of: StatusName; word: string }> = {
  invited: { of: "waiting", word: "Waiting" },
  active: { of: "active", word: "Active" },
  ended: { of: "closed", word: "Ended" },
};
const DAYS = EXTERNAL_DAY_CHOICES.map((days) => ({
  value: String(days),
  label: days === 1 ? "1 day" : `${days} days`,
}));

function GuestsPage({ room }: { room: ReadyRoom }) {
  const { conversation, company, timeZone } = room;
  const { strip } = useConnection();
  const say = useMessage();
  const { busy, send } = useSend();
  const guests = useExternalGuests(company, conversation.id);
  const { list } = guests;
  const steps = useRowsInSteps(list?.guests ?? []);

  const [name, setName] = useState("");
  const [organization, setOrganization] = useState("");
  const [chosenDays, setChosenDays] = useState("");
  const [history, setHistory] = useState<ExternalHistory>("from_acceptance");
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState(false);
  const [ending, setEnding] = useState<ExternalGuest | null>(null);
  const [link, setLink] = useState({ url: "", name: "" });
  const { question } = useLeaveQuestion(!!(name.trim() || organization.trim()), () => undefined);

  const choices = DAYS.filter(({ value }) => Number(value) <= (list?.maxDays ?? 90));
  const normal = String(list?.defaultDays ?? 30);
  const days = chosenDays || (choices.some(({ value }) => value === normal) ? normal : (choices.at(-1)?.value ?? "1"));
  // A channel that hides old messages from new people hides them from guests too
  const mayShowAll = conversation.historyVisibility === "full";
  const errors = {
    name: name.trim() ? undefined : "Write the name of the person.",
    organization: organization.trim() ? undefined : "Write the company of the person.",
  };

  function online(title: string) {
    if (!phoneOffline(strip)) return true;
    say({ kind: "failed", title, detail: "You are offline. Try again when you have internet." });
    return false;
  }
  function ask() {
    setTried(true);
    if (errors.name) say({ kind: "missing", title: "Name is missing", detail: errors.name });
    else if (errors.organization) say({ kind: "missing", title: "Company is missing", detail: errors.organization });
    else setAsking(true);
  }
  async function invite() {
    if (!online("Invitation not made")) return;
    const answer = await send("invite", () =>
      client.request<unknown>(`/companies/${company}${externalGuestsPath(conversation.id)}`, "POST", {
        name: name.trim(),
        organization: organization.trim(),
        expiresInDays: Number(days),
        history: mayShowAll ? history : "from_acceptance",
      }),
    );
    if (!answer) return;
    setAsking(false);
    if (!answer.ok) {
      say(failedMessage(answer.error, "Invitation not made"));
      return;
    }
    const issued = parseIssuedInvitation(answer.value);
    if (issued) setLink({ url: issued.url, name: issued.guest.name });
    else
      say({
        kind: "failed",
        title: "The link did not come",
        detail: "End the access of this person, then make a new invitation.",
      });
    setName("");
    setOrganization("");
    setHistory("from_acceptance");
    setTried(false);
    await guests.reload();
  }
  async function end() {
    if (!ending || !online("Access not ended")) return;
    const answer = await send("end", () =>
      client.request(`/companies/${company}${externalRevokePath(conversation.id, ending.id)}`, "POST", {}),
    );
    if (!answer) return;
    setEnding(null);
    if (answer.ok) say({ kind: "done", title: "Access ended", detail: `${ending.name} cannot open the channel now.` });
    else say(failedMessage(answer.error, "Access not ended"));
    await guests.reload();
  }

  const frame = { ...page, subtitle: conversation.title };
  if (guests.state === "loading")
    return (
      <PageFrame {...frame}>
        <Loading label="Loading the people" />
      </PageFrame>
    );
  if (guests.state === "off")
    return (
      <PageFrame {...frame}>
        <ScreenState
          icon={icons.lock}
          title="Not switched on"
          detail="Your company does not share channels with people from outside. An admin can ask for it."
        />
      </PageFrame>
    );
  if (!list)
    return (
      <PageFrame {...frame}>
        <ScreenState
          icon={icons.failed}
          title="We could not load the people"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: () => void guests.reload() }}
        />
      </PageFrame>
    );

  return (
    <PageFrame {...frame} testID="chat-guests" onRefresh={() => void guests.reload()}>
      <View style={styles.page}>
        <View style={styles.part}>
          <Notice text="People from outside read this channel in a browser. They never join calls. Do not write anything here that they should not see." />
        </View>
        {list.canInvite ? (
          <>
            <SectionTitle title="Invite a person" />
            <View style={styles.part}>
              <Field
                label="Name"
                required
                maxLength={MAX_EXTERNAL_NAME}
                value={name}
                onChangeText={setName}
                error={tried ? errors.name : undefined}
                testID="guest-name"
              />
              <Field
                label="Company"
                required
                maxLength={MAX_EXTERNAL_ORGANIZATION}
                value={organization}
                onChangeText={setOrganization}
                error={tried ? errors.organization : undefined}
                testID="guest-company"
              />
              <FieldFrame label="The access ends after" loose>
                <ChoiceSwitch label="The access ends after" options={choices} value={days} onChange={setChosenDays} />
              </FieldFrame>
              {mayShowAll ? (
                <FieldFrame label="Old messages" loose>
                  <ChoiceSwitch
                    label="Old messages"
                    options={[
                      { value: "from_acceptance", label: "From now on" },
                      { value: "full", label: "All" },
                    ]}
                    value={history}
                    onChange={setHistory}
                  />
                </FieldFrame>
              ) : null}
              <Button
                label="Make invitation"
                kind="primary"
                icon={icons.invite}
                testID="guest-invite"
                style={styles.left}
                onPress={ask}
              />
            </View>
          </>
        ) : null}
        <SectionTitle title="People" />
        {list.guests.length ? (
          steps.rows.map((guest, index) => {
            const { of, word } = LOOK[guest.state];
            const until = guest.expiresAt && guest.state !== "ended" ? `until ${sendTimeWords(guest.expiresAt, timeZone, new Date())}` : "";
            const second = [guest.organization, [word, until].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
            return (
              <ListRow
                key={guest.id}
                first={!index}
                title={guest.name}
                second={second}
                spokenLabel={`${guest.name}, ${second}`}
                lead={<StatusBox of={of} />}
                end={
                  list.canManage && guest.state !== "ended" ? (
                    <TextButton
                      label="End access"
                      spokenLabel={`End the access of ${guest.name}`}
                      onPress={() => setEnding(guest)}
                    />
                  ) : undefined
                }
              />
            );
          })
        ) : (
          <Text style={styles.empty}>Nobody from outside yet.</Text>
        )}
        <LoadMore more={steps.more} load={steps.showMore} testID="guests-more" />
      </View>
      <ConfirmSheet
        open={asking}
        title={`Invite ${name.trim()} from outside?`}
        detail={
          mayShowAll && history === "full"
            ? `${name.trim()} from ${organization.trim()} will see all messages and files of ${conversation.title}, also the old ones, and can write there.`
            : `${name.trim()} from ${organization.trim()} will see every new message and file of ${conversation.title}, and can write there.`
        }
        confirmLabel="Make invitation"
        confirmIcon={icons.invite}
        busy={busy === "invite"}
        busyLabel="Making…"
        onConfirm={() => void invite()}
        onClose={() => setAsking(false)}
      />
      <ConfirmSheet
        open={!!ending}
        title={ending ? `End the access of ${ending.name}?` : "End the access?"}
        detail="This person cannot open the channel any more. What they wrote stays."
        confirmLabel="End access"
        danger
        busy={busy === "end"}
        busyLabel="Ending…"
        onConfirm={() => void end()}
        onClose={() => setEnding(null)}
      />
      <LinkOnceSheet url={link.url} name={link.name} onClose={() => setLink({ url: "", name: "" })} />
      {question}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  page: { paddingTop: space.lg, paddingBottom: space.xxl },
  part: { paddingVertical: space.sm, paddingHorizontal: space.lg, gap: space.fields },
  left: { alignSelf: "flex-start" },
  empty: { ...text.meta, color: color.sub, paddingVertical: space.sm, paddingHorizontal: space.lg },
});
