// M3-T07.1: starts AI help on chosen records. The server first proves that this person may read exactly these
// records, and only that proof can be sent. When the answer is lost, the same request with the same key is sent again.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { canonicalSelection, selectionIdentity } from "../../../../../shared/intelligence/selection";
import type {
  IntelligenceOperation,
  IntelligencePreview,
  IntelligenceSourceKind,
  IntelligenceSourceRequest,
} from "../../../../../shared/intelligence/types";
import { businessAttemptGeneration, subscribeAttempts } from "../../../businessAttempts";
import { client } from "../../../client";
import { useExecutionMutation, useExecutionRead } from "../../../execution";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useOfferedKinds } from "./useOfferedKinds";

export type LocalHelpChoice = { label: string; source: IntelligenceSourceRequest };
/** For a report that is read again and again: ready is false while its newest facts are on their way. */
export type SourceRead = { ready: boolean; denied: boolean };

export const MOST_RECORDS = 50;
const FORM = "$intelligence-enqueue";

const WORDS: readonly IntelligenceSourceKind[] = ["message", "record", "transcript", "task_fields", "task_comment"];
/** What each kind can read. The server has the same list. */
const READS: Record<IntelligenceOperation, readonly IntelligenceSourceKind[]> = {
  summary: WORDS,
  action_draft: WORDS,
  transcript: ["voice_media"],
  report_explanation: [
    "expense_fields", "goal_fields", "goal_measurement", "planning_projection", "report_current", "report_snapshot",
  ],
};

type Consent = { about: string; proof?: string };
export type HelpProblem = { title: string; detail: string };

type LocalHelp = {
  choices: readonly LocalHelpChoice[];
  operation: IntelligenceOperation;
  sourceRead?: SourceRead;
  onStarted: (jobId: string) => void;
};

/** The server writes "no end" as the year 1: the proof of a task never ends by itself. */
const isOver = (expiresAt: string) => {
  const end = Date.parse(expiresAt);
  return end > 0 && end <= Date.now();
};
const same = (a: LocalHelpChoice, b: LocalHelpChoice) => selectionIdentity(a.source) === selectionIdentity(b.source);

/** Give the sheet a key with company, person and access. */
export function useLocalHelp({ choices, operation, sourceRead, onStarted }: LocalHelp) {
  const w = useWorkspace();
  const offered = useOfferedKinds();
  const [wanted, setWanted] = useState(operation);
  const [picked, setPicked] = useState<readonly LocalHelpChoice[]>([]);
  const [consent, setConsent] = useState<Consent | null>(null);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // --- What can be chosen ---
  const refused = !!sourceRead?.denied;
  const waiting = !refused && (!w.foreground || (!!sourceRead && !sourceRead.ready));
  // A report gives its facts a new name with each reading: the chosen ones stay until the person takes the newest
  const chosen = sourceRead ? picked : picked.map((one) => choices.find((now) => same(now, one)) ?? one);
  const known = [...choices, ...picked];
  const kinds = (offered.kinds ?? []).filter((kind) => known.some(({ source }) => READS[kind].includes(source.kind)));
  const kind = kinds.includes(wanted) ? wanted : undefined;
  const fits = ({ source }: LocalHelpChoice) => !!kind && READS[kind].includes(source.kind);
  const used = chosen.filter(fits);
  const sources = used.map(({ source }) => source);
  const isOn = (choice: LocalHelpChoice) => used.some((one) => same(one, choice));
  const rows = waiting || refused ? [] : (sourceRead && picked.length ? picked : choices).filter(fits);

  // --- The proof of the server ---
  const oneTooMany = kind === "transcript" && sources.length > 1;
  const checkable = !!kind && sources.length > 0 && !oneTooMany;
  const proofRead = useExecutionRead<IntelligencePreview>(
    "/intelligence/selection-preview",
    checkable && !waiting && !refused,
    checkable ? canonicalSelection({ operation: kind, sources }) : undefined,
    { refreshOnWorkspaceUpdate: !!sourceRead },
  );
  const proof = proofRead.data;
  const { retry } = proofRead;
  const again = useRef(retry);
  useEffect(() => {
    again.current = retry;
  }, [retry]);
  const expiresAt = proof?.expiresAt;
  useEffect(() => {
    const wait = Date.parse(expiresAt ?? "") - Date.now();
    // Over already: the clock of this phone is wrong, and reading again would never end
    if (!(wait > 0)) return;
    const timer = setTimeout(() => again.current(), wait);
    return () => clearTimeout(timer);
  }, [expiresAt]);

  // --- The yes of the person: only for these records, this person and this access ---
  const retirement = useSyncExternalStore(subscribeAttempts, businessAttemptGeneration);
  const about = JSON.stringify([
    client.endpoint, client.generation, w.company, w.session?.user.id, w.work?.readBasis, w.policyEpoch, retirement,
    kind, sources,
  ]);
  const proven = proof && JSON.stringify([proof.selectionHash, proof.policyVersion]);
  if (consent) {
    const other = !!proven && !!consent.proof && consent.proof !== proven;
    if (consent.about !== about || !w.foreground || refused || !kind || proofRead.error || other) setConsent(null);
    else if (proven && !consent.proof) setConsent({ about, proof: proven });
  }

  const enqueue = useExecutionMutation(
    FORM,
    sources.map((one) => (one.conversationId ? "/conversations/" + one.conversationId : "/tasks/" + (one.parentId || one.id))),
  );
  const { attempt } = enqueue;

  function problem(): HelpProblem | null {
    if (refused || proofRead.denied)
      return { title: "A record cannot be read any more", detail: "Your access may have changed. Choose other records." };
    if (!kind) return { title: "Choose what you need", detail: "Choose one of the kinds of help." };
    if (!sources.length) return { title: "A record is missing", detail: "Choose at least one record that AI may read." };
    if (oneTooMany) return { title: "Choose one recording", detail: "AI can write down one recording at a time." };
    if (proofRead.error)
      return { title: "The records could not be checked", detail: "Something in them changed, or the server did not answer." };
    if (!consent) return { title: "The tick is missing", detail: "Say that these records may be read." };
    if (waiting || !offered.sure || !proof) return { title: "One moment", detail: "We are checking the records." };
    return null;
  }
  const missing = problem();

  async function send(payload: Record<string, unknown>) {
    setError("");
    try {
      await enqueue.execute<{ jobId: string }>("/intelligence/jobs", payload, "POST", ({ jobId }) => {
        if (alive.current) onStarted(jobId);
      });
    } catch (failure) {
      if (!alive.current) return;
      const { status = 0, message } = failure as { status?: number; message?: string };
      const no = status >= 400 && status < 500;
      // A clear no: nothing was made, so the next request may be another one
      if (no) enqueue.abandon();
      setError(
        no && message ? message : "No answer came. Your request may have arrived. Try again: it never starts twice.",
      );
    }
  }

  const change = () => {
    setConsent(null);
    setError("");
  };

  function status(): "loading" | "failed" | "none" | "refused" | "nothing" | "ready" {
    if (!offered.kinds) return offered.failed ? "failed" : "loading";
    if (!offered.kinds.length) return "none"; // this server has no AI help
    if (kinds.length) return "ready";
    return refused ? "refused" : waiting ? "loading" : "nothing";
  }

  return {
    status: status(),
    readAgain: offered.readAgain,
    kinds,
    kind,
    chooseKind: (next: IntelligenceOperation) => {
      change();
      setWanted(next);
    },
    rows,
    /** The report is read again: its facts come back in a moment. */
    waiting,
    count: sources.length,
    isOn,
    /** False: 50 records are chosen already. */
    toggle: (choice: LocalHelpChoice): boolean => {
      const on = isOn(choice);
      if (!on && sources.length >= MOST_RECORDS) return false;
      change();
      setPicked(on ? picked.filter((one) => !same(one, choice)) : [...picked, choice]);
      return true;
    },
    /** Only for a report: its chosen facts stay as they are until the person takes the newest. */
    takeLatest:
      sourceRead && picked.length && !waiting && !refused && choices.some((one) => !isOn(one))
        ? () => {
            change();
            setPicked(choices.slice(0, MOST_RECORDS));
          }
        : undefined,
    checkAgain: proofRead.error && !proofRead.denied ? retry : undefined,
    agreed: !!consent,
    agree: (yes: boolean) => setConsent(yes && sources.length ? { about, proof: proven } : null),
    missing,
    /** The answer to a request was lost. Start sends the same one again. */
    unknown: attempt?.state === "unknown" && !enqueue.busy,
    busy: enqueue.busy,
    error,
    start() {
      if (enqueue.busy) return;
      if (attempt?.state === "unknown") return void send(attempt.payload);
      if (missing || !proof || !kind) return;
      if (isOver(proof.expiresAt)) {
        setError("The records are checked once more. Then press Start again.");
        retry();
        return;
      }
      void send({
        operation: kind,
        sources,
        selectionHash: proof.selectionHash,
        optIn: { accepted: true, policyVersion: proof.policyVersion },
      });
    },
  };
}
