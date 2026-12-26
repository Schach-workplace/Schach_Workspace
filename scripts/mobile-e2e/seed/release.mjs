// What the phone flows with the tag before-release need, and no other part makes (docs/mobile-redesign/evidence/flows-missing-data.md).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { COMPANIES } from "../guard.mjs";
import { day } from "./dates.mjs";
import { makePdf, makePng } from "./files.mjs";
import { FOLDER } from "./store.mjs";

const C = `/companies/${COMPANIES.schach}`;
const TRAVEL = "c-schach-category-3";
const LONG_TITLE = "Check every bolt, every nut and every washer of the climbing formwork on level twelve before the crane lifts it, write the numbers of the loose ones into the list and tell the site engineer the same day";

function form(fileName, bytes, fields = {}) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.append(name, value);
  data.append("file", new Blob([bytes]), fileName);
  return data;
}
const send = (session, path, fileName, bytes) => session.request("POST", path, { form: form(fileName, bytes) });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function expense(session, key, title, files, submit) {
  const { id } = await session.post(`${C}/expenses`, {
    projectId: "",
    taskId: "",
    description: "",
    retryKey: `e2e-${key}`,
    departmentId: "d-mfg",
    categoryId: TRAVEL,
    title,
    vendor: `Vendor of ${title}`,
    invoiceNumber: `E2E-${key}`,
    expenseDate: day(-2),
    amountMinor: 73_500,
  });
  const read = async () => (await session.get(`${C}/expenses/${id}`)).expense;
  const { items = [] } = await session.get(`${C}/expenses/${id}/receipts`).catch(() => ({}));
  if (!items.length) for (const [name, bytes] of files) await send(session, `${C}/expenses/${id}/receipts`, name, bytes);
  const now = await read();
  if (submit && now.status === "draft") await session.post(`${C}/expenses/${id}/transition`, { version: now.version, action: "submit", note: "" });
  return id;
}

export async function seedRelease({ step, as, founder, idOf }) {
  const task = async (key, fields) => (await founder.post(`${C}/tasks`, { priority: "medium", status: "todo", departmentId: "d-eng", retryKey: `e2e-${key}`, ...fields })).id;
  const chat = async (body) => {
    const { conversations } = await founder.get(`${C}/conversations`);
    return conversations.find((one) => one.kind === body.kind && one.title === body.title)?.id ?? (await founder.post(`${C}/conversations`, body)).id;
  };
  const say = async (session, id, key, body) => (await session.post(`${C}/conversations/${id}/messages`, { clientMessageId: `e2e-${key}`, body })).message;

  await step("release", "a draft with a photo and a PDF", async () =>
    expense(await as("ananya"), "draft-files", "Lunch with the crane team", [["receipt.png", makePng()], ["receipt.pdf", makePdf(["Receipt", "Lunch for six people"])]], false),
  );
  await step("release", "a sent expense with a receipt", async () =>
    expense(await as("ananya"), "sent-file", "Taxi to the test bench", [["taxi.png", makePng()]], true),
  );
  await step("release", "a task with a title of 200 characters", () => task("long-title", { title: LONG_TITLE.slice(0, 200).trim(), ownerId: "u-kabir", dueDate: day(6), estimatedHours: 3 }));
  await step("release", "a task that only people of Finance see", () =>
    task("hidden", { title: "Compare the salaries of the year", ownerId: "u-dev", departmentId: "d-fin", projectId: "", dueDate: day(6), estimatedHours: 3 }),
  );
  await step("release", "a task in review with three files", async () => {
    const id = await task("proof", { title: "Photograph the safety net of level 9", ownerId: "u-kabir", reviewerId: "u-founder", requiresApproval: true, status: "in_progress", dueDate: day(2), estimatedHours: 1 });
    const kabir = await as("kabir");
    const now = await kabir.get(`${C}/tasks/${id}`);
    if (now.task.status !== "in_progress") return id;
    for (const [name, bytes] of [["photo.jpg", readFileSync(path.join(FOLDER, "files", "receipt.jpg"))], ["notes.txt", Buffer.from("The net is closed on all four sides.\nOne hook on axis C is new.\n")], ["site.pdf", makePdf(["Safety net", "Level 9"])]])
      await send(kabir, `${C}/tasks/${id}/attachments`, name, bytes);
    const { task: fresh } = await kabir.get(`${C}/tasks/${id}`);
    await kabir.patch(`${C}/tasks/${id}`, { status: "in_review", version: fresh.version });
    return id;
  });

  await step("release", "a group with two tasks from its messages", async () => {
    const id = await chat({ kind: "group", title: "Formwork of level 9", public: false, participantIds: ["u-ceo", "u-kabir"] });
    const tasks = [];
    for (const [key, title] of [["work-1", "Order the wedges for level 9"], ["work-2", "Clean the panels of level 8"]]) {
      const message = await say(founder, id, key, `${title}, please.`);
      const { conversation } = await founder.get(`${C}/conversations/${id}`);
      const made = await founder.post(`${C}/conversations/${id}/task-conversions`, {
        retryKey: `e2e-${key}`,
        anchorMessageId: message.id,
        sources: [{ messageId: message.id, revision: message.revision }],
        task: { title, ownerId: "u-kabir", departmentId: "d-eng", projectId: "p-phoenix", priority: "medium", status: "todo", dueDate: day(4) },
        expectedPolicyVersion: conversation.version,
        publication: { excerpt: "" },
      });
      tasks.push(made.id);
    }
    return { group: id, tasks };
  });

  await step("release", "a private channel of the founder with an account that writes", async () => {
    const id = await chat({ kind: "channel", title: "Machine messages", public: false, participantIds: ["u-member"] });
    await say(founder, id, "machine-1", "The machines report here.");
    const { conversation } = await founder.get(`${C}/conversations/${id}`);
    if (conversation.forwarding === "deny") await founder.patch(`${C}/conversations/${id}`, { expectedVersion: conversation.version, forwarding: "selected" });
    await founder.request("PUT", `${C}/connect/v2/features/workflow_automation`, { body: { enabled: true } });
    const accounts = await founder.get(`${C}/connect/v2/automation/service-accounts`).catch(() => ({}));
    if (!(accounts.items ?? []).some(({ name }) => name === "Site robot"))
      await founder.post(`${C}/connect/v2/automation/service-accounts`, { name: "Site robot", roomIds: [id], actions: ["message.post"] });
    return id;
  });

  await step("release", "a channel with a stage and an open webinar", async () => {
    const id = await chat({ kind: "channel", title: "Safety talks", public: true, participantIds: ["u-ceo", "u-member"] });
    await founder.post(`${C}/conversations/${id}/voice-room`, { name: "Safety stage", kind: "video", stage: true });
    await founder.post(`${C}/conversations/${id}/webinar`, { title: "Safe work at height", description: "How to hang up the net.", startsAt: new Date(Date.now() + 26 * 3_600_000).toISOString(), registrationRequired: true });
    return id;
  });

  await step("release", "a bank line with the amount of a paid expense", async () => {
    const finance = await as("finance");
    const { expense: paid } = await finance.get(`${C}/expenses/c-schach-expense-8`);
    const line = "NEFT travel desk Ahmedabad";
    const bytes = Buffer.from(`Date,Text,Amount\n${day(-5)},${line},-${(paid.amountMinor / 100).toFixed(2)}\n`);
    const root = `${C}/finance/intakes`;
    const { id } = await finance.post(root, { retryKey: "e2e-bank", purpose: "statement", fileName: "bank-december.csv", size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
    const read = async () => {
      const answer = await finance.get(`${root}/${id}`);
      return answer.intake ?? answer;
    };
    let intake = await read();
    if (intake.state === "reserved") {
      await finance.request("POST", `${root}/${id}/upload`, { raw: bytes });
      intake = await read();
    }
    if (intake.state === "uploaded") await finance.post(`${root}/${id}/finalize`, { retryKey: "e2e-bank-check", expectedVersion: intake.version });
    // The safety check of the server runs by itself
    for (const until = Date.now() + 120_000; (intake = await read()).state !== "clean"; await wait(3000))
      if (Date.now() > until) throw new Error(`the bank file is still ${intake.state}`);
    const mapping = { headerRow: true, delimiter: "comma", dateColumn: 0, dateFormat: "YYYY-MM-DD", descriptionColumn: 1, amountMode: "signed", signedAmountColumn: 2, debitSign: "negative", decimalSeparator: "dot", groupingSeparator: "none" };
    const { preview } = await finance.post(`${C}/finance/statement-previews`, { retryKey: "e2e-bank-look", intakeId: id, expectedIntakeVersion: intake.version, mapping });
    await finance.post(`${C}/finance/statement-previews/${preview.id}/import`, { retryKey: "e2e-bank-in", expectedPreviewRevision: preview.revision });
    return { line, expense: paid.title };
  });
}
