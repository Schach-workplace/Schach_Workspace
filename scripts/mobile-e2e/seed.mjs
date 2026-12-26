// Adds the test data to the local test server, through its normal HTTP interface.
// start-server.ps1 and reset-data.ps1 call it. It can run again: finished items are skipped.
//
//   node scripts/mobile-e2e/seed.mjs              all parts
//   node scripts/mobile-e2e/seed.mjs --meetings   only new meetings and guest links (after a reset)
//   node scripts/mobile-e2e/seed.mjs --no-meetings   only what is missing, and no new meetings
//   node scripts/mobile-e2e/seed.mjs --mfa-code   shows the current six numbers of the two-step person
//   --server http://127.0.0.1:18080               other addresses than this computer are refused
//
// Exit code: 0 all fine, 1 stopped (people not complete), 2 people fine but some items failed.
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { assertDemoSession, assertLocalTarget, COMPANIES, FOUNDER, SERVER_URL } from "./guard.mjs";
import { seedChat, seedFlowChats, seedMeetings } from "./seed/chat.mjs";
import { signIn } from "./seed/client.mjs";
import { seedMoney } from "./seed/money.mjs";
import { requestPasswordMail, seedPeople } from "./seed/people.mjs";
import { ADDED_PEOPLE, BASE_PEOPLE } from "./seed/plan.mjs";
import { addedPassword, demoPassword, Progress, readJson } from "./seed/store.mjs";
import { totp } from "./seed/totp.mjs";
import { seedRelease } from "./seed/release.mjs";
import { seedTogether } from "./seed/together.mjs";
import { seedFlowWork, seedWork } from "./seed/work.mjs";

const ADMIN_EMAIL = ADDED_PEOPLE.find((person) => person.key === "admin").email;
const groupStep = (done) => Object.entries(done).find(([key]) => key.startsWith("chat: a group"))?.[1];

function makeLog() {
  const failures = [];
  return {
    failures,
    ok: (text) => console.log(`  ok      ${text}`),
    skipped: (text) => console.log(`  there   ${text}`),
    note: (text) => console.log(`  note    ${text}`),
    failed: (text, reason) => {
      failures.push(text);
      console.log(`  FAILED  ${text}\n          ${reason}`);
    },
  };
}

export async function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv,
    options: { server: { type: "string", default: SERVER_URL }, meetings: { type: "boolean" }, "no-meetings": { type: "boolean" }, "mfa-code": { type: "boolean" } },
  });
  if (values["mfa-code"]) {
    const saved = readJson("mfa.json");
    if (!saved) throw new Error("There is no two-step person yet. Run the seed first.");
    console.log(totp(saved.secret));
    return 0;
  }

  const base = assertLocalTarget(values.server);
  const demo = demoPassword();
  const founder = await signIn(base, FOUNDER.email, demo);
  assertDemoSession(founder);

  const password = addedPassword();
  const log = makeLog();
  const ctx = { base, founder, demoPassword: demo, password, log };
  const peopleIds = async () => new Map((await founder.get(`/companies/${COMPANIES.schach}/bootstrap`)).people.map((person) => [person.email, person.id]));

  if (!values.meetings) {
    console.log("People");
    await seedPeople(ctx);
  }

  const ids = await peopleIds();
  const database = ids.get(ADMIN_EMAIL);
  if (!database) throw new Error("The added people are not in this database. Run the seed without --meetings first.");
  const progress = new Progress(database);

  const step = async (part, name, work) => {
    const key = `${part}: ${name}`;
    const always = part === "meetings";
    if (!always && progress.get(key)) {
      log.skipped(key);
      return progress.get(key);
    }
    try {
      const result = (await work()) ?? true;
      if (!always) progress.set(key, result);
      log.ok(key);
      return result;
    } catch (error) {
      log.failed(key, error.message);
      return undefined;
    }
  };

  const sessions = new Map();
  const as = (key) => {
    const email = BASE_PEOPLE[key];
    if (!email) throw new Error(`Unknown person: ${key}`);
    if (!sessions.has(key)) sessions.set(key, signIn(base, email, demo));
    return sessions.get(key);
  };
  const idOf = (key) => {
    const id = ids.get(ADDED_PEOPLE.find((person) => person.key === key)?.email);
    if (!id) throw new Error(`Unknown person: ${key}`);
    return id;
  };
  Object.assign(ctx, { step, as, idOf });

  if (!values.meetings) {
    await step("people", "a mail for a new password in the log", () => requestPasswordMail(base, "dev@schach.demo"));
    console.log("Work");
    await seedWork(ctx);
    console.log("Money and numbers");
    await seedMoney(ctx);
    console.log("Chat");
    await seedChat(ctx);
    await seedFlowChats(ctx);
    await seedFlowWork(ctx);
    await seedTogether(ctx);
    await seedRelease(ctx);
  }
  // Each time new meetings are made, so --no-meetings only adds what is missing
  if (!values["no-meetings"]) {
    console.log("Meetings");
    const group = groupStep(progress.state.done);
    if (group) await seedMeetings(ctx, group);
    else log.failed("meetings", "the group chat is missing");
  }

  if (log.failures.length > 0) {
    console.log(`\n${log.failures.length} item(s) failed, see above. All people are there. Run the seed again to try only the failed items.`);
    return 2;
  }
  console.log("\nAll test data is there.");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await main();
  } catch (error) {
    // fetch hides the real reason in "cause".
    console.error(`\nSTOPPED: ${error.message}${error.cause?.code ? ` (${error.cause.code})` : ""}`);
    process.exitCode = 1;
  }
}
