// M4-T09.2: everything that waits for the decision of this person: tasks, and expenses for people who may
// approve them.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { formatExactMoney } from "../../../../shared/finance/money";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { LoadMore, useRowsInSteps } from "../../ui/loadMore";
import { useMessage } from "../../ui/Message";
import { Meta } from "../../ui/Meta";
import { ScreenState } from "../../ui/ScreenState";
import { SectionTitle } from "../../ui/SectionTitle";
import { StatusBox } from "../../ui/StatusBox";
import { space } from "../../ui/theme";
import { expenseRights } from "../expenses/expenseRules";
import { PageFrame } from "../shell/PageFrame";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData } from "../shell/workspaceTypes";
import { failedMessage } from "./taskErrors";

/** The same rule as the choice "To review" on Tasks: only what waits for this person, not for every leader. */
export function waitingForMe(work: WorkData) {
  const { me } = work;
  return {
    tasks:
      me.role === "viewer"
        ? []
        : work.tasks.filter(
            (task) => task.status === "in_review" && task.reviewerId === me.id && task.ownerId !== me.id,
          ),
    expenses: work.expenses.filter((expense) => expenseRights(expense, me).canReview),
  };
}

/** The picture counts the tasks. The expenses have their own heading, and are counted only when they stand alone. */
export function waitingWords(tasks: number, expenses: number): string {
  const count = tasks || expenses;
  const word = tasks ? "task" : "expense";
  return count ? `${count} ${count === 1 ? `${word} is` : `${word}s are`} waiting for you` : "";
}

const NOTHING: ReturnType<typeof waitingForMe> = { tasks: [], expenses: [] };

export function ReviewListScreen() {
  const w = useWorkspace();
  const say = useMessage();
  const [refreshing, setRefreshing] = useState(false);
  const { company, work } = w;
  const { tasks, expenses } = work ? waitingForMe(work) : NOTHING;
  // One count for both lists, so that new rows always come at the end of the page
  const steps = useRowsInSteps([...tasks, ...expenses]);
  if (!work) return null; // the check of the access stands in front of this page
  const shownTasks = tasks.slice(0, steps.rows.length);
  const shownExpenses = expenses.slice(0, steps.rows.length - shownTasks.length);
  const nameOf = (id: string) => work.people.find((person) => person.id === id)?.name;

  async function refresh() {
    setRefreshing(true);
    try {
      await w.refresh();
    } catch (error) {
      say(failedMessage(error, "Requests not updated", () => void refresh()));
    }
    setRefreshing(false);
  }

  return (
    <PageFrame
      page="/task/review-list"
      title="Requests to review"
      subtitle={waitingWords(tasks.length, expenses.length) || undefined}
      offlineTitle="Requests need internet"
      onRefresh={() => void refresh()}
      refreshing={refreshing}
    >
      {tasks.length || expenses.length ? (
        <View style={styles.page}>
          {shownTasks.map((task, at) => {
            const owner = nameOf(task.ownerId);
            return (
              <ListRow
                key={task.id}
                first={at === 0}
                title={task.title}
                lead={<StatusBox of="review" />}
                second={owner ? <Meta icon={icons.person}>{owner}</Meta> : undefined}
                spokenLabel={[task.title, owner].filter(Boolean).join(", ")}
                testID="review-task"
                onPress={() => router.push({ pathname: "/task/[id]", params: { id: task.id, company } })}
              />
            );
          })}
          {shownExpenses.length ? (
            <>
              <SectionTitle title="Expenses" />
              {shownExpenses.map((expense, at) => {
                const owner = nameOf(expense.createdBy);
                const amount = formatExactMoney(expense.amountMinor, expense.currency);
                return (
                  <ListRow
                    key={expense.id}
                    first={at === 0}
                    title={expense.title}
                    lead={<StatusBox of="approval" />}
                    second={
                      <>
                        <Meta icon={icons.expense}>{amount}</Meta>
                        {owner ? <Meta icon={icons.person}>{owner}</Meta> : null}
                      </>
                    }
                    spokenLabel={[expense.title, amount, owner].filter(Boolean).join(", ")}
                    testID="review-expense"
                    onPress={() => router.push({ pathname: "/expense/[id]", params: { id: expense.id, company } })}
                  />
                );
              })}
            </>
          ) : null}
          <LoadMore more={steps.more} load={steps.showMore} testID="review-more" />
        </View>
      ) : (
        <ScreenState
          icon={icons.review}
          title="Nothing to review"
          detail="Work that waits for your answer stands here."
        />
      )}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: space.xl },
});
