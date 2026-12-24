// No drawing: follows NewTask
// M6-T08.2 (G-KPI-C21, G-KPI-C22): one saved report: its time, its filters, who gets it, and the days on which it is
// sent. One Save for all of it.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { FeedbackContext } from "../../feedback";
import { ActionStrip } from "../../ui/ActionStrip";
import { Button } from "../../ui/Button";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { DateChoice } from "../../ui/DateChoice";
import { Field } from "../../ui/Field";
import { FilterChip } from "../../ui/FilterChip";
import { FoldCard } from "../../ui/FoldCard";
import { icons } from "../../ui/icons";
import { Loading } from "../../ui/Loading";
import { MenuRow } from "../../ui/MenuRow";
import { useMessage } from "../../ui/Message";
import { Notice } from "../../ui/Notice";
import { OnOff } from "../../ui/OnOff";
import { PersonPicker } from "../../ui/PersonPicker";
import { RadioRow } from "../../ui/RadioRow";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { SelectField } from "../../ui/SelectField";
import { border, color, space, text } from "../../ui/theme";
import { TimeField } from "../../ui/TimeField";
import { companyDate, shiftDate } from "../../workDates";
import { notAvailableText } from "../shell/accessRule";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { TaskChoiceSheet } from "../tasks/TaskChoiceSheet";
import { zoneChoices, zoneName } from "../tasks/timeZones";
import { copyPeriod } from "./copyWords";
import { NamedField } from "./NamedField";
import { sendWords, SOMEBODY_CHANGED, TIME_RULES, WEEK_DAYS } from "./savedWords";
import { useOffline } from "./useOffline";
import { useSavedReport, type SavedMissing, type SavedReportForm, type SavedReportState } from "./useSavedReport";

const PAGE = "/report/saved";
const QUESTIONS = {
  paused: {
    title: "Pause this report?",
    detail: "It is not sent any more, and files that are being made stop. You can go on later.",
    confirmLabel: "Pause report",
    confirmIcon: icons.pause,
  },
  deleted: {
    title: "Delete this report?",
    detail: "It is not sent any more, and its files stop. Copies that were made before stay.",
    confirmLabel: "Delete report",
    confirmIcon: icons.remove,
    danger: true,
    final: true,
  },
} as const;

/** @param id "" for a new one. Every error stands on the page, so the old banner must not say it once more. */
export function SavedReportFormScreen({ id }: { id: string }) {
  return (
    <FeedbackContext.Provider value={null}>
      <SavedReportPage id={id} />
    </FeedbackContext.Provider>
  );
}

function SavedReportPage({ id }: { id: string }) {
  const { company, work } = useWorkspace();
  const say = useMessage();
  const offline = useOffline();
  const state = useSavedReport(id);
  const { value, working } = state;
  const [asks, setAsks] = useState<keyof typeof QUESTIONS | null>(null);
  const viewer = work?.me.role === "viewer";
  const closed = viewer || state.refused;

  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: PAGE, params: { company } });
  };
  async function save() {
    const { on } = value?.send ?? { on: false };
    if (!(await state.save())) return;
    close();
    say({
      kind: "done",
      title: "Report saved",
      detail: on && !state.paused ? "It is sent automatically." : "It is not sent automatically.",
    });
  }
  async function turn(next: "active" | "paused" | "deleted") {
    const done = await state.turn(next);
    setAsks(null);
    if (!done) return;
    if (next === "deleted") close();
    say({
      kind: "done",
      title: next === "deleted" ? "Report deleted" : next === "paused" ? "Report paused" : "Report is on again",
      detail: next === "active" ? "Turn on Send it automatically if you want that." : undefined,
    });
  }
  async function make() {
    if (state.typed) {
      say({ kind: "missing", title: "Save first", detail: "The copy is made from the saved report." });
      return;
    }
    const copy = await state.make();
    if (copy) router.push({ pathname: "/report/[id]", params: { id: copy, company, kind: "snapshot" } });
  }

  return (
    <PageFrame
      page={PAGE}
      title={id ? "Saved report" : "New saved report"}
      offlineTitle="Saved reports need internet"
      onBack={close}
      strip={
        value && !closed ? (
          <ActionStrip aboveTabs note={state.missing?.text} noteIcon={icons.missing}>
            <Button
              kind="primary"
              label="Save"
              icon={icons.check}
              spokenLabel="Save this report"
              busy={working === "save"}
              busyLabel="Saving…"
              testID="saved-report-save"
              onPress={() => void save()}
            />
          </ActionStrip>
        ) : undefined
      }
    >
      {closed ? (
        <ScreenState
          icon={icons.lock}
          title={state.refused && !viewer ? notAvailableText.replace(/\.$/, "") : "You cannot change saved reports"}
          detail={viewer ? "Ask a leader of your company for it." : "Go back to the list to see the reports that are open for you."}
          action={{ label: "Go back", icon: icons.back, onPress: close }}
        />
      ) : state.failed ? (
        <ScreenState
          icon={offline ? icons.offline : icons.failed}
          title="The report did not load"
          detail={offline ? "Check your connection." : "Try again in a moment."}
          action={{ label: "Try again", icon: icons.retry, onPress: state.reload }}
        />
      ) : !value ? (
        <Loading label="Loading the report" />
      ) : (
        <>
          <Problems state={state} />
          <What state={state} value={value} />
          <Send state={state} value={value} />
          {state.exists && id ? (
            <>
              <SectionTitle title="This report" />
              <View style={styles.rows}>
                {state.paused ? (
                  <MenuRow
                    icon={icons.play}
                    label="Go on"
                    detail="The report is paused now"
                    testID="saved-report-resume"
                    onPress={() => void turn("active")}
                  />
                ) : (
                  <>
                    <MenuRow
                      icon={icons.copy}
                      label={working === "make" ? "Making the copy…" : "Make now"}
                      detail="Opens a copy for you. It is not sent to the others"
                      testID="saved-report-make"
                      onPress={() => void make()}
                    />
                    <MenuRow icon={icons.pause} label="Pause" testID="saved-report-pause" onPress={() => setAsks("paused")} />
                  </>
                )}
                <MenuRow
                  icon={icons.remove}
                  label="Delete"
                  danger
                  testID="saved-report-delete"
                  onPress={() => setAsks("deleted")}
                />
              </View>
            </>
          ) : null}
        </>
      )}
      <ConfirmSheet
        {...QUESTIONS[asks ?? "paused"]}
        open={asks !== null}
        busy={working === "paused" || working === "deleted"}
        busyLabel="One moment…"
        onConfirm={() => void turn(asks ?? "paused")}
        onClose={() => setAsks(null)}
      />
    </PageFrame>
  );
}

function Problems({ state }: { state: SavedReportState }) {
  const { left, error, changed } = state;
  const reload = changed || error === SOMEBODY_CHANGED;
  if (!reload && !error && !left.length && !state.peopleFailed && !state.paused) return null;
  return (
    <View style={styles.problems}>
      {reload ? (
        <Notice kind="red" text={SOMEBODY_CHANGED} action={{ label: "Load it again", onPress: state.loadAgain }} />
      ) : error ? (
        <Notice kind="red" text={error} />
      ) : null}
      {state.peopleFailed ? (
        <Notice
          kind="red"
          text="The people could not be loaded."
          action={{ label: "Try again", spokenLabel: "Try again. Load the people", onPress: state.reload }}
        />
      ) : null}
      {left.length ? (
        <Notice
          kind="red"
          text={
            left.length === 1
              ? "1 person who gets this report has left."
              : `${left.length} people who get this report have left.`
          }
          action={{
            label: "Remove",
            spokenLabel: "Remove who has left",
            onPress: () =>
              state.setConfig({
                recipientIds: (state.value?.config.recipientIds ?? []).filter((one) => !left.includes(one)),
              }),
          }}
        />
      ) : null}
      {state.paused ? <Notice icon={icons.pause} text="This report is paused. It is not sent." /> : null}
    </View>
  );
}

type PartProps = { state: SavedReportState; value: SavedReportForm };
const problemOf = (missing: SavedMissing | null, field: SavedMissing["field"]) =>
  missing?.field === field ? missing.text : undefined;

/** Name, time, filters and people. */
function What({ state, value: { config } }: PartProps) {
  const { work, session } = useWorkspace();
  const { zone, setConfig, missing } = state;
  const { filters } = config;
  const today = companyDate(new Date(), config.timezonePolicy === "explicit" ? config.reportZone : zone);
  const yesterday = shiftDate(today, -1); // only days that are over can be in a copy
  const me = session?.user.id;
  const setFilter = (patch: Partial<typeof filters>) => setConfig({ filters: { ...filters, ...patch } });
  return (
    <View style={styles.form}>
      <Field
        label="Name"
        required
        value={config.name}
        maxLength={120}
        error={problemOf(missing, "name")}
        testID="saved-report-name"
        onChangeText={(name) => setConfig({ name })}
      />
      <View>
        {/* The group says its own name */}
        <View aria-hidden>
          <Text style={styles.label}>Time</Text>
        </View>
        <View accessibilityRole="radiogroup" accessibilityLabel="Time" style={styles.wide}>
          {TIME_RULES.map(({ value: periodRule, label, detail }) => (
            <RadioRow
              key={periodRule}
              label={label}
              detail={detail}
              selected={config.periodRule === periodRule}
              onPress={() => {
                if (config.periodRule === periodRule) return;
                const { from, to } = copyPeriod({ from: today, to: today }, today); // the last full month
                setConfig(periodRule === "fixed" ? { periodRule, from, to } : { periodRule, from: "", to: "" });
              }}
            />
          ))}
        </View>
      </View>
      {config.periodRule === "fixed" ? (
        <>
          <DateChoice
            label="First day"
            sheetTitle="Pick the first day"
            days="back"
            timeZone={zone}
            max={yesterday}
            value={config.from}
            onChange={(from) => setConfig({ from })}
          />
          <DateChoice
            label="Last day"
            sheetTitle="Pick the last day"
            days="back"
            timeZone={zone}
            max={yesterday}
            value={config.to}
            error={problemOf(missing, "dates")}
            onChange={(to) => setConfig({ to })}
          />
        </>
      ) : null}
      <PersonPicker
        label="Person"
        people={(work?.people ?? []).filter(({ active }) => active).map(({ id, name }) => ({ id, name }))}
        value={filters.ownerId ? [filters.ownerId] : []}
        none="Everyone"
        onChange={([ownerId = ""]) => setFilter({ ownerId })}
      />
      <NamedField
        label="Department"
        all="All departments"
        icon={icons.people}
        rows={work?.departments ?? []}
        value={filters.departmentId}
        onChange={(departmentId) => setFilter({ departmentId })}
      />
      <NamedField
        label="Project"
        all="All projects"
        icon={icons.projects}
        rows={state.projects}
        value={filters.projectId}
        onChange={(projectId) => setFilter({ projectId })}
      />
      <PersonPicker
        label="Who gets it"
        required
        multiple
        people={state.recipients.map(({ id, name }) => ({ id, name: id === me ? `${name} (you)` : name }))}
        value={config.recipientIds}
        help="Everybody sees only the work that is open for them."
        error={problemOf(missing, "people")}
        onChange={(recipientIds) => setConfig({ recipientIds })}
      />
    </View>
  );
}

/** The days and the time on which it is sent, and the time zones. */
function Send({ state, value: { config, send } }: PartProps) {
  const { zone, setConfig, setSend, missing } = state;
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState<"report" | "send" | null>(null);
  const own = config.timezonePolicy === "explicit";
  const reportZone = own ? zoneName(config.reportZone) : `${zoneName(zone)} (your company)`;
  const next = state.typed ? "" : sendWords(state.schedule, zone);
  return (
    <>
      {state.paused ? null : (
        <>
          <SectionTitle title="Send it automatically" />
          <OnOff
            label="Send it automatically"
            detail={send.on ? next || "To the Inbox of everybody in the list" : "You make it yourself"}
            icon={icons.repeat}
            value={send.on}
            onChange={(on) => setSend({ on })}
          />
          {send.on ? (
            <View style={styles.form}>
              <View style={styles.group}>
                <View aria-hidden>
                  <Text style={styles.label}>Days</Text>
                </View>
                <View accessibilityLabel="Days" style={styles.chips}>
                  {WEEK_DAYS.map(({ day, short, long }) => {
                    const on = send.weekdays.includes(day);
                    return (
                      <FilterChip
                        key={day}
                        label={short}
                        spokenLabel={long}
                        on={on}
                        onPress={() =>
                          setSend({
                            weekdays: on
                              ? send.weekdays.filter((one) => one !== day)
                              : [...send.weekdays, day].sort((a, b) => a - b),
                          })
                        }
                      />
                    );
                  })}
                </View>
                {problemOf(missing, "days") ? <Notice kind="red" text="Choose a day." /> : null}
              </View>
              <TimeField
                label="Time of day"
                value={send.localMinute}
                help={zoneName(send.scheduleZone)}
                onChange={(localMinute) => setSend({ localMinute })}
              />
            </View>
          ) : null}
        </>
      )}
      <View style={styles.more}>
        <FoldCard title="More details" summary="Time zones" open={open} onToggle={() => setOpen(!open)}>
          <View style={styles.zones}>
            <SelectField
              label="Time zone of the report"
              icon={icons.internet}
              help="It decides when a day starts and ends."
              value={reportZone}
              onPress={() => setSheet("report")}
            />
            {send.on && !state.paused ? (
              <SelectField
                label="Time zone for sending"
                icon={icons.internet}
                value={zoneName(send.scheduleZone)}
                onPress={() => setSheet("send")}
              />
            ) : null}
          </View>
        </FoldCard>
      </View>
      <TaskChoiceSheet
        open={sheet === "report"}
        title="Time zone of the report"
        none="Always the time zone of the company"
        search="Find a time zone"
        choices={zoneChoices(zone, config.reportZone)}
        value={own ? [config.reportZone] : []}
        onChange={([chosen]) =>
          setConfig(
            chosen
              ? { timezonePolicy: "explicit", reportZone: chosen }
              : { timezonePolicy: "company_at_resolution", reportZone: "" },
          )
        }
        onClose={() => setSheet(null)}
      />
      <TaskChoiceSheet
        open={sheet === "send"}
        title="Time zone for sending"
        search="Find a time zone"
        choices={zoneChoices(zone, send.scheduleZone)}
        value={[send.scheduleZone]}
        onChange={([scheduleZone = zone]) => setSend({ scheduleZone })}
        onClose={() => setSheet(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  problems: { paddingHorizontal: space.lg, paddingTop: space.md, gap: space.md },
  form: {
    paddingHorizontal: space.lg,
    paddingVertical: space.lg,
    gap: space.fields,
  },
  label: { ...text.label, color: color.ink },
  wide: { marginHorizontal: -space.lg }, // rows go from edge to edge
  group: { gap: space.sm },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  more: { paddingHorizontal: space.lg, paddingVertical: space.md },
  zones: { gap: space.fields },
  rows: { borderBottomWidth: border.line, borderBottomColor: color.line, marginBottom: space.xl },
});
