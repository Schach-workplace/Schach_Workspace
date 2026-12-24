// No drawing: follows TaskDetail (what happened)
// M5-T08.4 (G-FIN-C20): who changed what in finance, the newest first. The server gives at most the last 1,000.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { FINANCE_CURRENCIES, formatExactMoney } from "../../../../../shared/finance/money";
import { useExecutionRead } from "../../../execution";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useAutoMore } from "../../../ui/loadMore";
import { ScreenState } from "../../../ui/ScreenState";
import { color, space, text } from "../../../ui/theme";
import { Timeline } from "../../../ui/Timeline";
import { notAvailableText } from "../../shell/accessRule";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { deadlineText } from "../../tasks/taskDetailWords";
import { actionLook, changeWords, withoutTitle } from "./historyWords";

interface FinanceEvent {
  id: string;
  entityId: string;
  entityType: string;
  departmentId: string;
  userId: string;
  action: string;
  detail: string;
  createdAt: string;
}
interface Answer {
  financeEvents: FinanceEvent[];
  people: { id: string; name: string }[];
}

export type FinanceHistoryScreenProps = {
  departmentId?: string; // only this department
  personal?: boolean; // only the own expenses
};

const STEP = 30;

export function FinanceHistoryScreen(props: FinanceHistoryScreenProps) {
  const w = useWorkspace();
  return <History key={[w.company, w.session?.user.id, w.policyEpoch, w.work?.readBasis].join(":")} {...props} />;
}

function History({ departmentId = "", personal: asked = false }: FinanceHistoryScreenProps) {
  const w = useWorkspace();
  const { work } = w;
  const allowed = !!work && work.me.role !== "viewer" && work.financeScope !== "none";
  const query = useExecutionRead<Answer>("/finance/events", allowed);
  // The last answer stays in view while the list reads itself again, and goes away with an error
  const [shown, setShown] = useState<Answer>();
  if (query.data && query.data !== shown) setShown(query.data);
  if (query.error && shown) setShown(undefined);
  const [limit, setLimit] = useState(STEP);
  const [pulled, setPulled] = useState(false);
  if (pulled && !query.loading) setPulled(false);

  const personal = asked || work?.financeScope === "personal";
  const department = !personal && work?.financeScope === "department" ? work.me.departmentId : departmentId;
  const expenses = new Map(
    (work?.expenses ?? [])
      .filter(({ createdBy }) => !personal || createdBy === w.session?.user.id)
      .map((one) => [one.id, one]),
  );
  const events = (shown?.financeEvents ?? []).filter(
    (one) =>
      (!department || one.departmentId === department) &&
      (!personal || (one.entityType === "expense" && expenses.has(one.entityId))),
  );
  const names = new Map(shown?.people.map(({ id, name }) => [id, name]));
  const now = new Date();
  const zone = work?.company.timezone || "UTC";
  const currency = FINANCE_CURRENCIES.find((one) => one === work?.company.currency) ?? "INR";

  return (
    <PageFrame
      page="/finance/history"
      title="Finance history"
      subtitle={
        personal ? "Only my expenses" : work?.departments.find(({ id }) => id === department)?.name
      }
      offlineTitle="The history needs internet"
      onRefresh={() => {
        setPulled(true);
        query.retry();
      }}
      refreshing={pulled}
      testID="finance-history"
    >
      {work && !allowed ? (
        <ScreenState
          icon={icons.lock}
          title="You cannot see money"
          detail="Your role has no right to Finance. Ask an admin when you need it."
        />
      ) : query.denied ? (
        <ScreenState icon={icons.lock} title="History not available" detail={notAvailableText} />
      ) : query.error ? (
        <ScreenState
          icon={icons.failed}
          title="The history did not load"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: query.retry }}
        />
      ) : !shown ? (
        <Loading label="Loading the history" />
      ) : !events.length ? (
        <ScreenState
          icon={icons.history}
          title="Nothing happened yet"
          detail="Changes of expenses and budgets will stand here."
        />
      ) : (
        <>
          <Timeline
            items={events.slice(0, limit).map((one) => {
              const { title, icon, of } = actionLook(one.action);
              const expense = one.entityType === "expense" ? expenses.get(one.entityId) : undefined;
              const words = changeWords(one.detail, (minor, named) =>
                formatExactMoney(minor, FINANCE_CURRENCIES.find((known) => known === named) ?? expense?.currency ?? currency));
              return {
                id: one.id,
                title,
                icon,
                of,
                person: names.get(one.userId) ?? "Someone",
                time: deadlineText({ deadlineMode: "timed", dueAt: one.createdAt }, zone, now),
                detail: [expense?.title, withoutTitle(words, expense?.title)].filter(Boolean).join(". "),
                onPress: expense
                  ? () => router.push({ pathname: "/expense/[id]", params: { company: w.company, id: expense.id } })
                  : undefined,
              };
            })}
          />
          <View style={styles.end}>
            {events.length > limit ? (
              <More load={() => setLimit((count) => count + STEP)} />
            ) : (
              <Text style={styles.note}>The app shows the last 1,000 changes at most.</Text>
            )}
          </View>
        </>
      )}
    </PageFrame>
  );
}

/** Stands inside the page, because only there it knows where the end is. */
function More({ load }: { load: () => void }) {
  useAutoMore({ more: true, busy: false, failed: false, load });
  return <Button label="Show more" icon={icons.expand} testID="history-more" onPress={load} />;
}

const styles = StyleSheet.create({
  end: { padding: space.lg, paddingBottom: space.xxl, alignItems: "center" },
  note: { ...text.meta, color: color.sub, textAlign: "center" },
});
