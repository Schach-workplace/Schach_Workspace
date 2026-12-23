// Who is in the test data. Everybody is fictional. Addresses end with @schach.demo or @example.test.
// The base people come from the demo data of the server, the others are added by people.mjs.

export const ROLES = ["founder", "ceo", "admin", "head", "manager", "finance", "member", "viewer"];

/** One person for each role in the company Schach Engineers. */
export const ROLE_PEOPLE = {
  founder: "founder@schach.demo",
  ceo: "ceo@schach.demo",
  admin: "admin@schach.demo",
  head: "head@schach.demo",
  manager: "ananya@schach.demo",
  finance: "finance@schach.demo",
  member: "member@schach.demo",
  viewer: "viewer@schach.demo",
};

/** People that the server already has. */
export const BASE_PEOPLE = {
  founder: "founder@schach.demo",
  ceo: "ceo@schach.demo",
  finance: "finance@schach.demo",
  arjun: "head@schach.demo",
  meera: "member@schach.demo",
  kabir: "kabir@schach.demo",
  ananya: "ananya@schach.demo",
  neha: "neha@schach.demo",
  sameer: "sameer@schach.demo",
  sana: "sana@schach.demo",
};

/** Added people. "member" is the body for POST /people, without the password. */
export const ADDED_PEOPLE = [
  { key: "admin", name: "Farah Sheikh", email: "admin@schach.demo", schach: { role: "admin", departmentId: "d-people", title: "Office administrator" } },
  { key: "viewer", name: "Joseph Mathew", email: "viewer@schach.demo", schach: { role: "viewer", departmentId: "", title: "External auditor" } },
  {
    key: "leena",
    name: "Leena Das",
    email: "leena@schach.demo",
    schach: { role: "member", departmentId: "d-eng", managerId: "u-head", title: "Design engineer" },
    meridian: { role: "member", departmentId: "d-projects", title: "Design engineer" },
  },
  { key: "imran", name: "Imran Qureshi", email: "imran@schach.demo", schach: { role: "member", departmentId: "d-sales", managerId: "u-neha", title: "Sales engineer" } },
  { key: "divya", name: "Divya Pillai", email: "divya@schach.demo", schach: { role: "member", departmentId: "d-fin", managerId: "u-priya", title: "Accounts assistant" } },
  { key: "nora", name: "Nora Thomas", email: "nora@schach.demo", schach: { role: "member", departmentId: "", title: "New joiner" } },
  { key: "pooja", name: "Pooja Reddy", email: "pooja@schach.demo", schach: { role: "member", departmentId: "d-eng", managerId: "u-head", title: "Structural engineer", capacityHours: 20 } },
  { key: "amitOne", name: "Amit Kumar", email: "amit.kumar@schach.demo", schach: { role: "member", departmentId: "d-mfg", managerId: "u-vikram", title: "Production planner" } },
  { key: "amitTwo", name: "Amit Kumar", email: "amit.kumar2@schach.demo", schach: { role: "member", departmentId: "d-proc", managerId: "u-nikhil", title: "Buyer" } },
];

/** Signs in with two steps. */
export const MFA_PERSON = "imran@schach.demo";
/** Must choose a new password. The start script sets this, see people.mjs. */
export const TEMPORARY_PASSWORD_PERSON = "divya@schach.demo";

/** A third company, new and empty. It is needed to make a person without a company. */
export const NEW_COMPANY = { name: "Arbor Studio", slug: "arbor", industry: "Architecture", timezone: "Asia/Kolkata", color: "#F97316", currency: "INR", fiscalYearStartMonth: 4 };
export const NEW_FOUNDER = { name: "Maya Fernandes", email: "maya@example.test" };
/** No company, two open invitations. */
export const INVITED_PERSON = { name: "Harish Rao", email: "harish@example.test" };
export const INVITATIONS = [
  { company: "schach", role: "member", departmentId: "d-mfg", title: "Site engineer", capacityHours: 40 },
  { company: "meridian", role: "member", departmentId: "d-projects", title: "Project engineer", capacityHours: 40 },
];

/** Everyone who signs in with the password for added people. */
export const addedEmails = () => [...ADDED_PEOPLE.map((person) => person.email), NEW_FOUNDER.email, INVITED_PERSON.email];
