// Part 4: chats, files, a task and a request from a message, meetings and guest links.
import { createHash } from "node:crypto";
import { COMPANIES } from "../guard.mjs";
import { ApiError } from "./client.mjs";
import { day, localMinute, ZONE } from "./dates.mjs";
import { makePdf, makePng, makeWav } from "./files.mjs";
import { writeJson } from "./store.mjs";

const C = `/companies/${COMPANIES.schach}`;
export const LONG_CHAT_MESSAGES = 126;

/** Every message is different, but reads like a normal day on a site. */
export function longChat(count = LONG_CHAT_MESSAGES) {
  const places = ["hall 2", "the north gate", "the paint shop", "axis B", "the crane track", "the store", "the test bench"];
  const lines = [
    (p) => `I am at ${p} now.`,
    (p) => `Photos from ${p} come after lunch.`,
    (p) => `Who has the key for ${p}?`,
    (p) => `The key is with the front desk.${p === "hall 2" ? " Please bring it back." : ""}`,
    (p) => `Measurements at ${p} are done, all good.`,
    (p) => `We need two more people at ${p} tomorrow.`,
    (p) => `I can come to ${p} at 9.`,
    (p) => `The delivery for ${p} is late, new time is 15:30.`,
    (p) => `Thanks, I told the team at ${p}.`,
  ];
  return Array.from({ length: count }, (_, index) => lines[index % lines.length](places[index % places.length]));
}

async function send(session, chat, key, body, more = {}) {
  return (await session.post(`${C}/conversations/${chat}/messages`, { clientMessageId: `e2e-${key}`, body, ...more })).message;
}

async function findOrCreate(session, body) {
  const { conversations } = await session.get(`${C}/conversations`);
  const found = conversations.find((chat) => chat.kind === body.kind && chat.title === body.title);
  return found?.id ?? (await session.post(`${C}/conversations`, body)).id;
}

async function upload(session, chat, key, fileName, bytes, log) {
  const media = `${C}/conversations/${chat}/media`;
  const { id } = await session.post(media, { clientUploadId: `e2e-${key}`, fileName, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
  try {
    await session.request("POST", `${media}/${id}/upload`, { raw: bytes });
  } catch (error) {
    // 409: an earlier run already sent the bytes.
    if (!(error instanceof ApiError) || error.status !== 409) throw error;
  }
  // The virus scanner needs some minutes after a fresh start.
  const until = Date.now() + 6 * 60_000;
  for (let first = true; ; first = false) {
    try {
      await session.request("POST", `${media}/${id}/finalize`);
      return id;
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 503 || Date.now() > until) throw error;
      if (first) log.note("the virus scanner is still starting, waiting up to 6 minutes");
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
}

export async function seedChat({ step, as, founder, log }) {
  const arjun = await as("arjun");
  const meera = await as("meera");
  const kabir = await as("kabir");
  const ceo = await as("ceo");

  await step("chat", "two direct chats", async () => {
    const first = (await founder.post(`${C}/conversations`, { kind: "dm", title: "", public: false, participantIds: ["u-ceo"] })).id;
    await send(founder, first, "dm-1", "Good morning. Did you see the offer for hall 4?");
    await send(ceo, first, "dm-2", "Yes, it looks good. One question about the price.");
    await send(founder, first, "dm-3", "Let us talk at 11.");
    const second = (await meera.post(`${C}/conversations`, { kind: "dm", title: "", public: false, participantIds: ["u-head"] })).id;
    await send(meera, second, "dm-4", "The frame drawings are nearly ready.");
    await send(arjun, second, "dm-5", "Great. Please send them to me today.");
    return { founderCeo: first, meeraArjun: second };
  });

  const group = await step("chat", `a group with ${LONG_CHAT_MESSAGES} messages`, async () => {
    const id = await findOrCreate(founder, { kind: "group", title: "Phoenix site team", public: false, participantIds: ["u-head", "u-kabir", "u-member"] });
    const people = [arjun, kabir, meera, founder];
    for (const [index, body] of longChat().entries()) await send(people[(index * 3 + Math.floor(index / 5)) % people.length], id, `long-${index}`, body);
    return id;
  });

  await step("chat", "an open channel", async () => {
    const id = await findOrCreate(founder, { kind: "channel", title: "Company news", public: true, participantIds: ["u-ceo", "u-head", "u-member", "u-kabir", "u-neha"], topic: "News for everyone" });
    await send(founder, id, "news-1", "The new hall opens next month. Thank you all for the hard work.");
    await send(ceo, id, "news-2", "The canteen is closed on Friday.");
    return id;
  });

  await step("chat", "a voice note from Aditi", async () => {
    const { id } = await founder.post(`${C}/conversations`, { kind: "dm", title: "", public: false, participantIds: ["u-ceo"] });
    const note = await upload(ceo, id, "voice-note", "Voice note.wav", makeWav(), log);
    await send(ceo, id, "voice-note-message", "Voice note", { mediaIds: [note] });
  });

  if (!group) {
    for (const name of ["a picture and a document", "a mention and a reply", "a task from a message", "a request from a message"]) log.failed(`chat: ${name}`, "the group is missing");
    return;
  }

  await step("chat", "a picture and a document", async () => {
    const picture = await upload(kabir, group, "picture", "North gate.png", makePng(), log);
    await send(kabir, group, "picture-message", "This is the wall at the north gate.", { mediaIds: [picture] });
    const pdf = await upload(arjun, group, "document", "Crane checklist.pdf", makePdf(["Crane checklist", "1. Check the ground", "2. Check the ropes", "3. Close the area"]), log);
    await send(arjun, group, "document-message", "Please read this before the lift.", { mediaIds: [pdf] });
  });

  await step("chat", "a mention and a reply", async () => {
    const question = await send(kabir, group, "mention", "@Rohan Mehta can we start the lift at 7?", { mentionIds: ["u-founder"] });
    await send(arjun, group, "reply", "From my side yes.", { replyToId: question.id });
  });

  await step("chat", "a task from a message", async () => {
    const message = await send(meera, group, "for-task", "The bolts for axis B are missing. We need them this week.");
    const { conversation } = await arjun.get(`${C}/conversations/${group}`);
    return (
      await arjun.post(`${C}/conversations/${group}/task-conversions`, {
        retryKey: "e2e-task-from-message",
        anchorMessageId: message.id,
        sources: [{ messageId: message.id, revision: message.revision }],
        task: { title: "Order the bolts for axis B", ownerId: "u-kabir", departmentId: "d-eng", projectId: "p-phoenix", priority: "high", status: "todo", dueDate: day(3) },
        expectedPolicyVersion: conversation.version,
        publication: { excerpt: "" },
      })
    ).id;
  });

  await step("chat", "a request from a message", async () => {
    const message = await send(kabir, group, "for-request", "Can purchasing find a second supplier for the ropes?");
    const { conversation } = await kabir.get(`${C}/conversations/${group}`);
    return (
      await kabir.post(`${C}/conversations/${group}/requests`, {
        retryKey: "e2e-request-from-message",
        anchorMessageId: message.id,
        sourceRevision: message.revision,
        expectedPolicyVersion: conversation.version,
        departmentId: "d-proc",
        title: "Second supplier for ropes",
        summary: "The team needs a second supplier for the crane ropes.",
      })
    ).id;
  });
}

/** What the phone flows of round 2 write in (mobile/.maestro/full-run.md), so that they do not disturb each other. */
export async function seedFlowChats({ step, as, founder }) {
  const ceo = await as("ceo");
  const chat = async (body, key, text, allowed) => {
    const id = await findOrCreate(founder, body);
    await send(founder, id, `${key}-1`, text);
    if (body.participantIds.includes("u-ceo")) await send(ceo, id, `${key}-2`, "Thank you, I will look at it today.");
    const { conversation } = await founder.get(`${C}/conversations/${id}`);
    if (allowed && conversation.forwarding === "deny") await founder.patch(`${C}/conversations/${id}`, { expectedVersion: conversation.version, forwarding: "selected" });
    return id;
  };
  const group = (title) => ({ kind: "group", title, public: false, participantIds: ["u-ceo", "u-head"] });
  await step("flows", "a forum with one topic", () =>
    chat({ kind: "channel", title: "Site questions", public: true, participantIds: ["u-ceo", "u-head", "u-neha"], layout: "forum", forumTags: ["Safety", "Material"] }, "forum", "Which gloves do we use at the paint shop?"),
  );
  await step("flows", "a group that allows forwarding", () => chat(group("Lift plan team"), "forward", "The crane comes at 7 on Monday.", true));
  await step("flows", "two chats to forward to", async () => [
    await chat(group("Safety team"), "to-1", "New helmets are in the store."),
    await chat(group("Paint shop team"), "to-2", "The second coat is dry."),
  ]);
  await step("flows", "a group without forwarding", () => chat(group("Budget talks"), "own", "The numbers of December are ready."));
  // Exactly the founder, a manager, finance and one member (calls/group-call and calls/tools)
  await step("flows", "a group for calls", () =>
    chat({ kind: "group", title: "Crane morning call", public: false, participantIds: ["u-ananya", "u-finance", "u-member"] }, "calls", "We talk at 9 every morning."),
  );
  await step("flows", "a preset for a new person", async () => {
    const { items } = await founder.get(`${C}/people/presets`);
    if (items.some(({ name }) => name === "Site engineer")) return "there";
    const { templates } = await founder.get(`${C}/task-templates`);
    const first = templates.find(({ name }) => name === "Machine inspection");
    if (!first) throw new Error("the template Machine inspection is missing");
    return (
      await founder.post(`${C}/people/presets`, {
        retryKey: "e2e-preset",
        name: "Site engineer",
        description: "For new people on a site.",
        membership: { role: "member", departmentId: "d-eng", managerId: "", title: "Site engineer", capacityHours: 40 },
        templateIds: [first.id],
        archived: false,
      })
    ).id;
  });
}

/** Also used after a reset: then "in 10 minutes" must be new. */
export async function seedMeetings({ step, founder }, group) {
  const now = Date.now();
  const key = String(now);
  const invite = async (name, body) => {
    const meeting = await founder.post(`${C}/meetings`, {
      conversationId: group,
      retryKey: `e2e-${name}-${key}`,
      kind: "one_time",
      timeZone: ZONE,
      callKind: "video",
      inviteeIds: ["u-head", "u-member", "u-kabir"],
      ...body,
    });
    return { id: meeting.id, occurrence: meeting.occurrences[0].id };
  };
  const guestLink = async (meeting, label, minutes) =>
    founder.post(`${C}/meetings/${meeting.id}/guest-links`, { occurrenceId: meeting.occurrence, maxUses: 10, label, ...(minutes ? { expiresInMinutes: minutes } : {}) });

  const soon = await step("meetings", "a meeting that starts in 10 minutes", () =>
    invite("soon", { title: "Lift plan for Monday", description: "Short talk about the crane.", localStart: localMinute(now + 10 * 60_000), durationMinutes: 60, reminderMinutes: 5 }),
  );
  const tomorrow = await step("meetings", "a meeting tomorrow", () =>
    invite("tomorrow", { title: "Weekly site meeting", kind: "recurring", recurrence: { frequency: "weekly", interval: 1, count: 4 }, description: "Open points of the week.", localStart: `${day(1, now)}T11:00`, durationMinutes: 45, reminderMinutes: 15 }),
  );
  await step("meetings", "guest links: one that works and one that ended", async () => {
    if (!soon || !tomorrow) throw new Error("a meeting is missing");
    const works = await guestLink(soon, "Crane company", 600);
    const ended = await guestLink(tomorrow, "Old link");
    writeJson("guest-links.json", { works: works.url, ended: ended.url });
    await founder.post(`${C}/meetings/${tomorrow.id}/guest-links/${ended.link.id}/revoke`, {});
  });
}
