// The public pages that Google Play and the App Store ask for. They are plain files, so they open without
// sign-in and without the app: /privacy.html, /terms.html, /delete-account.html.
// Change the words here, then run: node scripts/legal-pages.mjs   (the test compares the files with this source)
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const company = {
  name: "SCHACH ENGINEERS PVT. LTD.",
  address: "Hari Om Plaza, 312/313 Mahatma Gandhi Rd, Sukarwadi, Borivali East, Mumbai, Maharashtra 400066, India",
  email: "info@schachengineers.com",
};
const day = "1 January 2027";
const mail = `<a href="mailto:${company.email}">${company.email}</a>`;
const list = (...items) => `<ul>${items.map((item) => `\n  <li>${item}</li>`).join("")}\n</ul>`;

const pages = {
  privacy: {
    title: "Privacy policy",
    body: `
<p class="lead">This page says which data the app Workspace and its website use, why, and what you can decide.</p>
<h2>Who is responsible</h2>
<p>${company.name}<br>${company.address}<br>Email: ${mail}</p>
<p>Workspace is a work app. The company that invited you decides who can use it and how long its work data stays. Questions about work data go to an administrator of your company first.</p>
<h2>Which data we use, and why</h2>
<table>
<tr><th>Data</th><th>Why</th></tr>
<tr><td>Name, email, employee ID, role, department</td><td>Your account, sign-in, and showing colleagues who you are</td></tr>
<tr><td>Password</td><td>Sign-in. We keep only a protected form that nobody can read</td></tr>
<tr><td>Messages, tasks, comments, meetings, goals, expenses and receipts</td><td>The work that you do in the app</td></tr>
<tr><td>Photos, videos, files and voice notes that you add</td><td>To send or keep them where you put them</td></tr>
<tr><td>Camera and microphone in a call</td><td>Calls and meetings. A call is recorded only after the people in it were asked</td></tr>
<tr><td>Recordings, captions and summaries of meetings</td><td>Only when somebody starts them in a call. They then hold the words, and a recording also the picture and the voice, of everybody in that call. Everybody is told. The people who may see them can open them</td></tr>
<tr><td>Minutes of meetings: what people of the company say, as text</td><td>So that everybody who took part can read what was agreed. In companies that switched this on, every meeting is written down by itself</td></tr>
<tr><td>Last seen, online, read marks</td><td>So that colleagues know if a message arrived</td></tr>
<tr><td>Device name and type, the address for alerts, sign-in times, network address</td><td>Alerts, the list of your devices, protection against misuse</td></tr>
<tr><td>Questions to Ask AI and their answers</td><td>To answer you. Your questions are deleted after 30 days</td></tr>
</table>
<p>We show no advertising, we do not sell data, and we do not follow you in other apps or websites. The app does not read your contacts or your location.</p>
<h2>When a meeting is written down</h2>
<p>A company can switch on minutes. Then its meetings are written down by themselves, and nobody is asked each time. The host can turn it off for one meeting, or stop it during the meeting. Calls that are not meetings have no minutes.</p>
${list(
  "<b>You are told:</b> the meeting shows the sign “Minutes on” and, once, a notice. Guests read it on the page where they ask to join",
  "<b>What is written:</b> what people of the company say. What guests say is not written down",
  "<b>How:</b> the text is made on the company's own servers. No sound is kept: it is deleted as soon as it is text, at the latest after 24 hours",
  "<b>Who can read it:</b> the people of the company who took part, and administrators of the company",
  "<b>How long:</b> the text is kept until the host deletes it. Then it is gone for everybody. It is not deleted by itself",
)}
<h2>What the app asks on your phone</h2>
${list(
  "<b>Alerts:</b> new messages, calls and work",
  "<b>Microphone and camera:</b> calls, voice notes, photos",
  "<b>Photos and files:</b> only what you choose",
  "<b>Bluetooth:</b> to use your headset in a call",
)}
<p>You can say no and change it later in the settings of your phone. The rest of the app still works.</p>
<h2>Who gets data</h2>
${list(
  "<b>People of your company</b>, each with the access that the company gave them",
  "<b>Guests</b> of a meeting or a shared chat: only what is said and shown there",
  "<b>Google (Android) and Apple (iPhone)</b> deliver the alerts. The alert that passes through them has no names and no message text",
  "<b>Companies that run servers or send email for us</b>, only to do that work",
  "<b>Authorities</b>, when the law demands it",
)}
<p>AI answers, captions, minutes and summaries are made on the servers of Workspace. No other AI company gets your data. AI answers can be wrong: check the source before you decide something.</p>
<h2>How long data stays</h2>
${list(
  "Work data stays as long as your company needs it or the law asks for it. Your company can set shorter times for messages, files and recordings",
  "Questions to Ask AI: 30 days",
  "A copy of a reported message: until the report is closed",
  "Your account: until you delete it or your company closes it",
)}
<h2>Delete your account</h2>
<p>You can delete your account at any time, in the app and on the website. <a href="delete-account.html">This is how it works</a>.</p>
<h2>Your rights</h2>
<p>You can ask to see, correct or delete your data, take back a consent, or complain. Write to ${mail}. If our answer does not help, you can go to the data protection authority of your country.</p>
<h2>Safety</h2>
<p>Data travels encrypted. Access needs a sign-in, and you can turn on a second step. No system is perfectly safe: tell us at once if something looks wrong.</p>
<h2>Children</h2>
<p>Workspace is made for work and is not meant for people under 18.</p>
<h2>Changes</h2>
<p>When this page changes in an important way, we say so in the app.</p>`,
  },
  terms: {
    title: "Terms of use",
    body: `
<p class="lead">These rules hold for everybody who uses Workspace. By using it you agree to them.</p>
<h2>What Workspace is</h2>
<p>Workspace is a work app for invited people. ${company.name} runs it. Your company decides who gets access and what each person can see.</p>
<h2>Your account</h2>
${list(
  "Use your own account and keep your password secret",
  "Tell an administrator at once if somebody else may have used it",
  "Use it for work, and only with data that you may use",
)}
<h2>What is not allowed</h2>
<p>There is no place here for:</p>
${list(
  "insults, threats, harassment or hate against anybody",
  "sexual content, and any content that harms children",
  "violence, or calls for it",
  "lies that harm others, fraud and spam",
  "private data, photos or recordings of others without their permission",
  "content that breaks the law or the rights of others",
  "attacks on the app, or trying to see what you have no access to",
)}
<h2>Report and block</h2>
<p>You can report a message, a person or an AI answer in the app, and block a person. The founder, the CEO and the administrators of your company check each report. They can remove the message and take the access away from the person. The reported person is not told who reported.</p>
<p>If you cannot use the app, or the report is about an administrator, write to ${mail}.</p>
<h2>What you write and send</h2>
<p>It stays yours or your company's. We use it only to run Workspace.</p>
<h2>AI answers</h2>
<p>AI can be wrong. Check the source before you decide something with it.</p>
<h2>End of the use</h2>
<p>You can <a href="delete-account.html">delete your account</a> at any time. Your company or we can close an account that breaks these rules.</p>
<h2>Our part</h2>
<p>We take care that Workspace works, but we cannot promise that it always does. Nothing here limits rights that the law gives you.</p>
<h2>Law and contact</h2>
<p>The law of India applies. Contact: ${company.name}, ${company.address}, ${mail}.</p>
<p>How we use data stands in the <a href="privacy.html">privacy policy</a>.</p>`,
  },
  "delete-account": {
    title: "Delete your Workspace account",
    body: `
<p class="lead">You can delete your account of the app Workspace by ${company.name} yourself. It works at once.</p>
<h2>In the app</h2>
<ol><li>Open <b>More</b>, then <b>My account</b></li><li>Press <b>Delete my account</b></li><li>Write your password and confirm</li></ol>
<h2>Without the app</h2>
<ol><li><a href="/">Sign in on this website</a></li><li>Open <b>Settings</b>, then <b>My account</b></li><li>Press <b>Delete my account</b>, write your password and confirm</li></ol>
<p>You cannot sign in? Write to ${mail} from the email address of your account. We answer within 30 days.</p>
<h2>What is deleted</h2>
${list(
  "your name, email address, employee ID and job title",
  "your password, second sign-in step and all sign-ins",
  "the names of your devices and their address for alerts",
  "your saved messages, settings, alerts, and questions to Ask AI",
)}
<h2>What stays</h2>
${list(
  "Tasks, expenses, files, messages and recordings belong to your company. They stay and show “Former member” in place of your name. Your name can still stand in text that somebody wrote",
  "The record of your company and the note to its administrators say who left, so that they can give the open work to somebody else",
  "Backups can hold old data until they are replaced",
  "What the law asks a company to keep, for example receipts",
)}
<h2>Before you delete</h2>
<p>Are you the only founder or administrator of a company? Then give another person this role first. A deleted account does not come back.</p>`,
  },
};

const style = `
:root { color-scheme: light; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #222527; background: #fff; }
body { margin: 0; line-height: 1.6; overflow-wrap: break-word; }
header { background: #222527; color: #fff; padding: 1rem 1.25rem; }
header span, main, footer { display: block; max-width: 44rem; margin: 0 auto; }
header span { font-weight: 700; font-size: 1.125rem; }
main { padding: 1.5rem 1.25rem; }
h1 { font-size: 2rem; line-height: 1.2; margin: 0 0 .25rem; }
h2 { font-size: 1.375rem; line-height: 1.3; margin: 2rem 0 .5rem; }
.lead { font-size: 1.125rem; }
.day { color: #5a6065; margin: 0 0 1rem; }
li { margin: .35rem 0; }
a { color: #222527; text-underline-offset: 3px; }
a:focus-visible { outline: 3px solid #f88918; outline-offset: 2px; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; vertical-align: top; padding: .6rem .75rem .6rem 0; border-bottom: 1px solid #d9dcdf; }
footer { padding: 1rem 1.25rem 3rem; border-top: 1px solid #d9dcdf; }
footer a { display: inline-block; margin-right: 1.25rem; padding: .5rem 0; }`;

export const render = (name) => {
  const { title, body } = pages[name];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} - Workspace</title>
<link rel="icon" href="favicon.svg">
<style>${style}
</style>
</head>
<body>
<header><span>Workspace</span></header>
<main>
<h1>${title}</h1>
<p class="day">Valid from ${day}</p>${body}
</main>
<footer><a href="privacy.html">Privacy policy</a><a href="terms.html">Terms of use</a><a href="delete-account.html">Delete your account</a></footer>
</body>
</html>
`;
};
export const names = Object.keys(pages);
export const fileOf = (name) => fileURLToPath(new URL(`../public/${name}.html`, import.meta.url));
export const saved = (name) => readFileSync(fileOf(name), "utf8").replaceAll("\r\n", "\n");

if (process.argv[1] === fileURLToPath(import.meta.url)) for (const name of names) writeFileSync(fileOf(name), render(name));
