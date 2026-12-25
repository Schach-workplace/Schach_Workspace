// M11-T11.1: change what a person is and may do in the company, correct the sign-in email, bring somebody back, and
// send a link for a new password. The typed text stays in memory while the page is open; the own password does not.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { businessAttemptGeneration } from "../../../businessAttempts";
import { client } from "../../../client";
import { useExecutionGuard } from "../../../execution";
import type { PeoplePerson } from "../../../people";
import { capacityValid, membershipForSubmission, type CapacityDraft } from "../../../peopleCapacity";
import { useRamInput } from "../../../ramInput";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useUnsavedForm } from "../../shell/unsavedForm";
import { usePeopleContext } from "./usePeopleContext";

const membershipOf = (person: PeoplePerson) => ({
  expectedVersion: person.membershipVersion,
  employeeId: person.employeeId ?? "",
  role: person.role,
  departmentId: person.departmentId,
  managerId: person.managerId,
  title: person.title,
  capacityHours: person.capacityHours,
});
export type AccessDraft = ReturnType<typeof membershipOf> & CapacityDraft;

export function usePersonAccess(person: PeoplePerson) {
  const w = useWorkspace();
  const context = usePeopleContext();
  const [draft, setDraft, retire] = useRamInput<AccessDraft>("$people-membership:" + person.id, "draft", () =>
    membershipOf(person),
  );
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [reactivate, setReactivate] = useState(false);
  const pending = useRef(false);
  const [expectedEmail, setExpectedEmail] = useState(person.email);
  const [email, setEmail] = useState(person.email);
  const [actorPassword, setActorPassword] = useState("");
  // Nobody reads a password that was left in an open app
  if (!w.foreground && actorPassword) setActorPassword("");
  const mayCorrect = w.work?.me.role === "founder" && !!w.session && w.session.user.id !== person.id;
  const nextEmail = email.trim().toLowerCase();
  const emailChanged = mayCorrect && nextEmail !== expectedEmail.toLowerCase();
  const valid =
    context.ready &&
    !!draft.expectedVersion &&
    capacityValid(draft) &&
    (!emailChanged || (!!actorPassword && !!nextEmail));
  // The person can change on the server while the form is open. That is not typing.
  const [opened] = useState(person);
  const loaded = context.data?.people.find((p) => p.id === person.id);
  const typed =
    emailChanged ||
    reactivate ||
    ![opened, person, loaded].some((p) => p && JSON.stringify(membershipOf(p)) === JSON.stringify(draft));
  const sent = useUnsavedForm(typed);
  // The person itself comes from the lists of the app: it stays hidden until a good read
  const [refused, setRefused] = useState(false);
  if (context.denied && !refused) {
    setRefused(true);
    setEmail(expectedEmail);
    setActorPassword("");
    setReactivate(false);
    setFailure(null);
  }
  if (context.ready && refused) setRefused(false);
  const dropTyped = useEffectEvent(() => {
    retire();
  });
  useEffect(() => {
    if (refused) dropTyped();
  }, [refused]);

  /** @param onSaved the change is saved: close the page. The lists are read again after it. */
  async function save(onSaved: () => void) {
    if (!valid || pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailure(null);
    setActorPassword("");
    const generation = client.generation;
    const authority = businessAttemptGeneration();
    const current = () => generation === client.generation && authority === businessAttemptGeneration();
    try {
      await client.request("/companies/" + w.company + "/people/" + person.id, "PATCH", {
        ...membershipForSubmission(draft),
        ...(emailChanged ? { email: nextEmail, expectedEmail, actorPassword } : {}),
        ...(!person.active && reactivate ? { active: true } : {}),
      });
      if (!current()) return;
      retire(draft);
      sent();
      onSaved();
      await w.refresh();
    } catch (e) {
      if (current()) setFailure(e);
    } finally {
      pending.current = false;
      if (current()) setBusy(false);
    }
  }

  /** Takes the person as the server has it now. What was typed goes away. */
  function loadAgain() {
    if (!loaded) return;
    setDraft(membershipOf(loaded));
    setActorPassword("");
    setEmail(loaded.email);
    setExpectedEmail(loaded.email);
    setReactivate(false);
    setFailure(null);
  }
  const [reloading, setReloading] = useState(false);
  const takeAnswer = useEffectEvent(() => {
    setReloading(false);
    loadAgain();
  });
  useEffect(() => {
    if (!reloading || !context.ready) return;
    let waits = true;
    void Promise.resolve().then(() => {
      if (waits) takeAnswer();
    });
    return () => {
      waits = false;
    };
  }, [reloading, context.ready]);

  // What the server has now, or what the lists of the app have while it is read
  const before = loaded ?? person;

  return {
    context,
    refused,
    draft,
    set: (change: Partial<AccessDraft>) => setDraft({ ...draft, ...change }),
    /** Only the founder corrects the sign-in email, and not the own one. */
    mayCorrect,
    email,
    setEmail: (value: string) => {
      setEmail(value);
      setActorPassword("");
    },
    expectedEmail,
    emailChanged,
    actorPassword,
    setActorPassword,
    reactivate,
    setReactivate,
    /** The person must sign in again after this change. */
    signsOut:
      draft.role !== before.role ||
      draft.departmentId !== before.departmentId ||
      draft.managerId !== before.managerId ||
      reactivate ||
      emailChanged,
    before,
    typed,
    valid,
    busy,
    failure,
    save,
    loadAgain,
    /** After "changed meanwhile": asks the server first, then takes the answer. */
    readAgain: () => {
      setReloading(true);
      context.retry();
    },
    reloading,
    /** Throws away what was typed, before the page closes. */
    discard: () => {
      retire();
      sent();
    },
  };
}
export type PersonAccess = ReturnType<typeof usePersonAccess>;

/** A link for a new password by email. It works once, for 30 minutes. */
export function usePasswordLink(person: Pick<PeoplePerson, "id" | "email" | "membershipVersion">) {
  const w = useWorkspace();
  const guard = useExecutionGuard(JSON.stringify([person.id, person.email, person.membershipVersion]));
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const pending = useRef(false);
  useEffect(() => {
    let live = true;
    void client
      .publicRequest<{ available: boolean }>(client.endpoint, "/auth/password-reset")
      .then((r) => {
        if (live) setAvailable(r.available);
      })
      .catch(() => {
        if (live) setError("Unable to check email delivery.");
      });
    return () => {
      live = false;
    };
  }, []);

  /** @param ask the question before it is sent. The person and the company must still be the same after it. */
  async function send(ask: () => Promise<boolean>): Promise<{ sent: boolean; error?: unknown }> {
    if (!available || pending.current) return { sent: false };
    const current = guard();
    pending.current = true;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      if (!(await ask()) || !current()) return { sent: false };
      const result = await client.request<{ message: string }>(
        `/companies/${encodeURIComponent(w.company)}/people/${encodeURIComponent(person.id)}/password-reset`,
        "POST",
        {},
      );
      if (!current()) return { sent: false };
      setMessage(result.message);
      return { sent: true };
    } catch (e) {
      if (!current()) return { sent: false };
      setError((e as Error).message);
      return { sent: false, error: e };
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  /** available: the server can send emails. */
  return { available, busy, message, error, send };
}
