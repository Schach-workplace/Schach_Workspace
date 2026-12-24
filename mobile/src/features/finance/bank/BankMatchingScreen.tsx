// No drawing: follows Tasks for the list, and ExpenseDetail with ApproveSheet and RejectSheet for one line
// M5-T11.7: which bank line belongs to which paid expense. Match, no match and undo each ask why.
import { router } from "expo-router";
import { useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import type { StatementImport } from "../../../../../shared/finance/assistanceIntent";
import { formatExactMoney } from "../../../../../shared/finance/money";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { FactRow } from "../../../ui/FactRow";
import { FilterChip } from "../../../ui/FilterChip";
import { FoldCard } from "../../../ui/FoldCard";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { RadioRow } from "../../../ui/RadioRow";
import { ReasonSheet } from "../../../ui/ReasonSheet";
import { ScreenState } from "../../../ui/ScreenState";
import { BigAmount } from "../BigAmount";
import { InsetTitle } from "../InsetTitle";
import { SelectField } from "../../../ui/SelectField";
import { ShareCheckSheet } from "../../../ui/ShareCheckSheet";
import { TextButton } from "../../../ui/TextButton";
import { border, color, space, text } from "../../../ui/theme";
import { Tick } from "../../../ui/Tick";
import { Timeline } from "../../../ui/Timeline";
import { useTextSize } from "../../../ui/useMotion";
import { formatWorkDate } from "../../../workDates";
import { expenseLimits } from "../../expenses/expenseRules";
import { notAvailableText } from "../../shell/accessRule";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { WorkData } from "../../shell/workspaceTypes";
import { instantDay } from "../../tasks/taskDetailWords";
import { TaskChoiceSheet } from "../../tasks/TaskChoiceSheet";
import {
  fittingExpenses,
  lineName,
  lineState,
  matchOf,
  useBankLines,
  useLineDecision,
  useLineHistory,
  useShareStatement,
  type BankLine,
  type LineAnswer,
  type LineFilter,
  type LineState,
} from "./useBankMatching";

const PAGE = { page: "/finance/assistance", title: "Bank matching", offlineTitle: "Bank matching needs internet" };
const SUGGESTED: Record<string, string> = {
  exact_amount_date: "Suggested: same amount and date",
  exact_payment_reference: "Suggested: same payment reference",
};
const STATE_WORD: Record<LineState, string> = { open: "Open", matched: "Matched", aside: "Set aside" };
const ACTION_WORD: Record<string, string> = { match: "Matched", unmatch: "Match undone", dismiss: "Set aside" };
const DONE: Record<LineAnswer, { title: string; detail: string }> = {
  match: { title: "Bank line matched", detail: "The expense itself did not change." },
  aside: { title: "Bank line set aside", detail: "You find it under Set aside." },
  undo: { title: "Match undone", detail: "The bank line is open again." },
};

export type BankMatchingScreenProps = {
  work: WorkData;
  importId?: string;
  rowId?: string; // from the Inbox
};

export function BankMatchingScreen({ work, importId = "", rowId = "" }: BankMatchingScreenProps) {
  const { company } = useWorkspace();
  const { large } = useTextSize();
  const say = useMessage();
  const [file, setFile] = useState(importId);
  // The line of a link can be matched already, so then every line is read
  const [filter, setFilter] = useState<LineFilter>(rowId ? "all" : "open");
  const [opened, setOpened] = useState(rowId);
  const [fromLink, setFromLink] = useState(!!rowId); // then the arrow leaves the page
  const [choosing, setChoosing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const bank = useBankLines(file, filter);
  const { files, lines, allocations, denied, failed, reload } = bank;
  const zone = work.company.timezone || "Asia/Kolkata";
  const [now] = useState(() => new Date());
  const currency = work.company.currency || "INR";
  const nameOf = (one: StatementImport) =>
    `${instantDay(one.createdAt, zone, now)}, ${one.rowCount} ${one.rowCount === 1 ? "line" : "lines"}`;
  const statement = files?.find((one) => one.id === file);
  const toFile = () => router.push({ pathname: "/finance/assistance", params: { company, tool: "statement" } });

  if (denied)
    return (
      <PageFrame {...PAGE}>
        <ScreenState icon={icons.lock} title="You cannot open bank lines" detail={notAvailableText} />
      </PageFrame>
    );

  const line = opened ? lines?.find((one) => one.row.id === opened) : undefined;
  const close = () => {
    setOpened("");
    if (fromLink) setFilter("open");
    setFromLink(false);
  };
  if (line)
    return (
      <LinePage
        key={line.row.id}
        line={line}
        bank={bank}
        work={work}
        zone={zone}
        now={now}
        onBack={fromLink ? undefined : close}
        onDone={(answer) => {
          say({ kind: "done", ...DONE[answer] });
          close();
          reload();
        }}
      />
    );
  if (opened && !failed)
    return (
      <PageFrame {...PAGE} onBack={fromLink ? undefined : close}>
        {lines ? (
          <ScreenState
            icon={icons.info}
            title="This bank line is not in this list any more"
            detail="Somebody matched it, set it aside or opened it again."
            action={{ label: "Look at the bank lines", onPress: close }}
          />
        ) : (
          <Loading label="Loading the bank line" />
        )}
      </PageFrame>
    );

  function empty() {
    if (failed)
      return (
        <ScreenState
          icon={icons.failed}
          title="The bank lines did not load"
          detail="Check your connection, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: reload }}
        />
      );
    if (!files || !lines) return <Loading label="Loading the bank lines" />;
    if (!files.length)
      return (
        <ScreenState
          icon={icons.sheetFile}
          title="No bank file yet"
          detail="Bring in a CSV file from your bank first."
          action={{ label: "Bring in a bank file", icon: icons.upload, onPress: toFile }}
        />
      );
    if (filter === "open")
      return <ScreenState icon={icons.done} title="No open lines" detail="Every bank line has an answer." />;
    return (
      <ScreenState
        icon={icons.sheetFile}
        title={filter === "matched" ? "Nothing is matched yet" : filter === "aside" ? "Nothing is set aside" : "No bank lines"}
        detail="Look at the open lines."
        action={{ label: "Open lines", onPress: () => setFilter("open") }}
      />
    );
  }

  return (
    <PageFrame
      {...PAGE}
      scroll={false}
      actions={
        statement && !failed
          ? [{ icon: icons.share, label: "Share this bank file", onPress: () => setSharing(true), testID: "bank-share" }]
          : []
      }
    >
      <FlatList
        testID="bank-lines"
        data={failed ? [] : (lines ?? [])}
        keyExtractor={(one) => one.row.id}
        initialNumToRender={12}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          files?.length ? (
            <View style={styles.head}>
              <SelectField
                label="Bank file"
                value={statement ? nameOf(statement) : "All files"}
                onPress={() => setChoosing(true)}
              />
              <ChoiceSwitch<LineFilter>
                label="Which lines"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "open", label: "Open" },
                  { value: "matched", label: "Matched" },
                  { value: "all", label: "All" },
                ]}
              />
              <View style={styles.chips}>
                <FilterChip
                  label="Set aside"
                  on={filter === "aside"}
                  testID="bank-aside"
                  onPress={() => setFilter(filter === "aside" ? "open" : "aside")}
                />
                <TextButton label="Bring in a file" icon={icons.upload} onPress={toFile} />
              </View>
              {lines && !failed ? (
                <Text accessibilityLiveRegion="polite" testID="bank-count" style={styles.count}>
                  {countOf(filter, lines.length)}
                </Text>
              ) : null}
            </View>
          ) : undefined
        }
        renderItem={({ item, index }) => {
          const { row } = item;
          const sum = <Text style={styles.amount}>{formatExactMoney(row.signedAmountMinor, row.currency)}</Text>;
          return (
            <ListRow
              first={index === 0}
              title={lineName(item)}
              second={
                <>
                  <Text style={styles.second}>
                    {`${formatWorkDate(row.bookedDate)}, ${STATE_WORD[lineState(item, allocations)]}`}
                  </Text>
                  {large ? sum : null}
                </>
              }
              // Large words leave no room beside them, as on Finance
              trail={large ? undefined : sum}
              spokenLabel={`${lineName(item)}, ${formatExactMoney(row.signedAmountMinor, row.currency)}, ${formatWorkDate(row.bookedDate)}, ${STATE_WORD[lineState(item, allocations)]}`}
              testID="bank-line"
              onPress={() => setOpened(row.id)}
            />
          );
        }}
        ListEmptyComponent={empty()}
      />
      <TaskChoiceSheet
        open={choosing}
        title="Bank file"
        none="All files"
        choices={(files ?? []).map((one) => ({
          id: one.id,
          label: nameOf(one),
          detail: `Out ${formatExactMoney(one.totals.debit, currency)}, in ${formatExactMoney(one.totals.credit, currency)}`,
        }))}
        value={file ? [file] : []}
        onChange={([id = ""]) => setFile(id)}
        onClose={() => setChoosing(false)}
      />
      {statement ? (
        <ShareFile key={statement.id} statement={statement} open={sharing} onClose={() => setSharing(false)} />
      ) : null}
    </PageFrame>
  );
}

function countOf(filter: LineFilter, count: number): string {
  const lines = `${count} ${filter === "open" ? "open " : ""}${count === 1 ? "line" : "lines"}`;
  return filter === "matched" ? `${lines} matched` : filter === "aside" ? `${lines} set aside` : lines;
}

type ShareFileProps = { statement: StatementImport; open: boolean; onClose: () => void };

function ShareFile({ statement, open, onClose }: ShareFileProps) {
  const [ticked, setTicked] = useState(false);
  const [asked, setAsked] = useState(false);
  const close = () => {
    setTicked(false);
    setAsked(false);
    onClose();
  };
  const file = useShareStatement(statement, close);
  return (
    <ShareCheckSheet
      open={open}
      contents={[
        `${statement.rowCount} bank ${statement.rowCount === 1 ? "line" : "lines"}`,
        "Dates, amounts, texts and references",
      ]}
      busy={file.busy}
      error={file.error || (asked && !ticked ? "Tick that you checked who gets the file." : undefined)}
      onShare={() => {
        setAsked(true);
        if (ticked) void file.share();
      }}
      onClose={() => {
        file.forgetError();
        close();
      }}
    >
      <View style={styles.tick}>
        <Tick label="I checked the file and who gets it" on={ticked} onChange={setTicked} />
      </View>
    </ShareCheckSheet>
  );
}

type LinePageProps = {
  line: BankLine;
  bank: Pick<ReturnType<typeof useBankLines>, "allocations" | "expenses">;
  work: WorkData;
  zone: string;
  now: Date;
  onBack?: () => void;
  onDone: (answer: LineAnswer) => void;
};

function LinePage({ line, bank, work, zone, now, onBack, onDone }: LinePageProps) {
  const { company } = useWorkspace();
  const say = useMessage();
  const { row, suggestions } = line;
  const match = matchOf(line, bank.allocations);
  const state = lineState(line, bank.allocations);
  const decision = useLineDecision(line, match, onDone);
  const [asking, setAsking] = useState<LineAnswer | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const history = useLineHistory(row.id, historyOpen);
  const fits = match ? [] : fittingExpenses(line, bank.expenses);
  const expense = fits.find(({ id }) => id === decision.selected);
  const moneyIn = row.signedAmountMinor >= 0;
  const matched = match && work.expenses.find(({ id }) => id === match.expenseId);
  const amount = formatExactMoney(row.signedAmountMinor, row.currency);
  const ask = (answer: LineAnswer) => {
    decision.forgetError();
    setAsking(answer);
  };
  const nameOf = (id = "") => work.people.find((one) => one.id === id)?.name;

  return (
    <PageFrame
      {...PAGE}
      title="Bank line"
      onBack={onBack}
      strip={
        // A line that is set aside and fits nothing has nothing to press
        decision.unsure || state !== "aside" || fits.length ? (
          <ActionStrip
            aboveTabs
            note={
              decision.unsure
                ? "No answer yet"
                : fits.length && !expense
                  ? "Choose the expense that belongs to it"
                  : undefined
            }
            noteIcon={icons.record}
          >
            {decision.unsure ? (
              <Button
                kind="primary"
                label="Try again"
                icon={icons.retry}
                busy={decision.busy}
                busyLabel="Sending…"
                onPress={() => void decision.tryAgain()}
              />
            ) : match ? (
              <Button label="Undo match" icon={icons.undo} testID="bank-undo" onPress={() => ask("undo")} />
            ) : (
              <>
                {state === "aside" ? null : (
                  <Button label="No match" icon={icons.close} testID="bank-no-match" onPress={() => ask("aside")} />
                )}
                {fits.length ? (
                  <Button
                    kind="primary"
                    label="Match"
                    icon={icons.check}
                    testID="bank-match"
                    onPress={() => {
                      if (expense) ask("match");
                      else say({ kind: "missing", title: "Choose an expense first", detail: "Then match the bank line." });
                    }}
                  />
                ) : null}
              </>
            )}
          </ActionStrip>
        ) : undefined
      }
    >
      <View testID="bank-line-page" style={styles.page}>
        {decision.unsure ? (
          <Notice
            kind="red"
            icon={icons.lock}
            text="We do not know if your answer was saved. Try again is safe: it is never saved twice."
          />
        ) : null}
        {decision.error && !asking ? <Notice kind="red" text={decision.error} /> : null}
        <View>
          <BigAmount value={amount} />
          <Text style={styles.count}>{`${moneyIn ? "Money in" : "Money out"}, ${STATE_WORD[state].toLowerCase()}`}</Text>
        </View>
        <View style={styles.wide}>
          <FactRow icon={icons.date} label="Date" value={formatWorkDate(row.bookedDate)} />
          <FactRow icon={icons.description} label="Text" value={row.description || "None"} />
          <FactRow icon={icons.tag} label="Reference" value={row.reference || "None"} />
        </View>
        {match ? (
          <Card>
            <Text style={styles.name}>{matched?.title ?? "A paid expense"}</Text>
            <Text style={styles.second}>{`Why: ${match.reason}`}</Text>
            <TextButton
              label="Open expense"
              style={styles.link}
              onPress={() => router.push({ pathname: "/expense/[id]", params: { id: match.expenseId, company } })}
            />
          </Card>
        ) : fits.length ? (
          <View>
            <InsetTitle title="Paid expenses with this amount" tight />
            <View style={styles.wide}>
              {fits.map((one) => {
                const why = suggestions.find(({ expenseId }) => expenseId === one.id)?.reason;
                return (
                  <RadioRow
                    key={one.id}
                    label={one.title}
                    detail={why ? (SUGGESTED[why] ?? "Suggested") : formatExactMoney(one.amountMinor, one.currency)}
                    selected={one.id === decision.selected}
                    onPress={() => decision.setSelected(one.id)}
                  />
                );
              })}
            </View>
          </View>
        ) : (
          <Notice
            text={
              moneyIn
                ? "This is money that came in. Only money that went out can be matched with an expense."
                : "No paid expense has exactly this amount. Mark the expense as paid first, or answer No match."
            }
          />
        )}
        <FoldCard
          title="History"
          summary={historyOpen ? undefined : "Who matched it, undid it or set it aside"}
          open={historyOpen}
          onToggle={() => setHistoryOpen(!historyOpen)}
        >
          {history.failed ? (
            <Notice kind="red" text="The history did not load." action={{ label: "Try again", onPress: history.reload }} />
          ) : !history.decisions ? (
            <Loading label="Loading the history" />
          ) : history.decisions.length ? (
            <Timeline
              items={history.decisions.map((one, at) => ({
                id: one.id ?? String(at),
                title: ACTION_WORD[one.action] ?? "Changed",
                person: nameOf(one.actorId),
                time: one.createdAt ? instantDay(one.createdAt, zone, now) : undefined,
                detail: one.reason,
              }))}
            />
          ) : (
            <Text style={styles.second}>Nothing happened yet.</Text>
          )}
        </FoldCard>
      </View>

      <ReasonSheet
        open={asking === "match" && !!expense}
        title="Match these two?"
        label="Why do they belong together?"
        detail={expense ? `${amount} and ${expense.title}. Nothing is paid by it.` : undefined}
        minLength={expenseLimits.reasonMin}
        maxLength={expenseLimits.reasonMax}
        confirmLabel="Match"
        confirmIcon={icons.check}
        danger={false}
        busy={decision.busy}
        busyLabel="Matching…"
        error={decision.error || undefined}
        draft={decision.reason}
        onDraft={decision.setReason}
        onConfirm={(why) => {
          if (expense) void decision.match(expense, why);
        }}
        onClose={() => setAsking(null)}
      />
      <ReasonSheet
        open={asking === "aside"}
        title="Set this line aside?"
        label="Why does no expense belong to it?"
        detail="It leaves the open lines. You can still match it later."
        minLength={expenseLimits.reasonMin}
        maxLength={expenseLimits.reasonMax}
        confirmLabel="Set aside"
        confirmIcon={icons.close}
        danger={false}
        busy={decision.busy}
        busyLabel="Saving…"
        error={decision.error || undefined}
        draft={decision.reason}
        onDraft={decision.setReason}
        onConfirm={(why) => void decision.setAside(why)}
        onClose={() => setAsking(null)}
      />
      <ReasonSheet
        open={asking === "undo" && !!match}
        title="Undo this match?"
        label="Why do you undo it?"
        detail="The bank line is open again. The expense stays paid."
        minLength={expenseLimits.reasonMin}
        maxLength={expenseLimits.reasonMax}
        confirmLabel="Undo match"
        confirmIcon={icons.undo}
        busy={decision.busy}
        busyLabel="Undoing…"
        error={decision.error || undefined}
        draft={decision.undoReason}
        onDraft={decision.setUndoReason}
        onConfirm={(why) => void decision.undo(why)}
        onClose={() => setAsking(null)}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  list: { flexGrow: 1 },
  head: { padding: space.lg, gap: space.md },
  chips: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: space.md },
  count: { ...text.note, color: color.sub },
  second: { ...text.meta, color: color.sub },
  amount: { ...text.rowTitle, color: color.ink },
  page: { padding: space.lg, paddingBottom: space.xxl, gap: space.lg },
  tick: { marginHorizontal: -space.lg }, // the row has its own sides
  // White rows go from side to side, as on the page of an expense
  wide: { marginHorizontal: -space.lg, borderBottomWidth: border.line, borderBottomColor: color.line },
  name: { ...text.rowTitle, color: color.ink },
  link: { alignSelf: "flex-start", marginTop: space.sm },
});
