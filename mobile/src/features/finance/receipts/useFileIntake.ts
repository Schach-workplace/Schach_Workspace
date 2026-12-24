// M5-T10.1 and M5-T11.1: one file on its way to the server: reserve, upload, safety check. A receipt is read after it.
// No look. The file is only in the memory and in the temporary folder of the app, and it is deleted as soon as the
// server has it, the page closes or the access changes. Nothing of it goes into a log.
import { File } from "expo-file-system";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { financeAssessmentMessage, type FinanceIntake, type ReceiptJob } from "../../../../../shared/finance/assistanceIntent";
import {
  authorizeCapture,
  authorizeFinanceFile,
  captureImage,
  captureOwner,
  chooseCapture,
  chooseFinanceFile,
  financeFileIntent,
  type CaptureScope,
  type PreviewFile,
} from "../../../capture";
import { client } from "../../../client";
import { useExecutionMutation, useExecutionRead } from "../../../execution";
import { useRamInput } from "../../../ramInput";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { fileHash } from "./fileHash";
import { useKept } from "./useKept";

export type FilePurpose = FinanceIntake["purpose"];
/** off: not switched on. byHand: this kind of file cannot be read. */
export type FileProblem = {
  kind: "off" | "byHand" | "full" | "camera" | "file" | "offline" | "other";
  text: string;
};

/** The sentence of an error. The words of the server are for people who know the program, so they are not shown. */
export function fileProblem(error: unknown): FileProblem {
  const status = (error as { status?: unknown } | null)?.status;
  const said = error instanceof Error ? error.message : "";
  if (/(extraction|finance intake) is unavailable/i.test(said))
    return { kind: "off", text: "This is not switched on. Fill the form by hand." };
  if (/manual entry/i.test(said))
    return { kind: "byHand", text: "We cannot read this kind of file. Take a photo of the receipt, or fill the form by hand." };
  if (/capacity reached/i.test(said))
    return { kind: "full", text: "There is no room for one more file. Remove a file that is not finished, then try again." };
  if (/^Camera (permission|disabled)/.test(said))
    return { kind: "camera", text: "The camera is off for this app. Turn it on in Settings, or choose a file." };
  if (/JPEG, PNG/.test(said)) return { kind: "file", text: "Choose a JPG, PNG or PDF file." };
  if (/UTF-8 CSV/.test(said)) return { kind: "file", text: "Choose a CSV file from your bank." };
  if (/bounded file/.test(said)) return { kind: "file", text: "This file is empty or too big. Choose another one." };
  if (/not the same file/.test(said)) return { kind: "file", text: said };
  if (/access changed|company changed|destination changed|server changed/i.test(said))
    return { kind: "other", text: "Your access changed. Start again." };
  if (status === 0 || (status === undefined && /network|connected|internet/i.test(said)))
    return { kind: "offline", text: "No answer from the server. Try again is safe." };
  return { kind: "other", text: "It did not work. Try again is safe." };
}

const statusOf = (error: unknown) => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : 0;
};
/** The server said no, so nothing was made under this key. */
const refused = (error: unknown) => statusOf(error) >= 400 && statusOf(error) < 500;

const RESERVE: Record<FilePurpose, string> = {
  receipt: "$finance-intake-reserve",
  statement: "$finance-intake-reserve:statement",
};
const RECEIPT_TYPES = ["image/jpeg", "image/png", "application/pdf"];

const scopeOf = (company: string, userId: string, id: string): CaptureScope => ({
  serverOrigin: client.endpoint,
  companyId: company,
  userId,
  targetKind: "finance_intake",
  targetId: id,
});

/** Chooses a file, or makes the place for a photo, and tells the server about it. */
export function useNewIntake(purpose: FilePurpose, onReserved: (id: string) => void) {
  const w = useWorkspace();
  const reserve = useExecutionMutation(RESERVE[purpose]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<FileProblem | null>(null);
  const waiting = useRef<PreviewFile | undefined>(undefined);
  const running = useRef(false);

  const place = [client.endpoint, w.company, w.session?.user.id, w.policyEpoch].join(":");
  const current = useRef(place);
  // The window of the phone puts the app into the background, so the newest one sends
  const latest = useRef(reserve);
  useLayoutEffect(() => {
    latest.current = reserve;
  });
  useLayoutEffect(() => {
    current.current = place;
    return () => {
      current.current = "";
    };
  }, [place]);

  useEffect(() => {
    const clear = () => {
      waiting.current?.delete();
      waiting.current = undefined;
    };
    const stop = client.registerCancellation(clear);
    return () => {
      stop();
      clear();
    };
  }, []);
  useEffect(() => {
    if (w.foreground) return;
    waiting.current?.delete();
    waiting.current = undefined;
  }, [w.foreground]);

  async function start(from: "camera" | "file" | "again", departmentId = "") {
    const userId = w.session?.user.id;
    if (running.current || !w.foreground || !w.work || !userId) return;
    const here = place;
    const intent = financeFileIntent(client.endpoint, w.company, userId, w.policyEpoch);
    const stillHere = () => {
      if (current.current !== here) throw new Error("Company access changed.");
    };
    running.current = true;
    setBusy(true);
    setProblem(null);
    let sent = false;
    try {
      let payload = from === "again" ? reserve.attempt?.payload : undefined;
      if (from === "again" && !payload) return;
      if (from === "camera") payload = { capture: true, purpose: "receipt", destinationDepartmentId: departmentId };
      if (!payload) {
        const file = await chooseFinanceFile(client.endpoint, w.company, userId, purpose);
        if (!file) return;
        waiting.current = file;
        if (purpose === "receipt" && !RECEIPT_TYPES.includes(file.mime)) throw new Error("Use a JPEG, PNG or PDF receipt.");
        const sha256 = await fileHash(file.uri);
        await authorizeFinanceFile(intent, purpose);
        stillHere();
        if (waiting.current !== file) throw new Error("Company access changed.");
        payload = {
          purpose,
          fileName: file.name,
          size: file.size,
          sha256,
          ...(purpose === "receipt" ? { destinationDepartmentId: departmentId } : {}),
        };
      }
      stillHere();
      sent = true;
      const { id } = await latest.current.execute<FinanceIntake>("/finance/intakes", payload);
      stillHere();
      const file = waiting.current;
      if (file) {
        const scope = scopeOf(w.company, userId, id);
        await authorizeCapture(scope);
        captureOwner(scope).select(file);
        waiting.current = undefined; // the upload has it now
      }
      onReserved(id);
    } catch (error) {
      const samePlace = current.current === here;
      // Without a clear answer the file stays, so that the same one can be sent again
      if (!samePlace || !sent || refused(error)) {
        waiting.current?.delete();
        waiting.current = undefined;
      }
      if (!samePlace) return;
      if (sent && refused(error)) latest.current.abandon();
      setProblem(fileProblem(error));
    } finally {
      running.current = false;
      if (current.current === here) setBusy(false);
    }
  }

  return {
    busy,
    problem,
    /** Sent, but no answer came. The same thing can be sent again. */
    unsure: !!reserve.attempt && !busy,
    start: (from: "camera" | "file", departmentId?: string) => start(from, departmentId),
    tryAgain: () => start("again"),
  };
}

export type IntakeStep = "photo" | "upload" | "check" | "wait" | "read";

/** What the app does by itself now. null: it needs the person, or there is nothing more to do. */
export function nextIntakeStep(intake: FinanceIntake | undefined, hasFile: boolean, agreed: boolean): IntakeStep | null {
  switch (intake?.state) {
    case "capture_reserved":
      return hasFile ? "upload" : agreed ? "photo" : null;
    case "reserved":
      return hasFile ? "upload" : null;
    case "uploaded":
      return "check";
    case "scanning":
      return financeAssessmentMessage(intake) ? null : "wait";
    case "clean":
      return intake.purpose === "receipt" && agreed ? "read" : null;
    default:
      return null;
  }
}

/** The safety check and the reading have no push, so the page asks again. */
export const ASK_AGAIN = 3000;
/** After this many questions the page says that the person may leave. */
export const SLOW_AFTER = 20;

export type IntakeHandlers = {
  started?: boolean; // the person pressed a button for this file just now, so it may be read
  onClose: () => void; // the file is gone: removed, or no photo was taken
  onReading?: (jobId: string) => void; // only for a receipt
};

/** Brings one reserved file to the end. Every step that needs nobody starts by itself. */
export function useIntake(id: string, { started = false, onClose, onReading }: IntakeHandlers) {
  const w = useWorkspace();
  const { company } = w;
  const userId = w.session?.user.id ?? "";
  const path = "/finance/intakes/" + id;
  const scope = useMemo(() => scopeOf(company, userId, id), [company, userId, id]);
  const owner = captureOwner(scope);
  const file = useSyncExternalStore(owner.subscribe, () => owner.state.file);

  const read = useExecutionRead<FinanceIntake>(path);
  const intake = useKept(read);
  const bind = useExecutionMutation("$intake-bind:" + id, [path]);
  const finalize = useExecutionMutation("$intake-finalize:" + id, [path]);
  const checkAgain = useExecutionMutation("$intake-assessment-retry:" + id, [path]);
  const extract = useExecutionMutation("$intake-extract:" + id, [path]);
  const cancel = useExecutionMutation("$intake-cancel:" + id, [path]);
  // The person wants this receipt to be read. A link alone never starts it
  const [agreed, setAgreed] = useRamInput("$intake:" + id, "optIn", started);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<FileProblem | null>(null);
  const [asked, setAsked] = useState(0);
  const running = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // The file does not outlive its page or the access
  useEffect(() => () => owner.clear(), [owner]);
  useEffect(() => {
    if (read.denied) owner.clear();
  }, [read.denied, owner]);

  async function upload(shown: PreviewFile, expectedVersion: number) {
    const now = await authorizeCapture(scope);
    if (bind.attempt || now.state === "capture_reserved") {
      const sha256 = await fileHash(shown.uri);
      await authorizeCapture(scope);
      await bind.execute(
        path + "/bind-content",
        bind.attempt?.payload ?? { expectedVersion, fileName: shown.name, size: shown.size, sha256 },
      );
    }
    await authorizeCapture(scope);
    try {
      await client.stageFinanceFile(company, id, new File(shown.uri));
    } catch (error) {
      if (!refused(error)) throw error;
      owner.clear();
      throw statusOf(error) === 409 ? new Error("This is not the same file. Choose the first one again, or remove it.") : error;
    }
    await authorizeCapture(scope);
    owner.clear();
  }

  /** One thing at a time. After it the file is read again, and the next step follows from its state. */
  async function run(work: (now: FinanceIntake) => Promise<"stay" | void>) {
    if (running.current || !intake) return;
    running.current = true;
    setBusy(true);
    setProblem(null);
    try {
      if ((await work(intake)) !== "stay" && alive.current) read.retry();
    } catch (error) {
      if (alive.current) setProblem(fileProblem(error));
    } finally {
      running.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const removeNow = async ({ version }: FinanceIntake) => {
    await cancel.execute(path + "/cancel", cancel.attempt?.payload ?? { expectedVersion: version });
    owner.clear();
    if (alive.current) onClose();
    return "stay" as const;
  };

  const advance = useEffectEvent((step: IntakeStep) => {
    void run(async (now) => {
      const expectedVersion = now.version;
      switch (step) {
        case "photo":
          // No photo: then the place for it goes away too
          return (await captureImage(scope)) ? undefined : removeNow(now);
        case "upload":
          return file ? upload(file, expectedVersion) : undefined;
        case "check":
          await finalize.execute(path + "/finalize", finalize.attempt?.payload ?? { expectedVersion });
          return;
        case "wait":
          setAsked((times) => times + 1);
          return;
        case "read":
          await extract.execute<ReceiptJob>(
            "/finance/receipt-extractions",
            extract.attempt?.payload ?? {
              source: { kind: "intake", id, expectedVersion },
              destinationDepartmentId: now.destinationDepartmentId,
              optIn: true,
            },
            "POST",
            (job) => {
              if (alive.current) onReading?.(job.id);
            },
          );
          return "stay";
      }
    });
  });
  const step = busy || problem ? null : nextIntakeStep(read.data, !!file, agreed);
  useEffect(() => {
    if (!step) return;
    const timer = setTimeout(() => advance(step), step === "wait" ? ASK_AGAIN : 0);
    return () => clearTimeout(timer);
  }, [step, read.data]);

  return {
    intake,
    file,
    denied: !!read.denied,
    notLoaded: !!read.error && !read.denied,
    busy,
    problem,
    agreed,
    slow: asked >= SLOW_AFTER,
    /** Reads the state first: the step before may have worked although no answer came. */
    tryAgain: () => {
      setProblem(null);
      const assessment = intake?.assessment;
      if (intake?.state === "scanning" && (assessment?.retryable || checkAgain.attempt))
        void run(async ({ version }) => {
          await checkAgain.execute(
            path + "/finalize",
            checkAgain.attempt?.payload ?? { expectedVersion: version, retryAssessment: true },
          );
        });
      else read.retry();
    },
    /** For a photo that is not taken yet and for a receipt that is not read yet. */
    agree: () => {
      setProblem(null);
      setAgreed(true);
    },
    chooseAgain: () => run(async () => ((await chooseCapture(scope)) ? undefined : "stay")),
    remove: () => run(removeNow),
  };
}
export type IntakeControl = ReturnType<typeof useIntake>;
