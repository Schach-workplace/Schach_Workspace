// Part 1: the people. Everything here must work, so the first problem stops the seed.
import { ApiError, publicPost, signIn } from "./client.mjs";
import { COMPANIES } from "../guard.mjs";
import { ADDED_PEOPLE, INVITATIONS, INVITED_PERSON, MFA_PERSON, NEW_COMPANY, NEW_FOUNDER, ROLE_PEOPLE, TEMPORARY_PASSWORD_PERSON } from "./plan.mjs";
import { readJson, writeJson } from "./store.mjs";
import { totp } from "./totp.mjs";

const peopleOf = async (session, cid) => (await session.get(`/companies/${cid}/bootstrap`)).people;

async function ensurePerson(session, cid, person, membership, password) {
  const found = (await peopleOf(session, cid)).find((p) => p.email === person.email);
  if (found) return found.id;
  const body = { name: person.name, email: person.email, password, managerId: "", capacityHours: 40, ...membership };
  return (await session.post(`/companies/${cid}/people`, body)).id;
}

async function deactivate(session, cid, email) {
  const person = (await peopleOf(session, cid)).find((p) => p.email === email);
  if (!person?.active) return;
  await session.patch(`/companies/${cid}/people/${person.id}`, { active: false, expectedVersion: person.membershipVersion });
}

async function isInvited(founder, company) {
  const { invitations } = await founder.get(`/companies/${COMPANIES[company]}/invitations?status=pending`);
  return invitations.some((invitation) => invitation.email === INVITED_PERSON.email);
}

/**
 * A person needs a company to get a password from the interface, and must have none in the end.
 * So a new third company adds the person and ends the membership again. The third company stays
 * as a new, empty company with its own founder; the demo founder leaves it.
 */
async function personWithoutCompany(ctx) {
  const { base, founder, password } = ctx;
  const open = [];
  for (const invitation of INVITATIONS) if (!(await isInvited(founder, invitation.company))) open.push(invitation);
  if (open.length > 0) {
    const companyOf = (session) => session.companies.find((company) => company.name === NEW_COMPANY.name)?.id;
    let lead = founder;
    let cid = companyOf(founder);
    if (!cid) {
      try {
        cid = (await founder.post("/companies", NEW_COMPANY)).id;
      } catch (error) {
        if (!(error instanceof ApiError) || !/already in use/.test(error.serverMessage)) throw error;
        // An earlier run made it and the demo founder has left it.
        lead = await signIn(base, NEW_FOUNDER.email, password);
        cid = companyOf(lead);
        if (!cid) throw new Error(`The company ${NEW_COMPANY.name} exists, but ${NEW_FOUNDER.email} is not in it.`);
      }
    }
    await ensurePerson(lead, cid, NEW_FOUNDER, { role: "founder", departmentId: "", title: "Founder" }, password);
    await ensurePerson(lead, cid, INVITED_PERSON, { role: "member", departmentId: "", title: "Architect" }, password);
    await deactivate(lead, cid, INVITED_PERSON.email);
    const maya = await signIn(base, NEW_FOUNDER.email, password);
    await deactivate(maya, cid, ROLE_PEOPLE.founder);
    for (const { company, ...invitation } of open) {
      await founder.post(`/companies/${COMPANIES[company]}/invitations`, { email: INVITED_PERSON.email, ...invitation });
    }
  }
  const person = await signIn(base, INVITED_PERSON.email, password);
  if (person.companies.length !== 0) throw new Error(`${INVITED_PERSON.email} still has a company.`);
}

async function twoStepSignIn(ctx) {
  const { base, password } = ctx;
  let person;
  try {
    person = await signIn(base, MFA_PERSON, password);
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== "mfa_required") throw error;
    if (readJson("mfa.json")?.email === MFA_PERSON) return;
    throw new Error(`${MFA_PERSON} already has the two-step sign-in, but data/mobile-e2e/mfa.json is missing. Run reset-data.ps1 -FromEmpty.`);
  }
  const { secret } = await person.post("/auth/mfa/setup", { password });
  writeJson("mfa.json", { email: MFA_PERSON, secret });
  const { recoveryCodes } = await person.post("/auth/mfa/confirm", { code: totp(secret) });
  writeJson("mfa.json", { email: MFA_PERSON, secret, recoveryCodes });
}

async function checkRoles(ctx) {
  const added = new Set(ADDED_PEOPLE.map((person) => person.email));
  for (const [role, email] of Object.entries(ROLE_PEOPLE)) {
    const person = await signIn(ctx.base, email, added.has(email) ? ctx.password : ctx.demoPassword);
    const { me } = await person.get(`/companies/${COMPANIES.schach}/bootstrap`);
    if (me.role !== role) throw new Error(`${email} should have the role ${role}, but has ${me.role}.`);
  }
}

export async function seedPeople(ctx) {
  const { founder, password, log } = ctx;
  for (const person of ADDED_PEOPLE) {
    for (const company of Object.keys(COMPANIES)) {
      if (person[company]) await ensurePerson(founder, COMPANIES[company], person, person[company], password);
    }
  }
  log.ok("people: added people, one of them in two companies, two with the same name");
  await personWithoutCompany(ctx);
  log.ok("people: one person without a company, with two open invitations");
  await twoStepSignIn(ctx);
  log.ok("people: one person with the two-step sign-in");
  await checkRoles(ctx);
  log.ok("people: all 8 roles can sign in");
  log.note(`${TEMPORARY_PASSWORD_PERSON} gets the temporary password mark from start-server.ps1, because the interface cannot set it.`);
}

/** The mail is only written into the log of the server. */
export const requestPasswordMail = (base, email) => publicPost(base, "/auth/password-reset/request", { email });
