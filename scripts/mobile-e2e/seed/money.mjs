// Part 3: expenses, a department over its budget, a goal with history and a saved report.
import { COMPANIES } from "../guard.mjs";
import { day, daysAgo, ZONE } from "./dates.mjs";

const C = `/companies/${COMPANIES.schach}`;
const CATEGORY = { travel: "c-schach-category-3", people: "c-schach-category-6" };

async function submitted(session, fields) {
  const { id } = await session.post(`${C}/expenses`, { projectId: "", taskId: "", description: "", ...fields });
  const { expense } = await session.get(`${C}/expenses/${id}`);
  if (expense.status === "draft") await session.post(`${C}/expenses/${id}/transition`, { version: expense.version, action: "submit", note: "" });
  return id;
}

export async function seedMoney({ step, as, founder }) {
  await step("money", "two expenses that look the same", async () => {
    const sameer = await as("sameer");
    const ids = [];
    // The same number twice is refused by the server, so one digit is different.
    for (const [index, invoiceNumber] of ["BOT-44718", "BOT-44719"].entries()) {
      ids.push(
        await submitted(sameer, {
          retryKey: `e2e-double-${index + 1}`,
          departmentId: "d-sales",
          categoryId: CATEGORY.travel,
          title: "Taxi to the customer in Pune",
          vendor: "Blue Orbit Travels",
          invoiceNumber,
          expenseDate: day(-2 + index),
          amountMinor: 184_500,
          receiptExceptionReason: "The driver had no printed receipt.",
        }),
      );
    }
    const finance = await as("finance");
    const { expense } = await finance.get(`${C}/expenses/${ids[1]}`);
    const { items } = await finance.post(`${C}/finance/duplicate-candidates/review`, { retryKey: "e2e-double-review", sourceKind: "expense", sourceId: ids[1], expectedVersion: expense.version });
    if (Array.isArray(items) && items.length === 0) throw new Error("the server did not see the two expenses as a double pair");
    return ids;
  });

  await step("money", "a department over its budget", async () => {
    const id = await submitted(await as("sana"), {
      retryKey: "e2e-over-budget",
      departmentId: "d-people",
      categoryId: CATEGORY.people,
      title: "Training week for all teams",
      vendor: "Lotus Training Centre",
      invoiceNumber: "LTC-2093",
      expenseDate: day(-1),
      amountMinor: 52_000_000,
      receiptExceptionReason: "The paper invoice is with the accountant.",
    });
    const { expense } = await founder.get(`${C}/expenses/${id}`);
    if (expense.status === "submitted") {
      await founder.post(`${C}/expenses/${id}/transition`, { version: expense.version, action: "approve", note: "The accountant has shown me the paper invoice.", overrideReason: "The training is required by the safety law." });
    }
    return id;
  });

  // The phone flow finance/new-expense-states enters the same invoice again. A draft, so that no list of open claims changes.
  await step("flows", "an expense with the invoice INV-1 of SafeWorks", async () => {
    const sameer = await as("sameer");
    const fields = { retryKey: "e2e-safeworks", projectId: "", taskId: "", description: "", departmentId: "d-sales", categoryId: CATEGORY.travel, title: "Safety nets", vendor: "SafeWorks", invoiceNumber: "INV-1" };
    return (await sameer.post(`${C}/expenses`, { ...fields, expenseDate: day(-3), amountMinor: 96_000, receiptExceptionReason: "The paper receipt is in the office." })).id;
  });

  // Nobody may approve their own expense, and the phone shows that (finance/decide-states)
  await step("flows", "an expense that the founder sent", () =>
    submitted(founder, {
      retryKey: "e2e-founder-expense",
      departmentId: "d-sales",
      categoryId: CATEGORY.travel,
      title: "Train to the customer in Nashik",
      vendor: "Western Rail",
      invoiceNumber: "WR-3308",
      expenseDate: day(-1),
      amountMinor: 64_000,
      receiptExceptionReason: "The ticket was only on the phone of the guard.",
    }),
  );

  // The expenses of the first demo data are written into the database without an entry in "Needs your answer".
  // The test of the actions in the Inbox needs one with a title of its own, sent the normal way
  await step("flows", "an expense for the actions in the Inbox", async () =>
    submitted(await as("sameer"), {
      retryKey: "e2e-inbox-expense",
      departmentId: "d-sales",
      categoryId: CATEGORY.travel,
      title: "Parking at the customer in Thane",
      vendor: "Thane Parking",
      invoiceNumber: "TP-5120",
      expenseDate: day(-1),
      amountMinor: 42_000,
      receiptExceptionReason: "The machine had no paper for the receipt.",
    }),
  );

  await step("money", "a goal with twelve weeks of history and a task", async () => {
    const values = [9.8, 9.6, 9.7, 9.3, 9.1, 8.7, 8.9, 8.1, 7.6, 7.0, 6.4, 5.9];
    const moment = (index) => daysAgo((values.length - 1 - index) * 7 + 1);
    const created = await founder.post(`${C}/goals`, {
      retryKey: "e2e-goal",
      name: "Welds that must be done again",
      description: "Share of all welds that fail the first test.",
      ownerId: "u-head",
      departmentId: "d-eng",
      unit: "%",
      baseline: 10,
      target: 4,
      dueDate: day(90),
      taskIds: ["t-005"],
      initialMeasurement: { value: values[0], effectiveAt: moment(0), reason: "First count" },
    });
    let version = created.goalVersion;
    for (let index = 1; index < values.length; index += 1) {
      const result = await founder.post(`${C}/goals/${created.id}/measurements`, {
        retryKey: `e2e-goal-${index}`,
        expectedVersion: version,
        value: values[index],
        effectiveAt: moment(index),
        reason: "Weekly count",
      });
      version = result.goalVersion;
    }
    return created.id;
  });

  await step("money", "a saved report with one copy", async () => {
    const { definition } = await founder.post(`${C}/reports/definitions`, {
      retryKey: "e2e-report",
      configuration: { name: "Team work of last week", basis: "task_history_v1", filters: {}, periodRule: "previous_week", timezonePolicy: "explicit", reportZone: ZONE, recipientIds: ["u-ceo"] },
    });
    await founder.post(`${C}/reports/definitions/${definition.id}/generate`, { retryKey: "e2e-report-copy", expectedVersion: definition.version });
    return definition.id;
  });
}
