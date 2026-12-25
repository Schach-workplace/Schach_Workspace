// M11-T09.4: one person: who it is, the hours of this week, the open tasks, and the direct chat with a message or a
// call. The buttons always mean this one person (D-PEOPLE-03). Chat and call are the ones of today, M7 and M8 change them.
import { randomUUID } from "expo-crypto";
import { router } from "expo-router";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PlanningView } from "../../../../shared/planning/types";
import { startChatCall, supportsNativeCalls } from "../../CallRuntime";
import { client } from "../../client";
import { useExecutionRead } from "../../execution";
import { grantableRoles, isLeader, type Invitation } from "../../invitationRules";
import { peopleDirectory } from "../../peopleDirectory";
import { useMessage } from "../../ui/Message";
import { companyDate, shiftDate } from "../../workDates";
import { useRecordingConsent } from "../calls/engine/useRecordingConsent";
import { isShownAsCard } from "../calls/one/callCards";
import { firstName } from "../home/homeParts";
import { notSentMessage } from "../shell/keepForm";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { Person, WorkTask } from "../shell/workspaceTypes";
import { isClosed } from "../tasks/taskRights";

export type Contact = "message" | "audio" | "video";
export type PersonTask = { id: string; title: string; why: string };

const MOST_HOURS = 168;
const NO_HOURS = "No weekly hours set";

/** Monday of the week of this day. */
const mondayOf = (date: string) => shiftDate(date, -((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7));
const rounded = (hours: number) => Math.round(hours * 10) / 10;

/** Open tasks that the person owns, and tasks where the person waits as the reviewer. The nearest date first. */
export function openTasks(tasks: readonly WorkTask[], person: Pick<Person, "id" | "name">, me: string): PersonTask[] {
  const you = person.id === me;
  const name = firstName(person.name);
  const why = (task: WorkTask) => {
    if (task.ownerId === person.id) return you ? "You own this task" : `${name} owns this task`;
    return you ? "You are waiting for this" : `${name} is waiting for this`;
  };
  return tasks
    .filter(({ status, ownerId, reviewerId }) => !isClosed(status) && [ownerId, reviewerId].includes(person.id))
    .sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999"))
    .map((task) => ({ id: task.id, title: task.title, why: why(task) }));
}

/** Null: the line does not show. The server counts only tasks the reader may see, so others would get a wrong number. */
function useHours(person: Person | undefined): string | null {
  const { foreground, work } = useWorkspace();
  const [now] = useState(() => new Date());
  const monday = mondayOf(companyDate(now, work?.company.timezone || "Asia/Kolkata"));
  const role = work?.me.role;
  const allowed =
    foreground && !!person?.active && (isLeader(role) || role === "viewer" || person.id === work?.me.id);
  const capacity = person?.capacityHours;
  const known = typeof capacity === "number" && capacity > 0 && capacity <= MOST_HOURS;
  const read = useExecutionRead<PlanningView>(
    `/planning/summary?from=${monday}&to=${shiftDate(monday, 6)}&ownerId=${encodeURIComponent(person?.id ?? "")}&departmentId=`,
    allowed && known,
  );
  if (!allowed || capacity === undefined || capacity === null) return null;
  if (!known) return NO_HOURS;
  if (read.error) return null;
  const week = read.data?.weeks?.[0];
  if (!week) return read.ready ? null : "Checking…";
  // Without planned work the server leaves the person out of the week
  const row = week.people.find(({ id }) => id === person.id);
  if (row && row.capacityState !== "recorded_positive") return NO_HOURS;
  return `${rounded(row?.remainingHours ?? 0)} of ${row?.recordedCapacity ?? capacity} hours planned`;
}

export function usePerson(id: string) {
  const w = useWorkspace();
  const say = useMessage();
  const work = w.foreground ? w.work : null;
  const me = work?.me;
  const person = work?.people.find((one) => one.id === id);
  const leader = isLeader(me?.role);
  const self = !!person && person.id === me?.id;

  // Somebody invited can be the planned head, so the person reports to an invitation
  const invited = useExecutionRead<{ invitations?: Invitation[] | null }>("/invitations?status=pending", leader);
  const invitations = leader ? invited.data?.invitations : null;
  const row = useMemo(
    () =>
      work ? peopleDirectory(work, invitations ?? []).rows.find((one) => !one.invited && one.id === id) : undefined,
    [work, invitations, id],
  );
  const hours = useHours(person);
  const tasks = useMemo(
    () => (work && person ? openTasks(work.tasks, person, work.me.id) : []),
    [work, person],
  );

  const consent = useRecordingConsent();
  const [busy, setBusy] = useState<Contact | null>(null);
  const pending = useRef(false);
  const alive = useRef(true);
  // A second try after a failure is the same call for the server
  const attempt = useRef<{ chat: string; kind: "audio" | "video"; retryKey: string } | null>(null);
  const latest = useRef(w);
  useLayoutEffect(() => {
    latest.current = w;
  });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** Opens the one direct chat of these two people, or makes it. A call starts inside that chat. */
  async function start(what: Contact) {
    const { company, session, device, call, conversations } = latest.current;
    if (!person || pending.current) return;
    const { name } = person;
    if (what !== "message" && call) {
      say({ kind: "info", title: "You are in a call already", detail: `Leave it first, then call ${name}.` });
      return;
    }
    const known = conversations.find(({ kind, peerId }) => kind === "dm" && peerId === id);
    if (what !== "message" && (known?.blockedByYou || known?.postingBlocked)) {
      say({
        kind: "refused",
        title: `You cannot call ${name}`,
        detail: known.blockedByYou ? "You blocked this person. Open the chat to change it." : "Calls and messages are blocked in this chat.",
      });
      return;
    }
    // Not the foreground: the question for the microphone takes the app away for a moment
    const same = () =>
      alive.current && latest.current.company === company && latest.current.session?.user.id === session?.user.id;
    pending.current = true;
    setBusy(what);
    try {
      let chat = known?.id;
      if (!chat) {
        const generation = client.generation;
        // The server gives the chat that exists when these two people already have one
        const made = await client.request<{ id: string }>(`/companies/${company}/conversations`, "POST", {
          kind: "dm",
          public: false,
          participantIds: [id],
        });
        if (!same() || generation !== client.generation) return;
        await latest.current.refresh();
        if (!same() || generation !== client.generation) return;
        chat = made.id;
      }
      if (what === "message") {
        router.push({ pathname: "/chat/[id]", params: { id: chat, company } });
        return;
      }
      if (!supportsNativeCalls() || !device) {
        router.push({ pathname: "/calls", params: { company, conversation: chat, kind: what } });
        return;
      }
      const before = attempt.current;
      const now =
        before?.chat === chat && before.kind === what ? before : { chat, kind: what, retryKey: randomUUID() };
      attempt.current = now;
      const connection = await startChatCall(company, chat, device, what, now.retryKey, same, consent.ask);
      if (same()) latest.current.setCall(connection);
      attempt.current = null;
    } catch (error) {
      // Busy, no answer or no connection has its own card on the screen already
      if (!same() || isShownAsCard(error)) return;
      if ((error as { status?: number }).status === 403)
        say({
          kind: "refused",
          title: what === "message" ? `You cannot write to ${name}` : `You cannot call ${name}`,
          detail: "One of you blocked the other, or your access changed.",
        });
      else
        say(
          notSentMessage(error, {
            title: what === "message" ? `Chat with ${name} not opened` : "The call did not start",
            tryAgain: () => {
              // The red card stays when the page is closed: then the person looks at the page first
              if (alive.current) void start(what);
              else router.push({ pathname: "/people/[id]", params: { id, company } });
            },
          }),
        );
    } finally {
      pending.current = false;
      if (alive.current) setBusy(null);
    }
  }

  const others = !!person?.active && !self;
  const viewer = me?.role === "viewer"; // the server lets a viewer read a chat, but not start one or call
  const mayGrant = !!person && grantableRoles(me?.role ?? "").includes(person.role);
  return {
    /** The lists of the company are here. Without a person: this one cannot be seen. */
    ready: !!work,
    person,
    self,
    row,
    hours,
    tasks,
    contacts: [
      ...(others && (!viewer || w.conversations.some(({ kind, peerId }) => kind === "dm" && peerId === id))
        ? (["message"] as const)
        : []),
      ...(others && !viewer ? (["audio", "video"] as const) : []),
    ] as Contact[],
    start: (what: Contact) => void start(what),
    busy,
    /** The question of a recorded call before joining, for ConsentSheet. */
    consent: { view: consent.view, onAnswer: consent.answer },
    /** What a leader may do with this person. The server checks every one again. */
    rights: {
      access: leader && mayGrant,
      password: leader && mayGrant && others,
      leaves: leader && !!person && !self,
    },
  };
}
export type PersonState = ReturnType<typeof usePerson>;
