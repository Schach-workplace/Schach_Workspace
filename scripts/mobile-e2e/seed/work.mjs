// Part 2: tasks, templates, a milestone, requests, guides and a development plan.
import { COMPANIES } from "../guard.mjs";
import { day } from "./dates.mjs";

const C = `/companies/${COMPANIES.schach}`;
const list = (...texts) => texts.map((text, index) => ({ id: `c${index + 1}`, text, done: false }));

async function patchTask(session, id, fields) {
  const { task } = await session.get(`${C}/tasks/${id}`);
  await session.patch(`${C}/tasks/${id}`, { ...fields, version: task.version });
}

export async function seedWork({ step, as, founder, idOf }) {
  const createTask = async (key, fields) =>
    (await founder.post(`${C}/tasks`, { priority: "medium", status: "todo", departmentId: "d-eng", retryKey: `e2e-${key}`, ...fields })).id;

  await step("work", "a blocked task with a reason", async () => {
    const id = await createTask("blocked", {
      title: "Confirm crane slot for the Phoenix frame lift",
      description: "The lift needs the 60 tonne crane for half a day.",
      ownerId: "u-kabir",
      projectId: "p-phoenix",
      priority: "high",
      startDate: day(-2),
      dueDate: day(2),
      estimatedHours: 4,
    });
    const { task } = await founder.get(`${C}/tasks/${id}`);
    if (task.status !== "blocked") {
      await patchTask(founder, id, { status: "blocked", blockerReason: "The crane company has not confirmed the date yet." });
    }
    return id;
  });

  await step("work", "a task with open and finished checklist items", async () => {
    const checklist = list("Check the weld seams", "Measure the base plate", "Take photos", "Fill in the form", "Send the form to the office");
    checklist[0].done = true;
    checklist[1].done = true;
    return createTask("checklist", {
      title: "Inspect the gearbox housing",
      ownerId: "u-member",
      projectId: "p-phoenix",
      status: "in_progress",
      dueDate: day(1),
      estimatedHours: 6,
      checklist,
    });
  });

  await step("work", "tasks that belong together and wait for each other", async () => {
    const drawings = await createTask("link-1", { title: "Finish the frame drawings", ownerId: "u-member", projectId: "p-phoenix", status: "in_progress", dueDate: day(3), estimatedHours: 10 });
    const order = await createTask("link-2", { title: "Order steel for the frame", ownerId: "u-kabir", projectId: "p-phoenix", dueDate: day(6), estimatedHours: 3, dependencies: [drawings] });
    await createTask("link-3", { title: "Check the bolt list", ownerId: "u-member", projectId: "p-phoenix", dueDate: day(3), estimatedHours: 2, parentId: drawings });
    return [drawings, order];
  });

  await step("work", "a repeating task", () =>
    createTask("repeat", { title: "Check the fire extinguishers", ownerId: "u-rahul", departmentId: "d-mfg", projectId: "p-factory", dueDate: day(2), recurrence: "weekly", estimatedHours: 1 }),
  );

  for (const [key, title, owner] of [
    ["review-1", "Load test report for hoist 3", "u-kabir"],
    ["review-2", "Price comparison for new bearings", "u-member"],
  ]) {
    await step("work", `a task that waits for the founder: ${title}`, async () => {
      const id = await createTask(key, { title, ownerId: owner, reviewerId: "u-founder", requiresApproval: true, status: "in_progress", dueDate: day(1), estimatedHours: 5 });
      const { task } = await founder.get(`${C}/tasks/${id}`);
      if (task.status === "in_progress") await patchTask(await as(owner === "u-kabir" ? "kabir" : "meera"), id, { status: "in_review" });
      return id;
    });
  }

  await step("work", "a person with too much work", async () => {
    const ownerId = await idOf("pooja");
    const titles = ["Calculate the roof beams", "Check the wind load of hall 2", "Update the foundation plan", "Answer the questions of the site team"];
    for (const [index, title] of titles.entries()) {
      await createTask(`busy-${index + 1}`, { title, ownerId, priority: index < 2 ? "high" : "medium", startDate: day(0), dueDate: day(index + 1), estimatedHours: 14 });
    }
    return ownerId;
  });

  await step("work", "two templates", async () => {
    await founder.post(`${C}/task-templates`, {
      retryKey: "e2e-template-task",
      kind: "task",
      name: "Machine inspection",
      description: "The monthly check of one machine.",
      scopeOwnerId: "u-founder",
      scopeDepartmentId: "d-eng",
      defaults: { title: "Inspect machine", description: "Follow the checklist.", priority: "medium", estimatedHours: 3, tags: ["safety"], checklist: ["Switch it off", "Look for oil", "Test the emergency stop"], status: "todo", ownerPolicy: "actor", relativeDueDays: 7 },
    });
    await founder.post(`${C}/task-templates`, {
      retryKey: "e2e-template-checklist",
      kind: "checklist",
      name: "Before a site visit",
      description: "What to take along.",
      scopeOwnerId: "u-founder",
      scopeDepartmentId: "d-eng",
      defaults: { checklist: ["Helmet and shoes", "Drawings", "Charged phone", "Phone number of the site manager"] },
    });
  });

  await step("work", "a milestone", async () => {
    const task = await createTask("milestone", { title: "Prepare the frame for transport", ownerId: "u-kabir", projectId: "p-phoenix", dueDate: day(12), estimatedHours: 8 });
    const { project } = await founder.get(`${C}/projects/p-phoenix`);
    await founder.post(`${C}/projects/p-phoenix/milestones`, {
      retryKey: "e2e-milestone",
      expectedProjectVersion: project.version,
      title: "Frame ready for transport",
      description: "The frame can leave the workshop.",
      ownerId: "u-head",
      reviewerId: "u-founder",
      criteria: [
        { id: "k1", text: "All welds are tested" },
        { id: "k2", text: "The transport is booked" },
      ],
      taskIds: [task],
      dueDate: day(14),
    });
  });

  await step("work", "work requests: open, planned and declined", async () => {
    const neha = await as("neha");
    const arjun = await as("arjun");
    const ask = async (key, title, details, neededBy) =>
      (await neha.post(`${C}/work-requests`, { retryKey: `e2e-request-${key}`, departmentId: "d-eng", title, details, neededBy })).id;
    await ask("open", "Drawing for the customer meeting", "One page with the main sizes of the hoist.", day(5));
    const planned = await ask("planned", "Check the offer for hall 4", "Are the weights in the offer right?", day(8));
    await arjun.post(`${C}/work-requests/${planned}/schedule`, { expectedVersion: 1, assigneeId: "u-kabir", startDate: day(1), dueDate: day(6), estimatedHours: 5, reason: "", requesterReviews: false });
    const declined = await ask("declined", "New colour for the crane model", "The customer asks for blue.", day(4));
    await arjun.post(`${C}/work-requests/${declined}/decline`, { expectedVersion: 1, reason: "The model is already in the paint shop. Please ask for the next one." });
  });

  await step("work", "guides: one published, one waits for a review", async () => {
    const sana = await as("sana");
    const write = (key, title, body) =>
      sana.post(`${C}/knowledge`, { retryKey: `e2e-guide-${key}`, title, body, pilot: "all", reviewerId: "u-founder", audience: "company", readerIds: [], reviewDueDate: day(120) });
    const published = await write("published", "First day at work", "Welcome. Get your badge at the front desk.\n\nThen meet your team lead. The safety talk is at 10:00 in room 2.");
    await founder.post(`${C}/knowledge/${published.id}/review`, { retryKey: "e2e-guide-review", expectedVersion: published.version, decision: "publish", reason: "Clear and complete." });
    await write("waiting", "How to report an accident", "Help first. Call the first aid number on the wall.\n\nThen write down what happened, on the same day.");
  });

  await step("work", "a development plan with feedback", async () => {
    const plan = await (await as("meera")).post(`${C}/growth/plans`, {
      retryKey: "e2e-growth",
      pilot: "engineering",
      title: "Lead a design review",
      careerRole: "Software engineer",
      careerLevel: "practitioner",
      competencyIds: ["engineering.reliability"],
      objective: "Run two design reviews alone before spring.",
      learningActions: ["Review a system design"],
      evidenceNote: "Notes of both reviews.",
      mentorId: "u-head",
    });
    await (await as("arjun")).post(`${C}/growth/plans/${plan.id}/reviews`, {
      retryKey: "e2e-growth-review",
      expectedVersion: plan.version,
      feedback: "Good first review. The questions were clear.",
      nextStep: "Plan the next review with the workshop.",
    });
  });
}

/** What the phone flows of round 3 need (mobile/.maestro/full-run.md). */
export async function seedFlowWork({ step, as, founder }) {
  const createTask = async (key, fields) =>
    (await founder.post(`${C}/tasks`, { priority: "medium", status: "todo", departmentId: "d-eng", retryKey: `e2e-${key}`, ...fields })).id;

  await step("flows", "two tasks without a date", async () => [
    await createTask("no-date-1", { title: "Choose the paint for the doors", ownerId: "u-member", projectId: "p-phoenix", estimatedHours: 2 }),
    await createTask("no-date-2", { title: "Measure the stair railings", ownerId: "u-kabir", projectId: "p-phoenix", estimatedHours: 3 }),
  ]);
  await step("flows", "a task with two open checks and a reviewer", () =>
    createTask("two-checks", {
      title: "Close the cash book of the week",
      ownerId: "u-dev",
      reviewerId: "u-priya",
      departmentId: "d-fin",
      projectId: "p-finance",
      status: "in_progress",
      dueDate: day(3),
      estimatedHours: 2,
      requiresApproval: true,
      checklist: list("Count the cash", "Add the paper receipts"),
    }),
  );
  await step("flows", "a task with one open check that waits for another task", () =>
    createTask("one-check", {
      title: "Send the tax report",
      ownerId: "u-dev",
      departmentId: "d-fin",
      projectId: "p-finance",
      dueDate: day(5),
      estimatedHours: 1,
      checklist: list("Check the totals"),
      dependencies: ["t-005"],
    }),
  );
  await step("flows", "a task without files, with a person who helps", () =>
    createTask("helper", { title: "Photograph the finished formwork", ownerId: "u-kabir", collaborators: ["u-isha"], projectId: "p-phoenix", dueDate: day(4), estimatedHours: 1 }),
  );
  await step("flows", "a guide with six steps for the site", async () => {
    const sana = await as("sana");
    const steps = ["Check the ground.", "Set the base plates.", "Fix the first frames.", "Add the guard rails.", "Hang the green tag.", "Call the site manager."];
    const guide = await sana.post(`${C}/knowledge`, {
      retryKey: "e2e-guide-scaffold",
      title: "Build a scaffold safely",
      body: steps.map((text, index) => `${index + 1}. ${text}`).join("\n"),
      pilot: "field",
      reviewerId: "u-founder",
      audience: "company",
      readerIds: [],
      reviewDueDate: day(120),
    });
    await founder.post(`${C}/knowledge/${guide.id}/review`, { retryKey: "e2e-guide-scaffold-review", expectedVersion: guide.version, decision: "publish", reason: "Clear and complete." });
    return guide.id;
  });
}
