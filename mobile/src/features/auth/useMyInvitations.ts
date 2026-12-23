import { useEffect, useRef, useState } from "react";
import { client } from "../../client";

export interface Invitation {
  id: string;
  email: string;
  role: string;
  title: string;
  invitedByName: string;
  status: string;
  expiresAt: string;
  companyId?: string;
  companyName?: string;
  departmentId?: string;
  employeeId?: string;
  employeeName?: string;
  capacityHours?: number;
}

/**
 * Open invitations of the signed-in account. After joining, reloadSession
 * opens the joined company.
 */
export function useMyInvitations({ reloadSession }: {
  reloadSession: (companyId?: string) => Promise<void>;
}) {
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [answering, setAnswering] = useState<{ id: string; answer: "accept" | "decline" } | null>(null);
  const [error, setError] = useState("");
  const [unreachable, setUnreachable] = useState(false);
  const [reading, setReading] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const pending = useRef(false);

  const reload = () => {
    setReading(true);
    setReadFailed(false);
    setAttempt((value) => value + 1);
  };
  useEffect(() => {
    let live = true;
    void client
      .request<{ invitations: Invitation[] }>("/invitations")
      .then((r) => live && setInvitations(r.invitations ?? []))
      .catch(() => {
        if (live) {
          setInvitations([]);
          setReadFailed(true);
        }
      })
      .finally(() => live && setReading(false));
    return () => {
      live = false;
    };
  }, [attempt]);

  /** One answer at a time, sent once. The list is read again afterwards. */
  const send = (id: string, answer: "accept" | "decline", after?: () => Promise<void>) => {
    if (pending.current) return Promise.resolve();
    pending.current = true;
    setAnswering({ id, answer });
    setError("");
    setUnreachable(false);
    return client
      .request(`/invitations/${id}/${answer}`, "POST", {})
      .then(() => after?.())
      .catch((e: Error) => {
        setError(e.message);
        setUnreachable("code" in e && e.code === "network");
      })
      .finally(() => {
        pending.current = false;
        setAnswering(null);
        reload();
      });
  };

  return {
    invitations,
    state: invitations.length
      ? ("list" as const)
      : reading
        ? ("loading" as const)
        : readFailed
          ? ("failed" as const)
          : ("empty" as const),
    reload,
    /** The invitation that is being answered now, and how. */
    answering,
    /** No answer is possible while one is sent or the list is read. */
    locked: !!answering || reading,
    accept: (invitation: Invitation) =>
      send(invitation.id, "accept", () => reloadSession(invitation.companyId)),
    decline: (invitation: Invitation) => send(invitation.id, "decline"),
    error,
    /** No answer at all: no internet, or a silent server. */
    unreachable,
  };
}
