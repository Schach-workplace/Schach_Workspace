// No drawing: follows NewExpense
// M5-T10.2: Read a receipt. A photo or a file goes to the server, one line says what happens, and the found values
// open beside a form. Nothing of a receipt stays on the phone.
import { router } from "expo-router";
import { useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import { useRamInput } from "../../../ramInput";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { Field } from "../../../ui/Field";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { MenuRow } from "../../../ui/MenuRow";
import { Notice } from "../../../ui/Notice";
import { PermissionCard } from "../../../ui/PermissionCard";
import { PhotoTile } from "../../../ui/PhotoTile";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { SelectField } from "../../../ui/SelectField";
import { color, size, space, text } from "../../../ui/theme";
import { allowedDepartments, canWriteExpense, hasMoneyRights } from "../../expenses/expenseRules";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { WorkData } from "../../shell/workspaceTypes";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";
import { ReadingView } from "./ReadingView";
import { ReceiptResult } from "./ReceiptResult";
import { UnfinishedRow } from "./UnfinishedRow";
import { useIntake, useNewIntake } from "./useFileIntake";
import { intakeState, READING, useUnfinishedReceipts, type ReadingState } from "./useReceiptReader";

const PAGE = { page: "/finance/assistance", title: "Read a receipt", offlineTitle: "Reading a receipt needs internet" };

export type ReceiptReaderScreenProps = {
  work: WorkData;
  jobId?: string; // a reading, for example from the Inbox
  intakeId?: string; // a file that is not finished
};
type Open = { kind: "start" } | { kind: "file"; id: string; started: boolean } | { kind: "reading"; id: string };

export function ReceiptReaderScreen({ work, jobId, intakeId }: ReceiptReaderScreenProps) {
  const first: Open = jobId
    ? { kind: "reading", id: jobId }
    : intakeId
      ? { kind: "file", id: intakeId, started: false }
      : { kind: "start" };
  const [open, setOpen] = useState(first);
  // The arrow of a page that a link opened leaves it. Inside, it goes back to the start
  const [moved, setMoved] = useState(false);
  const go = (to: Open) => {
    setMoved(true);
    setOpen(to);
  };
  const toStart = () => go({ kind: "start" });
  const onBack = moved && open.kind !== "start" ? toStart : undefined;

  if (!canWriteExpense({ role: work.me.role, financeScope: work.financeScope }))
    return (
      <PageFrame {...PAGE}>
        <ScreenState
          icon={icons.lock}
          title="You cannot read receipts"
          detail="Your role has no right to expenses. Ask an admin when you need it."
        />
      </PageFrame>
    );
  if (open.kind === "reading")
    return (
      <ReceiptResult
        key={open.id}
        jobId={open.id}
        work={work}
        onBack={onBack}
        onReadAgain={(id) => go({ kind: "file", id, started: true })}
        onStartAgain={toStart}
      />
    );
  if (open.kind === "file")
    return (
      <ReceiptFile
        key={open.id}
        id={open.id}
        started={open.started}
        onBack={onBack}
        onClose={toStart}
        onReading={(id) => go({ kind: "reading", id })}
      />
    );
  return (
    <Start
      work={work}
      onFile={(id) => go({ kind: "file", id, started: true })}
      onReading={(id) => go({ kind: "reading", id })}
    />
  );
}

const newExpense = (company: string) => router.push({ pathname: "/expense/new", params: { company } });

type ReceiptFileProps = {
  id: string;
  started: boolean;
  onBack?: () => void;
  onClose: () => void;
  onReading: (jobId: string) => void;
};

function ReceiptFile({ id, started, onBack, onClose, onReading }: ReceiptFileProps) {
  const { company } = useWorkspace();
  const one = useIntake(id, { started, onClose, onReading });
  const { intake, file, problem } = one;
  const state: ReadingState = one.denied
    ? "gone"
    : one.notLoaded
      ? "notLoaded"
      : problem
        ? problem.kind
        : intake
          ? (intakeState(intake, { hasFile: !!file, agreed: one.agreed }) ?? "gone")
          : "loading";
  // The camera is open, or the photo is on its way
  const shown = state === "photo" && one.busy ? "checking" : state;
  const waits = READING[shown].next === "wait";
  return (
    <PageFrame {...PAGE} onBack={onBack}>
      {file?.mime.startsWith("image/") ? (
        <View style={styles.photo}>
          <PhotoTile source={{ uri: file.uri }} spokenLabel="Receipt, your photo" box={PHOTO} />
        </View>
      ) : null}
      <ReadingView
        state={shown}
        words={problem?.kind === "file" ? { title: "Choose a file again", detail: problem.text } : undefined}
        slow={one.slow}
        onNext={(next) => {
          if (next === "startAgain") onClose();
          else if (next === "newExpense") newExpense(company);
          else if (next === "chooseFile") void one.chooseAgain();
          else if (next === "takePhoto" || next === "read") one.agree();
          else one.tryAgain();
        }}
        second={
          intake && !waits && !one.denied && !one.busy
            ? { label: "Remove file", icon: icons.remove, onPress: () => void one.remove() }
            : undefined
        }
      />
    </PageFrame>
  );
}

type StartProps = { work: WorkData; onFile: (id: string) => void; onReading: (id: string) => void };

function Start({ work, onFile, onReading }: StartProps) {
  const { company } = useWorkspace();
  const fresh = useNewIntake("receipt", onFile);
  const unfinished = useUnfinishedReceipts();
  const departments = allowedDepartments(work.departments, work.me);
  const [chosen, setChosen] = useRamInput("$finance-assistance", "destination", "");
  const department = departments.find((one) => one.id === chosen) ?? (departments.length === 1 ? departments[0] : undefined);
  const [choosing, setChoosing] = useState(false);
  const [tried, setTried] = useState(false);
  const { problem, busy, unsure } = fresh;

  if (problem?.kind === "off")
    return (
      <PageFrame {...PAGE}>
        <ReadingView state="off" onNext={() => newExpense(company)} />
      </PageFrame>
    );

  const start = (from: "camera" | "file") => {
    setTried(true);
    if (department) void fresh.start(from, department.id);
  };
  const open = (tool: string) => router.push({ pathname: "/finance/assistance", params: { company, tool } });
  return (
    <PageFrame
      {...PAGE}
      strip={
        <ActionStrip aboveTabs note={department || unsure ? undefined : "Department is missing"} noteIcon={icons.record}>
          {unsure ? (
            <Button kind="primary" label="Try again" icon={icons.retry} onPress={() => void fresh.tryAgain()} />
          ) : (
            <>
              {busy ? null : (
                <Button label="Choose file" icon={icons.upload} testID="receipt-choose-file" onPress={() => start("file")} />
              )}
              <Button
                kind="primary"
                label="Take photo"
                icon={icons.photo}
                busy={busy}
                busyLabel="Checking the file…"
                testID="receipt-take-photo"
                onPress={() => start("camera")}
              />
            </>
          )}
        </ActionStrip>
      }
    >
      <View testID="receipt-reader" style={styles.page}>
        <Card>
          <View style={styles.intro}>
            <IconBox icon={icons.expense} of="grey" box={size.receiptBox} />
            <Text style={styles.introWords}>
              The server reads the receipt and suggests the values. You check each one. Nothing is sent by itself.
            </Text>
          </View>
        </Card>
        {unsure ? (
          <Notice kind="red" text="We do not know if the server has the file. Try again is safe." />
        ) : problem?.kind === "camera" ? (
          <PermissionCard
            icon={icons.photo}
            title={READING.camera.title}
            detail={READING.camera.detail}
            onOpenSettings={() => void Linking.openSettings()}
          />
        ) : problem ? (
          <Notice kind="red" text={problem.text} />
        ) : null}
        {departments.length === 1 ? (
          <Field label="Department" required editable={false} value={departments[0].name} />
        ) : (
          <SelectField
            label="Department"
            required
            value={department?.name}
            help="The draft goes to this department."
            error={tried && !department ? "Choose the department first." : undefined}
            onPress={() => setChoosing(true)}
          />
        )}
        <Unfinished unfinished={unfinished} onFile={onFile} onReading={onReading} />
        <View>
          <SectionTitle title="More finance tools" />
          <Card flush>
            <MenuRow
              icon={icons.copy}
              label="Possible duplicates"
              detail="Expenses that may be the same"
              testID="tool-duplicates"
              onPress={() => open("duplicates")}
            />
            {hasMoneyRights(work.me.role) ? (
              <>
                <MenuRow
                  icon={icons.sheetFile}
                  label="Bring in a bank file"
                  detail="A CSV file from your bank"
                  testID="tool-statement"
                  onPress={() => open("statement")}
                />
                <MenuRow
                  icon={icons.finance}
                  label="Match bank lines"
                  detail="Bank lines and paid expenses"
                  testID="tool-matching"
                  onPress={() => open("reconciliation")}
                />
              </>
            ) : null}
          </Card>
        </View>
      </View>
      <TaskChoiceSheet
        open={choosing}
        title="Department"
        search="Find a department"
        choices={departments.map(({ id, name }) => ({ id, label: name }))}
        value={department ? [department.id] : []}
        onChange={([id = ""]) => setChosen(id)}
        onClose={() => setChoosing(false)}
      />
    </PageFrame>
  );
}

type UnfinishedProps = {
  unfinished: ReturnType<typeof useUnfinishedReceipts>;
  onFile: (id: string) => void;
  onReading: (id: string) => void;
};

function Unfinished({ unfinished: { rows, failed, denied, reload }, onFile, onReading }: UnfinishedProps) {
  if (denied) return null;
  return (
    <View style={styles.list}>
      <SectionTitle title="Not finished yet" />
      {rows?.map(({ key, name, state, intake, job }) => (
        <UnfinishedRow
          key={key}
          name={name}
          state={READING[state].title}
          intake={intake}
          job={job}
          onContinue={() => {
            if (job) onReading(job.id);
            else if (intake) onFile(intake.id);
          }}
          onRemoved={reload}
        />
      ))}
      {failed ? (
        <Notice
          kind="red"
          text="The list did not load. Check your connection."
          action={{ label: "Try again", onPress: reload }}
        />
      ) : rows ? (
        <Text style={styles.note}>
          {rows.length ? "" : "Nothing is waiting. "}
          Files go away after some time and after a new sign-in.
        </Text>
      ) : (
        <Loading label="Loading your files" />
      )}
    </View>
  );
}

const PHOTO = 4 * size.touch;

const styles = StyleSheet.create({
  page: { padding: space.lg, paddingBottom: space.xxl, gap: space.lg },
  photo: { alignItems: "center", paddingTop: space.block },
  intro: { flexDirection: "row", alignItems: "center", gap: space.md },
  introWords: { ...text.note, color: color.ink, flex: 1 },
  list: { gap: space.md },
  note: { ...text.note, color: color.sub },
});
