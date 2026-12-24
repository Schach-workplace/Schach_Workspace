// No drawing: follows PauseAlertsSheet and the rows of ChatMenu
// M5-T02.2 (G-INBOX-A15, C01, C02, C03): the extra actions of one Inbox item.
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { AttentionTransitionInput } from "../../../../shared/attention/types";
import { describeScheduleTime } from "../../../../shared/communication/scheduling";
import { companyDate, shiftDate } from "../../workDates";
import { Button } from "../../ui/Button";
import { DateChoice } from "../../ui/DateChoice";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { Meta } from "../../ui/Meta";
import { Notice } from "../../ui/Notice";
import { RadioRow } from "../../ui/RadioRow";
import { ReasonSheet } from "../../ui/ReasonSheet";
import { Sheet } from "../../ui/Sheet";
import { color, space, text } from "../../ui/theme";
import { TimeField } from "../../ui/TimeField";
import { HOME_ZONE, homeSource } from "../home/homeParts";
import { keptForms } from "../shell/keepForm";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { HandOverSheet, REASON_MAX, type HandOverDraft } from "./HandOverSheet";
import { untilWords, type InboxLine } from "./inboxModel";
import {
  inOneHour,
  itemForms,
  LATER_DAYS,
  laterTime,
  tomorrowMorning,
  useInboxItem,
  type LaterChoice,
} from "./useInboxItem";

/** The item, as its row says it. */
export type SheetItem = { id: string; title: string; lines: readonly InboxLine[] };
export type InboxItemSheetProps = {
  item: SheetItem;
  now: Date;
  /** Opens the work itself. Without it there is no row Open. */
  onOpen?: () => void;
  onClose: () => void;
  /** The list is not true any more. With an action: this person did it, and the server saved it. */
  onChanged: (action?: AttentionTransitionInput["action"]) => void;
};

type Stage = "menu" | "later" | "pick" | "hand" | "remove";

function doneWords({ action }: AttentionTransitionInput, name = "", until = ""): { title: string; detail?: string } {
  if (action === "snooze") return { title: "Set to later", detail: `Until ${until}.` };
  if (action === "unsnooze") return { title: "Back in your Inbox" };
  if (action === "resolve") return { title: "Removed from your Inbox" };
  return { title: name ? `Handed over to ${name}` : "Handed over" };
}

// Give it the id of the item as key: the choices belong to one item
export function InboxItemSheet({ item: row, now, onOpen, onClose, onChanged }: InboxItemSheetProps) {
  const w = useWorkspace();
  const say = useMessage();
  const zone = homeSource(w)?.zone ?? HOME_ZONE;
  const forms = itemForms(w.company, row.id);
  const [stage, setStage] = useState<Stage>("menu");
  const [later, setLater] = useState<LaterChoice>({ date: "", time: "" });
  const [tried, setTried] = useState(false);

  const { item, status, reload, sending, error, changed, send, again, forget } = useInboxItem(row.id, {
    onDone: (sent, known) => {
      const name = known?.routePeople.find(({ id }) => id === sent.recipientId)?.name;
      say({ kind: "done", ...doneWords(sent, name, untilWords(sent.snoozedUntil, { zone, now })) });
      onChanged(sent.action);
      onClose();
    },
    onChanged: () => {
      setStage("menu");
      onChanged();
    },
    onGone: () => {
      say({ kind: "info", title: "This is not in your Inbox any more" });
      onChanged();
      onClose();
    },
  });

  const go = (next: Stage) => {
    forget();
    setTried(false);
    setStage(next);
  };
  const may = (action: AttentionTransitionInput["action"]) => !!item?.actions.includes(action);
  const isLater = Date.parse(item?.snoozedUntil ?? "") > now.getTime();
  // The server says who may hand over. A reminder of one person never goes to somebody else
  const mayHandOver = may("route") && !!item?.canRoute && item.sourceKind !== "bookmark";
  const at: Stage = stage === "hand" && !mayHandOver ? "menu" : stage === "remove" && !may("resolve") ? "menu" : stage;

  const time = laterTime(later, zone, now);
  // Both stay in view after the choice, so that the person can change it
  const { choices } = laterTime({ date: later.date, time: later.time }, zone, now);
  const pick = (part: Partial<LaterChoice>) => setLater((before) => ({ ...before, instant: undefined, ...part }));
  const save = () => {
    // Asked again on the tap: a sheet can stay open for a while
    const { at: until } = laterTime(later, zone, new Date());
    if (until) void send("snooze", { snoozedUntil: until });
    else setTried(true);
  };

  const menu = (
    <>
      {onOpen ? (
        <MenuRow
          icon={icons.open}
          label="Open"
          onPress={() => {
            onClose();
            onOpen();
          }}
          testID="inbox-item-open"
        />
      ) : null}
      {isLater && may("unsnooze") ? (
        <MenuRow
          icon={icons.inbox}
          label="Show now"
          detail={`Set to later, until ${untilWords(item?.snoozedUntil, { zone, now })}`}
          onPress={() => void send("unsnooze")}
          testID="inbox-item-now"
        />
      ) : null}
      {!isLater && may("snooze") ? (
        <MenuRow
          icon={icons.remindMe}
          label="Remind me later"
          detail="It leaves the list until then"
          onPress={() => go("later")}
          testID="inbox-item-later"
        />
      ) : null}
      {mayHandOver ? (
        <MenuRow
          icon={icons.forward}
          label="Hand over"
          detail="Someone else takes care of it"
          onPress={() => go("hand")}
          testID="inbox-item-hand-over"
        />
      ) : null}
      {may("resolve") ? (
        <MenuRow
          icon={icons.remove}
          label="Remove from my Inbox"
          detail="The work itself does not change"
          onPress={() => go("remove")}
          testID="inbox-item-remove"
        />
      ) : null}
    </>
  );
  const laterRows = (
    <>
      <MenuRow
        icon={icons.time}
        label="In 1 hour"
        onPress={() => void send("snooze", { snoozedUntil: inOneHour() })}
        testID="inbox-later-hour"
      />
      <MenuRow
        icon={icons.remindMe}
        label="Tomorrow morning"
        detail="9:00 am"
        onPress={() => void send("snooze", { snoozedUntil: tomorrowMorning(zone) })}
        testID="inbox-later-tomorrow"
      />
      <MenuRow icon={icons.date} label="Pick a date" onPress={() => go("pick")} testID="inbox-later-pick" />
    </>
  );
  const today = companyDate(now, zone);
  const pickDate = (
    <View style={styles.form}>
      <DateChoice
        label="Day"
        required
        value={later.date}
        onChange={(date) => pick({ date })}
        timeZone={zone}
        min={today}
        max={shiftDate(today, LATER_DAYS)}
        error={tried ? time.dateError : undefined}
      />
      <TimeField
        label="Time"
        required
        value={later.time}
        onChange={(clock) => pick({ time: clock })}
        error={tried || time.choices.length ? time.timeError : undefined}
      />
      {choices.length ? (
        <View accessibilityRole="radiogroup">
          {choices.map((choice) => (
            <RadioRow
              key={choice}
              label={describeScheduleTime(choice, zone)}
              selected={choice === later.instant}
              onPress={() => pick({ instant: choice })}
            />
          ))}
        </View>
      ) : null}
    </View>
  );

  function content() {
    if (sending) return <Loading label="Saving" />;
    if (status === "loading") return <Loading label="Loading the actions" />;
    if (status === "failed")
      return (
        <View style={styles.notice}>
          <Notice
            kind="red"
            text="We could not load this. Nothing was changed. Check your internet, then try again."
            action={{ label: "Try again", onPress: reload }}
          />
        </View>
      );
    if (at === "later") return laterRows;
    if (at === "pick") return pickDate;
    return menu;
  }

  const goBack = <Button label="Go back" icon={icons.back} onPress={() => go(at === "pick" ? "later" : "menu")} />;
  const repeat = again ? <Button kind="primary" label="Try again" icon={icons.retry} onPress={again} /> : null;
  const inTime = at === "later" || at === "pick";
  return (
    <>
      <Sheet
        open={at === "menu" || inTime}
        title={at === "later" ? "Remind me later" : at === "pick" ? "Pick a date" : row.title}
        onClose={onClose}
        busy={sending}
        error={error || undefined}
        actions={
          sending || status !== "ready" ? undefined : at === "pick" ? (
            <>
              {goBack}
              <Button kind="primary" label="Save" icon={icons.check} onPress={save} testID="inbox-later-save" />
            </>
          ) : at === "later" ? (
            <>
              {goBack}
              {repeat}
            </>
          ) : (
            repeat
          )
        }
      >
        {!inTime && row.lines.length ? (
          <View style={styles.facts}>
            {row.lines.map(({ icon, text: words, late }) => (
              <Meta key={icon + words} icon={icons[icon]} late={late}>
                {words}
              </Meta>
            ))}
          </View>
        ) : null}
        {changed ? (
          <View style={styles.notice}>
            <Notice text="This was changed by someone else. Nothing of yours was saved. Look at it again." />
          </View>
        ) : null}
        {content()}
      </Sheet>
      {mayHandOver && item ? (
        <HandOverSheet
          open={at === "hand"}
          item={row.title}
          people={item.routePeople}
          draft={keptForms.read<HandOverDraft>(forms.route)}
          onDraft={(draft) => {
            if (draft.reason.trim() || draft.recipientId) keptForms.keep(forms.route, draft);
            else keptForms.drop(forms.route);
          }}
          busy={sending}
          error={error || undefined}
          onSend={(choice) => void send("route", choice)}
          onClose={() => go("menu")}
        />
      ) : null}
      <ReasonSheet
        open={at === "remove"}
        title="Remove from your Inbox?"
        label="Why?"
        detail="This does not approve or reject anything."
        maxLength={REASON_MAX}
        confirmLabel="Remove"
        confirmIcon={icons.remove}
        busy={sending}
        busyLabel="Removing…"
        error={error || undefined}
        draft={keptForms.read<string>(forms.resolve)}
        onDraft={(reason) => (reason.trim() ? keptForms.keep(forms.resolve, reason) : keptForms.drop(forms.resolve))}
        onConfirm={(reason) => void send("resolve", { reason })}
        onClose={() => go("menu")}
      >
        <Text style={styles.name}>{row.title}</Text>
      </ReasonSheet>
    </>
  );
}

const styles = StyleSheet.create({
  facts: {
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: space.wide,
    rowGap: space.xs,
  },
  notice: { paddingHorizontal: space.lg, paddingBottom: space.md },
  form: { paddingTop: space.xs, paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.wide },
  name: { ...text.rowTitle, color: color.ink },
});
