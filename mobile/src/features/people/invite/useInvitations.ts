// M11-T12.1: the open invitations of the company: send one, send it again, withdraw it. When no answer comes, the list
// is read before anything goes out again, so nobody gets two emails.
import { useRef, useState } from "react";
import { client } from "../../../client";
import { useExecutionGuard } from "../../../execution";
import { isLeader, type Invitation } from "../../../invitationRules";
import { usePeopleRead } from "../../../people";
import { useWorkspace } from "../../shell/WorkspaceProvider";

export type InviteFields = {
  email: string;
  title: string;
  capacityInput: string;
  role: string;
  departmentId: string;
};
export type InviteJob =
  | { kind: "send"; fields: InviteFields; before: string[] } // before: the invitations that were there already
  | { kind: "again" | "withdraw"; invitation: Invitation };
export type InviteAnswer =
  | { kind: "done"; job: InviteJob }
  | { kind: "failed" | "lost"; job: InviteJob; error: unknown }
  | null; // nothing was sent, or the page belongs to another company by now

type InvitationList = { invitations: Invitation[]; available: boolean };
const LIST = "/invitations?status=pending";

const plainEmail = (email: string) => email.trim().toLowerCase();
const partsOf = (error: unknown) => (error ?? {}) as { status?: unknown; code?: unknown; message?: unknown };

/** The server refused it, so nothing was sent. */
function saidNo(error: unknown): boolean {
  const { status, code } = partsOf(error);
  if (typeof status !== "number") return false;
  return (status >= 400 && status < 500) || (typeof code === "string" && code.startsWith("email_"));
}

function requestOf(job: InviteJob): { path: string; body: object } {
  if (job.kind !== "send")
    return { path: `/${job.invitation.id}/${job.kind === "again" ? "resend" : "revoke"}`, body: {} };
  const { email, role, departmentId, title, capacityInput } = job.fields;
  return {
    path: "",
    body: { email: email.trim(), role, departmentId, title: title.trim(), capacityHours: Number(capacityInput) },
  };
}

/** Did it happen, although no answer came? */
function happened(job: InviteJob, now: readonly Invitation[]): boolean {
  if (job.kind === "send")
    return now.some(({ id, email }) => plainEmail(email) === plainEmail(job.fields.email) && !job.before.includes(id));
  const found = now.find(({ id }) => id === job.invitation.id);
  return job.kind === "withdraw" ? !found : !!found && found.expiresAt !== job.invitation.expiresAt;
}

/** Words for a refusal. */
export function inviteErrorText(error: unknown): string {
  const { status, code, message } = partsOf(error);
  if (typeof code === "string" && code.startsWith("email_"))
    return "Your server cannot send email yet. Nothing was sent.";
  if (status === 429) return "Too many invitations were sent. Try again in 15 minutes.";
  if (status === 404 || status === 409 || (typeof message === "string" && message.startsWith("Only a pending")))
    return "This invitation was answered or changed already.";
  if (typeof status === "number" && status >= 400 && status < 500 && typeof message === "string" && message)
    return message;
  return "Nothing was sent. Check your internet, then try again.";
}

export function useInvitations() {
  const { company, work } = useWorkspace();
  const read = usePeopleRead<InvitationList>(LIST, isLeader(work?.me.role), undefined, {
    refreshOnWorkspaceUpdate: false,
  });
  const guard = useExecutionGuard("company-invitations");
  const working = useRef(false);
  const [busy, setBusy] = useState(""); // "new" or the ID of an invitation
  const [lost, setLost] = useState<{ job: InviteJob; error: unknown } | null>(null);
  const all = read.data?.invitations ?? [];

  async function look(job: InviteJob, error: unknown): Promise<InviteAnswer> {
    try {
      const { invitations } = await client.request<InvitationList>(`/companies/${company}${LIST}`);
      return happened(job, invitations) ? { kind: "done", job } : { kind: "failed", job, error };
    } catch {
      return { kind: "lost", job, error };
    }
  }

  /** While an answer is missing, every call only looks what became of the job before. */
  async function run(next: InviteJob): Promise<InviteAnswer> {
    if (working.current || !read.ready) return null;
    working.current = true;
    const current = guard();
    const job = lost?.job ?? next;
    setBusy(job.kind === "send" ? "new" : job.invitation.id);
    let answer: InviteAnswer;
    if (lost) answer = await look(job, lost.error);
    else
      try {
        const { path, body } = requestOf(job);
        await client.request(`/companies/${company}/invitations${path}`, "POST", body);
        answer = { kind: "done", job };
      } catch (error) {
        if (saidNo(error)) answer = { kind: "failed", job, error };
        else answer = current() ? await look(job, error) : { kind: "lost", job, error };
      }
    working.current = false;
    setBusy("");
    setLost(answer?.kind === "lost" ? { job, error: answer.error } : null);
    if (!current()) return null;
    read.retry();
    return answer;
  }

  return {
    state: read.ready ? ("ready" as const) : read.error ? ("failed" as const) : ("loading" as const),
    retry: read.retry,
    /** undefined: not known yet. false: this server sends no email. */
    available: read.data?.available,
    rows: all.filter(({ status }) => status === "pending" || status === "expired"),
    busy,
    /** We do not know what became of this one. */
    lost: lost?.job ?? null,
    send: (fields: InviteFields) => run({ kind: "send", fields, before: all.map(({ id }) => id) }),
    again: (invitation: Invitation) => run({ kind: "again", invitation }),
    withdraw: (invitation: Invitation) => run({ kind: "withdraw", invitation }),
    check: (): Promise<InviteAnswer> => (lost ? run(lost.job) : Promise.resolve(null)),
  };
}
