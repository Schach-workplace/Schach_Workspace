// No drawing: follows NewExpense for the columns, and CheckExpense for the rows and totals
// M5-T11.6: bring in a CSV file from the bank. Step 1: which column is what. Step 2: all rows and the totals.
// Nothing is paid by it, and nothing of the file stays on the phone.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { FinanceIntake, StatementRow } from "../../../../../shared/finance/assistanceIntent";
import { formatExactMoney } from "../../../../../shared/finance/money";
import { useExecutionRead } from "../../../execution";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { FactRow } from "../../../ui/FactRow";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { LoadMore, useRowsInSteps } from "../../../ui/loadMore";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ReasonSheet } from "../../../ui/ReasonSheet";
import { ScreenState } from "../../../ui/ScreenState";
import { InsetTitle } from "../InsetTitle";
import { SelectField } from "../../../ui/SelectField";
import { TextButton } from "../../../ui/TextButton";
import { border, color, size, space, text } from "../../../ui/theme";
import { Tick } from "../../../ui/Tick";
import { formatWorkDate } from "../../../workDates";
import { expenseLimits } from "../../expenses/expenseRules";
import { notAvailableText } from "../../shell/accessRule";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { WorkData } from "../../shell/workspaceTypes";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";
import { ReadingView } from "../receipts/ReadingView";
import { UnfinishedRow } from "../receipts/UnfinishedRow";
import { useIntake, useNewIntake } from "../receipts/useFileIntake";
import { useKept } from "../receipts/useKept";
import { intakeState, READING, type ReadingState } from "../receipts/useReceiptReader";
import { mappingFields, MAX_COLUMNS, type MappingField } from "./bankFile";
import { useBankStatement, type BankStatement } from "./useBankStatement";

const PAGE = { page: "/finance/assistance", title: "Bank file", offlineTitle: "Bank files need internet" };
/** Words of the reading states that speak about a receipt. */
const WORDS: Partial<Record<ReadingState, { title?: string; detail?: string }>> = {
  off: { title: "Bank files are not switched on", detail: "Ask the person who manages the app." },
  byHand: { detail: "Choose a CSV file from your bank." },
  rejected: { detail: "The safety check refused it. Choose another one." },
};

export type BankStatementScreenProps = { work: WorkData; intakeId?: string };

export function BankStatementScreen({ work, intakeId = "" }: BankStatementScreenProps) {
  const [open, setOpen] = useState(intakeId);
  const [moved, setMoved] = useState(false);
  const go = (id: string) => {
    setMoved(true);
    setOpen(id);
  };
  if (!open) return <Start onFile={go} />;
  return (
    <BankFile key={open} id={open} work={work} onBack={moved ? () => go("") : undefined} onClose={() => go("")} />
  );
}

function Start({ onFile }: { onFile: (id: string) => void }) {
  const { company } = useWorkspace();
  const fresh = useNewIntake("statement", onFile);
  const read = useExecutionRead<{ items: FinanceIntake[] }>("/finance/intakes");
  const files = useKept(read)?.items.filter(({ purpose }) => purpose === "statement");
  const { problem, busy, unsure } = fresh;
  return (
    <PageFrame
      {...PAGE}
      strip={
        <ActionStrip aboveTabs note={unsure ? "No answer yet" : undefined} noteIcon={icons.record}>
          <Button
            kind="primary"
            label={unsure ? "Try again" : "Choose file"}
            icon={unsure ? icons.retry : icons.upload}
            busy={busy}
            busyLabel="Checking the file…"
            testID="bank-choose-file"
            onPress={() => void (unsure ? fresh.tryAgain() : fresh.start("file"))}
          />
        </ActionStrip>
      }
    >
      <View testID="bank-file" style={styles.page}>
        <Card>
          <View style={styles.intro}>
            <IconBox icon={icons.sheetFile} of="grey" box={size.receiptBox} />
            <Text style={styles.introWords}>
              Choose a CSV file from your bank, up to 8 MB. You check all rows before it is brought in. Nothing is paid by it.
            </Text>
          </View>
        </Card>
        {unsure ? (
          <Notice kind="red" text="We do not know if the server has the file. Try again is safe." />
        ) : problem ? (
          <Notice
            kind="red"
            text={problem.kind === "off" ? `${WORDS.off?.title}. ${WORDS.off?.detail}` : problem.text}
          />
        ) : null}
        <TextButton
          label="Match bank lines"
          icon={icons.finance}
          style={styles.link}
          onPress={() => router.push({ pathname: "/finance/assistance", params: { company, tool: "reconciliation" } })}
        />
        <View style={styles.list}>
          <InsetTitle title="Your files on the server" tight />
          {files?.map((intake) => (
            <UnfinishedRow
              key={intake.id}
              name={intake.fileName || "Bank file"}
              state={READING[intakeState(intake) ?? "ready"].title}
              intake={intake}
              onContinue={() => onFile(intake.id)}
              onRemoved={read.retry}
            />
          ))}
          {read.error ? (
            <Notice
              kind="red"
              text={read.denied ? notAvailableText : "The list did not load. Check your connection."}
              action={read.denied ? undefined : { label: "Try again", onPress: read.retry }}
            />
          ) : files ? (
            <Text style={styles.note}>
              {files.length ? "" : "No file is there. "}
              Files go away after some time and after a new sign-in.
            </Text>
          ) : (
            <Loading label="Loading your files" />
          )}
        </View>
      </View>
    </PageFrame>
  );
}

type BankFileProps = { id: string; work: WorkData; onBack?: () => void; onClose: () => void };

function BankFile({ id, work, onBack, onClose }: BankFileProps) {
  const one = useIntake(id, { onClose });
  const { intake, problem } = one;
  if (intake?.state === "clean" && intake.purpose === "statement" && !one.notLoaded)
    return <Columns intake={intake} work={work} onBack={onBack} />;
  const state: ReadingState = one.denied
    ? "gone"
    : one.notLoaded
      ? "notLoaded"
      : problem
        ? problem.kind
        : intake
          ? (intakeState(intake, { hasFile: !!one.file }) ?? "gone")
          : "loading";
  // A receipt cannot be opened as a bank file
  const shown = state === "ask" || state === "photo" ? "gone" : state;
  return (
    <PageFrame {...PAGE} onBack={onBack}>
      <ReadingView
        state={shown === "off" || shown === "byHand" ? "other" : shown}
        words={problem?.kind === "file" ? { title: "Choose a file again", detail: problem.text } : WORDS[shown]}
        slow={one.slow}
        onNext={(next) => {
          if (next === "startAgain") onClose();
          else if (next === "chooseFile") void one.chooseAgain();
          else one.tryAgain();
        }}
        second={
          intake && READING[shown].next !== "wait" && shown !== "gone" && !one.busy
            ? { label: "Remove file", icon: icons.remove, onPress: () => void one.remove() }
            : undefined
        }
      />
    </PageFrame>
  );
}

type ColumnsProps = { intake: FinanceIntake; work: WorkData; onBack?: () => void };

function Columns({ intake, work, onBack }: ColumnsProps) {
  const { company } = useWorkspace();
  const say = useMessage();
  const bank = useBankStatement(intake, (importId) => {
    say({ kind: "done", title: "Bank file brought in", detail: "Now match its lines." });
    router.replace({ pathname: "/finance/assistance", params: { company, tool: "reconciliation", import: importId } });
  });
  const [tried, setTried] = useState(false);
  const [choosing, setChoosing] = useState<MappingField | null>(null);
  const [open, setOpen] = useState(false);
  if (bank.checked) return <Rows bank={bank} work={work} onBack={bank.unsure ? onBack : bank.backToColumns} />;

  const { choices, rows, columns, problems } = bank;
  const missing = Object.keys(problems).length;
  const names = Array.from({ length: columns || MAX_COLUMNS }, (_, at) => ({
    id: String(at + 1),
    label: `Column ${at + 1}${rows[0]?.[at]?.trim() ? `, ${rows[0][at].trim()}` : ""}`,
    detail: rows[1]?.[at]?.trim() || undefined,
  }));
  const wordsOf = ({ key, choices: fixed }: MappingField) =>
    (fixed ?? names).find((one) => one.id === choices[key])?.label ?? (choices[key] ? `Column ${choices[key]}` : undefined);
  const choose = (field: MappingField) => {
    setChoosing(field);
    setOpen(true);
  };
  return (
    <PageFrame
      {...PAGE}
      subtitle={intake.fileName}
      onBack={onBack}
      strip={
        <ActionStrip
          aboveTabs
          note={
            bank.checkUnsure
              ? "No answer yet"
              : missing
                ? missing === 1
                  ? "1 thing is missing"
                  : `${missing} things are missing`
                : undefined
          }
          noteIcon={icons.record}
        >
          <Button
            kind="primary"
            label={bank.checkUnsure ? "Try again" : "Check the rows"}
            icon={bank.checkUnsure ? icons.retry : icons.next}
            iconAfter={!bank.checkUnsure}
            busy={bank.checking}
            busyLabel="Reading the rows…"
            testID="bank-check-rows"
            onPress={() => {
              setTried(true);
              if (missing && !bank.checkUnsure) {
                say({ kind: "missing", title: "Something is missing", detail: "Look at the red texts." });
                return;
              }
              void bank.look();
            }}
          />
        </ActionStrip>
      }
    >
      <View testID="bank-columns" style={styles.page}>
        <InsetTitle title="How the file looks" tight />
        {!bank.fileReady ? (
          <Loading label="Loading the first rows" />
        ) : rows.length ? (
          <Card>
            {Array.from({ length: columns }, (_, at) => (
              <View key={at} style={styles.column}>
                <Text style={styles.columnName}>{`Column ${at + 1}`}</Text>
                <Text style={styles.columnWords}>
                  {rows
                    .slice(0, 3)
                    .map((row) => row[at]?.trim() || "empty")
                    .join(", ")}
                </Text>
              </View>
            ))}
          </Card>
        ) : (
          <Notice text="We cannot show the first rows. Choose the columns by their number, and check the rows after it." />
        )}
        {bank.error ? <Notice kind="red" text={bank.error} /> : null}
        <InsetTitle title="Which column is what" tight />
        {mappingFields(choices).map((field) => (
          <SelectField
            key={field.key}
            label={field.label}
            required={field.required}
            placeholder={field.required ? undefined : "Not in the file"}
            value={wordsOf(field)}
            // A column that is chosen twice is wrong at once. What is missing shows after the button
            error={tried || choices[field.key] ? problems[field.key] : undefined}
            onPress={() => choose(field)}
          />
        ))}
      </View>
      <TaskChoiceSheet
        open={open && !!choosing}
        title={choosing?.label ?? ""}
        none={choosing && !choosing.required ? "Not in the file" : undefined}
        choices={choosing?.choices ?? names}
        value={choosing && choices[choosing.key] ? [choices[choosing.key]] : []}
        onChange={([id = ""]) => {
          if (choosing) bank.set(choosing.key, id);
        }}
        onClose={() => setOpen(false)}
      />
    </PageFrame>
  );
}

type RowsProps = { bank: BankStatement; work: WorkData; onBack?: () => void };

function Rows({ bank, work, onBack }: RowsProps) {
  const say = useMessage();
  const { preview, unsure, bringing } = bank;
  const steps = useRowsInSteps(preview?.rows ?? []);
  const [tried, setTried] = useState(false);
  const [why, setWhy] = useState(false);
  const [wasUsed, setWasUsed] = useState(bank.usedBefore);
  if (bank.usedBefore !== wasUsed) {
    setWasUsed(bank.usedBefore);
    if (bank.usedBefore) setWhy(true);
  }

  if (!unsure && !bringing && (bank.previewDenied || bank.previewFailed))
    return (
      <PageFrame {...PAGE} onBack={onBack}>
        <ScreenState
          icon={bank.previewDenied ? icons.lock : icons.failed}
          title={bank.previewDenied ? "These rows are not there any more" : "The rows did not load"}
          detail={bank.previewDenied ? notAvailableText : "Check your connection, then try again."}
          action={
            bank.previewDenied
              ? { label: "Check the rows again", icon: icons.back, onPress: bank.backToColumns }
              : { label: "Try again", icon: icons.retry, onPress: bank.reloadPreview }
          }
        />
      </PageFrame>
    );

  const currency = work.company.currency || "INR";
  const errors = preview?.preview.errors ?? [];
  const totals = preview?.preview.totals;
  const note = unsure
    ? "No answer yet"
    : !preview
      ? undefined
      : errors.length
        ? "Rows with a mistake cannot be brought in"
        : !bank.confirmed
          ? "Tick that you checked all rows"
          : undefined;
  return (
    <PageFrame
      {...PAGE}
      title="Check the rows"
      onBack={onBack}
      strip={
        <ActionStrip aboveTabs note={note} noteIcon={icons.record}>
          {errors.length && !unsure ? (
            <Button kind="primary" label="Change the columns" icon={icons.edit} onPress={bank.backToColumns} />
          ) : (
            <Button
              kind="primary"
              label={unsure ? "Try again" : "Bring in"}
              icon={unsure ? icons.retry : icons.check}
              busy={bringing}
              busyLabel="Bringing it in…"
              testID="bank-bring-in"
              onPress={() => {
                setTried(true);
                if (!unsure && (!preview || !bank.confirmed))
                  say({ kind: "missing", title: note ?? "The rows are still loading", detail: "Then bring the file in." });
                else if (bank.usedBefore && !unsure) setWhy(true);
                else void bank.bringIn();
              }}
            />
          )}
        </ActionStrip>
      }
    >
      <View testID="bank-rows" style={styles.page}>
        {unsure ? (
          <Notice
            kind="red"
            icon={icons.lock}
            text="We do not know if the file was brought in. Try again is safe: it never comes in twice."
          />
        ) : null}
        {bank.error ? <Notice kind="red" text={bank.error} /> : null}
        {!preview || !totals ? (
          unsure ? null : <Loading label="Loading the rows" />
        ) : (
          <>
            <View style={styles.wide}>
              <FactRow icon={icons.amount} label="Out" value={formatExactMoney(totals.debit, currency)} />
              <FactRow icon={icons.amount} label="In" value={formatExactMoney(totals.credit, currency)} />
              <FactRow icon={icons.amount} label="Difference" value={formatExactMoney(totals.net, currency)} />
              <FactRow icon={icons.sheetFile} label="Rows" value={String(preview.rowCount)} />
            </View>
            {errors.length ? (
              <View style={styles.list}>
                <InsetTitle title="Rows with a mistake" tight />
                {errors.slice(0, SHOWN_ERRORS).map((one) => (
                  <Notice key={`${one.row} ${one.message}`} kind="red" text={`Row ${one.row}: ${one.message}`} />
                ))}
                {errors.length > SHOWN_ERRORS ? (
                  <Text style={styles.note}>{`And ${errors.length - SHOWN_ERRORS} more rows.`}</Text>
                ) : null}
              </View>
            ) : null}
            <InsetTitle title="All rows" tight />
            <Card flush>
              {steps.rows.map((row) => (
                <Row key={row.recordOrdinal} row={row} />
              ))}
              <LoadMore more={steps.more} load={steps.showMore} testID="bank-rows-more" />
              {preview.rows.length ? null : <Text style={styles.empty}>There is no row on this page.</Text>}
            </Card>
            {/* The pages and the tick stand under the last row: nobody ticks rows that were not shown */}
            {!steps.more && (bank.page > 1 || preview.hasMore) ? (
              <View style={styles.pages}>
                {bank.page > 1 ? (
                  <TextButton label="Earlier rows" icon={icons.previous} onPress={bank.previousPage} />
                ) : null}
                <Text accessibilityLiveRegion="polite" style={styles.note}>{`Page ${bank.page}`}</Text>
                {preview.hasMore && preview.nextPageCursor ? (
                  <TextButton label="More rows" icon={icons.open} onPress={bank.nextPage} />
                ) : null}
              </View>
            ) : null}
            {errors.length || steps.more ? null : (
              <View>
                <View style={[styles.wide, styles.tick]}>
                  <Tick label="I checked the columns and all rows" on={bank.confirmed} onChange={bank.setConfirmed} />
                </View>
                {tried && !bank.confirmed ? <Text style={styles.wrong}>Tick this first, then bring the file in.</Text> : null}
              </View>
            )}
          </>
        )}
      </View>
      <ReasonSheet
        open={why && bank.usedBefore}
        title="Bring this file in again?"
        label="Why do you bring it in again?"
        detail="This file was brought in before. The same lines can then stand there twice."
        minLength={expenseLimits.reasonMin}
        maxLength={expenseLimits.reasonMax}
        confirmLabel="Bring in again"
        confirmIcon={icons.check}
        danger={false}
        busy={bringing}
        busyLabel="Bringing it in…"
        error={bank.error || undefined}
        draft={bank.reason}
        onDraft={bank.setReason}
        onConfirm={(words) => void bank.bringIn(words)}
        onClose={() => setWhy(false)}
      />
    </PageFrame>
  );
}

function Row({ row }: { row: StatementRow }) {
  const words = [row.description, row.reference].filter(Boolean).join(", ");
  return (
    <View accessible style={styles.row}>
      <View style={styles.rowWords}>
        <Text style={styles.rowTitle}>{words || "No text"}</Text>
        <Text style={styles.note}>{`Row ${row.recordOrdinal}, ${formatWorkDate(row.bookedDate)}`}</Text>
      </View>
      <Text style={styles.rowTitle}>{formatExactMoney(row.signedAmountMinor, row.currency)}</Text>
    </View>
  );
}

const SHOWN_ERRORS = 20;

const styles = StyleSheet.create({
  page: { padding: space.lg, paddingBottom: space.xxl, gap: space.lg },
  intro: { flexDirection: "row", alignItems: "center", gap: space.md },
  introWords: { ...text.note, color: color.ink, flex: 1 },
  list: { gap: space.md },
  link: { alignSelf: "flex-start" },
  note: { ...text.note, color: color.sub },
  wrong: { ...text.metaStrong, color: color.danger },
  column: { paddingVertical: space.xs },
  columnName: { ...text.metaStrong, color: color.sub },
  columnWords: { ...text.body, color: color.ink },
  // White rows go from side to side, as on the page of an expense
  wide: { marginHorizontal: -space.lg, borderBottomWidth: border.line, borderBottomColor: color.line },
  tick: { borderTopWidth: border.line, borderTopColor: color.line, borderBottomWidth: 0 }, // the line below is in the row
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.md,
    minHeight: size.row,
    paddingVertical: space.sm,
    paddingHorizontal: space.lg,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  rowWords: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: "45%" }, // the amount goes below only with large text,
  rowTitle: { ...text.rowTitle, color: color.ink },
  empty: { ...text.note, color: color.sub, padding: space.lg },
  pages: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: space.md },
});
