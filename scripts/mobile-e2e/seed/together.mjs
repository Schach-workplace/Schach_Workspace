// What the phone flows with several people need (rounds 4 and 5 of mobile/.maestro/full-run.md).
import { COMPANIES } from "../guard.mjs";
import { signIn } from "./client.mjs";
import { day } from "./dates.mjs";
import { NEW_COMPANY, NEW_FOUNDER } from "./plan.mjs";

const C = `/companies/${COMPANIES.schach}`;

const peopleOf = async (session, path) => (await session.get(`${path}/bootstrap`)).people;
async function person(session, path, fields) {
  const found = (await peopleOf(session, path)).find((one) => one.email === fields.email);
  return found?.id ?? (await session.post(`${path}/people`, { managerId: "", capacityHours: 40, role: "member", ...fields })).id;
}
async function stop(session, path, id) {
  const now = (await peopleOf(session, path)).find((one) => one.id === id);
  if (now?.active) await session.patch(`${path}/people/${id}`, { active: false, expectedVersion: now.membershipVersion });
}

export async function seedTogether({ step, as, founder, base, password }) {
  await step("together", "a person whose access was stopped", async () => {
    const id = await person(founder, C, { name: "Suresh Pawar", email: "suresh@schach.demo", departmentId: "d-mfg", managerId: "u-vikram", title: "Welder", password });
    await stop(founder, C, id);
    return id;
  });

  await step("together", "a person who leaves, with one task and one team member", async () => {
    const leaver = await person(founder, C, { name: "Gopal Rao", email: "gopal@schach.demo", departmentId: "d-eng", managerId: "u-head", title: "Site supervisor", password });
    const member = await person(founder, C, { name: "Kiran Das", email: "kiran@schach.demo", departmentId: "d-eng", managerId: leaver, title: "Site helper", password });
    const task = await founder.post(`${C}/tasks`, { retryKey: "e2e-leaver", title: "Count the steel plates", ownerId: leaver, departmentId: "d-eng", projectId: "p-phoenix", priority: "medium", status: "todo", dueDate: day(6), estimatedHours: 1 });
    return { leaver, member, task: task.id };
  });

  // Only the interface makes a password, so the new company adds the person and ends the membership again
  await step("together", "an account in no company and without an invitation", async () => {
    const maya = await signIn(base, NEW_FOUNDER.email, password);
    const company = maya.companies.find(({ name }) => name === NEW_COMPANY.name);
    if (!company) throw new Error(`${NEW_FOUNDER.email} is not in ${NEW_COMPANY.name}`);
    const path = `/companies/${company.id}`;
    const id = await person(maya, path, { name: "Latha Nair", email: "latha@example.test", departmentId: "", title: "Architect", password });
    await stop(maya, path, id);
    return id;
  });

  await step("together", "a task of Dev with every check done", async () =>
    (await founder.post(`${C}/tasks`, {
      retryKey: "e2e-checks-done",
      title: "Pay the crane rental",
      ownerId: "u-dev",
      reviewerId: "u-priya",
      departmentId: "d-fin",
      projectId: "p-finance",
      priority: "medium",
      status: "in_progress",
      dueDate: day(2),
      estimatedHours: 1,
      requiresApproval: true,
      checklist: ["Compare the bill", "Enter the payment"].map((text, index) => ({ id: `c${index + 1}`, text, done: true })),
    })).id,
  );

  await step("together", "a group of the head with Neha and Vikram, and a request for the team of Vikram", async () => {
    const head = await as("arjun");
    const { id } = await head.post(`${C}/conversations`, { kind: "group", title: "Hall 4 team", public: false, participantIds: ["u-founder", "u-neha", "u-vikram"] });
    const { message } = await head.post(`${C}/conversations/${id}/messages`, { clientMessageId: "e2e-hall-4-1", body: "We need a second set of base plates for hall 4." });
    const { conversation } = await head.get(`${C}/conversations/${id}`);
    const request = await head.post(`${C}/conversations/${id}/requests`, {
      retryKey: "e2e-hall-4-request",
      anchorMessageId: message.id,
      sourceRevision: message.revision,
      expectedPolicyVersion: conversation.version,
      departmentId: "d-mfg",
      title: "Second set of base plates",
      summary: "Hall 4 needs a second set of base plates.",
    });
    return { group: id, request: request.id };
  });
}
