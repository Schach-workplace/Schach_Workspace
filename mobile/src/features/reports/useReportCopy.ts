// M6-T06.1: a fixed copy of a report, its file and an older copy beside it. No look. The logic comes from
// src/HistoricalReports.tsx: nothing of the copy is shown while the server checks the access again.
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type {
  ExportJob,
  HistoricalRows,
  HistoricalSnapshot,
  ReportArtifact,
  ReportComparison,
} from "../../../../shared/reports/types";
import { client } from "../../client";
import { useExecutionMutation, useExecutionRead } from "../../execution";
import { useRamInput } from "../../ramInput";
import { ReportTransfer } from "../../reportClient";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { copyErrorText, fileState, UNSURE } from "./copyWords";
import { olderCopies, useSeenCopies, type SeenCopy } from "./seenCopies";

export type CopyKind = "job" | "snapshot";
type JobAnswer = { job: ExportJob; artifact: ReportArtifact | null };
export type OpenNumber = { code: string; part: "contributing" | "numerator" | "denominator" };

const STRICT = { keepWhileReading: false };
const CHECK_AGAIN_MS = 4000; // while the server makes the file

export type ReportCopy = ReturnType<typeof useReportCopy>;

export function useReportCopy(id: string, kind: CopyKind) {
  const w = useWorkspace();
  const zone = w.work?.company.timezone || "UTC";
  // In the memory of the app: the page goes away while the share sheet of the phone is open
  const [jobId, setJobId] = useRamInput(`$report-copy:${id}`, "job", kind === "job" ? id : "");
  const job = useExecutionRead<JobAnswer>(`/reports/exports/${encodeURIComponent(jobId || "none")}`, !!jobId, undefined, STRICT);

  // The state of the file stays while it is read again, but only for the same person, company and rights
  const rights = [w.company, w.session?.user.id, w.work?.readBasis, w.policyEpoch, w.recordEpoch, jobId].join(":");
  const [kept, setKept] = useState<{ rights: string; answer: JobAnswer } | null>(null);
  if (job.data && kept?.answer !== job.data) setKept({ rights, answer: job.data });
  if (job.error && kept) setKept(null);
  const live = w.foreground && !!w.work;
  const answer = !live || job.error ? undefined : (job.data ?? (kept?.rights === rights ? kept.answer : undefined));

  const [found, setFound] = useState(kind === "snapshot" ? id : "");
  if (!found && answer) setFound(answer.job.snapshotId);
  const snapshotId = found || answer?.job.snapshotId || "";
  const address = `/reports/history/snapshots/${encodeURIComponent(snapshotId || "none")}`;
  const snap = useExecutionRead<{ snapshot: HistoricalSnapshot }>(address, !!snapshotId, undefined, STRICT);

  const [opened, setOpened] = useState<OpenNumber | null>(null);
  const query = new URLSearchParams({
    metric: opened?.code ?? "state.cohort",
    membership: opened?.part ?? "contributing",
    limit: "100",
  });
  const rows = useExecutionRead<HistoricalRows>(`${address}/rows?${query}`, !!opened && snap.ready, undefined, STRICT);

  const [older, setOlder] = useState<SeenCopy | null>(null);
  const comparison = useExecutionRead<ReportComparison>(
    "/reports/history/compare",
    !!older && snap.ready,
    { leftSnapshotId: older?.id ?? "", rightSnapshotId: snapshotId },
    STRICT,
  );

  // An old file can be gone while its copy is still there: then a new file can be made
  const refused = !!(snap.denied || rows.denied || (job.denied && kind === "job"));
  const snapshot = live && !refused ? snap.data?.snapshot : undefined;

  const copies = useSeenCopies();
  // Only dates, no numbers: the open list of older copies stays during a check with the same rights
  const listed = snapshot ? olderCopies(copies.seen, snapshot) : null;
  const listKey = listed && [rights, ...listed.map((one) => one.id)].join(":");
  const [keptList, setKeptList] = useState<{ key: string; rights: string; choices: SeenCopy[] } | null>(null);
  if (listed && listKey && keptList?.key !== listKey) setKeptList({ key: listKey, rights, choices: listed });
  const choices = listed ?? (live && !refused && keptList?.rights === rights ? keptList.choices : []);
  const remember = useEffectEvent((one: HistoricalSnapshot) => copies.remember(one));
  useEffect(() => {
    if (snapshot) remember(snapshot);
  }, [snapshot]);
  const forget = useEffectEvent(() => copies.forget(snapshotId));
  useEffect(() => {
    if (refused) forget();
  }, [refused]);

  const [now, setNow] = useState(() => Date.now());
  const file = fileState(answer?.job, answer?.artifact, now, zone);
  const working = file.look === "waiting" || file.look === "working";
  const again = useEffectEvent(() => {
    setNow(Date.now());
    job.retry();
  });
  useEffect(() => {
    if (!working || !live || job.loading) return;
    const timer = setTimeout(() => again(), CHECK_AGAIN_MS);
    return () => clearTimeout(timer);
  }, [working, live, job.loading, answer]);

  const makeFile = useExecutionMutation(`$report-export:${snapshotId}`, snapshotId ? [address] : []);
  const stopFile = useExecutionMutation(`$report-cancel:${jobId}`);
  const [error, setError] = useState("");
  const [sharing, setSharing] = useState(false);
  const [transfer] = useState(() => new ReportTransfer());
  const stopped = useRef(false);

  const mayShare = !!snapshot && job.ready && live;
  const current = useRef(false);
  useLayoutEffect(() => {
    current.current = mayShare;
  }, [mayShare]);
  // Another company, other rights or a closed page: the file must not stay on the phone
  const scope = [rights, w.foreground, client.generation].join(":");
  useEffect(() => () => void transfer.cancel(), [scope, transfer]);
  useEffect(() => {
    if (!mayShare) void transfer.cancel();
  }, [mayShare, transfer]);

  async function run(work: () => Promise<unknown>) {
    setError("");
    try {
      await work();
    } catch (problem) {
      setError(copyErrorText(problem) ?? UNSURE);
    }
  }
  const make = () =>
    run(() =>
      makeFile.execute<{ job: ExportJob }>(
        "/reports/exports",
        makeFile.attempt?.payload ?? { snapshotId, csvSchemaVersion: 1 },
        "POST",
        (made) => setJobId(made.job.id),
      ),
    );
  const stop = () =>
    run(() =>
      stopFile.execute(`/reports/exports/${encodeURIComponent(jobId)}/cancel`, {}, "POST", () => {
        void transfer.cancel();
        job.retry();
      }),
    );

  /** true: the share sheet of the phone was open. The file is deleted from the phone after that. */
  async function share(): Promise<boolean> {
    if (sharing) return false;
    setError("");
    stopped.current = false;
    setNow(Date.now());
    setSharing(true);
    try {
      await transfer.share(w.company, jobId, () => current.current);
      return true;
    } catch {
      if (!stopped.current) setError("The file could not be shared. Check your internet, then try again.");
      return false;
    } finally {
      setSharing(false);
    }
  }

  return {
    zone,
    snapshot,
    refused,
    failed: !refused && !!(snap.error || (job.error && !job.denied)),
    loading: snap.loading || job.loading,
    reload() {
      job.retry();
      snap.retry();
    },
    file: {
      ...file,
      busy: makeFile.busy || stopFile.busy,
      sharing,
      ready: mayShare,
      /** There is a file, but its state is not known now. */
      unknown: !!jobId && !answer && !job.denied,
      checking: job.loading,
      check: job.retry,
      error,
      make,
      stop,
      share,
      stopSharing() {
        stopped.current = true;
        void transfer.cancel(true);
      },
    },
    list: {
      opened: snapshot ? opened : null,
      rows: rows.data?.rows ?? [],
      loading: rows.loading,
      failed: !!rows.error && !rows.denied,
      open: setOpened,
      close: () => setOpened(null),
      retry: rows.retry,
    },
    compare: {
      choices,
      chosen: older,
      choose: setOlder,
      loading: comparison.loading,
      failed: !!comparison.error,
      gone: !!comparison.denied,
      answer: snapshot ? comparison.data?.comparisons : undefined,
      retry: comparison.retry,
    },
  };
}
