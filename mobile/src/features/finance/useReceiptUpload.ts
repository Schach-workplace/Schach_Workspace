// M5-T04.1: the photos of an expense form, and the way to the server: save the draft, upload each photo, read the
// new version, send. The server takes a receipt only for an expense that exists, so the photos wait on the phone.
//
// Never two expenses: each try of the same new expense has the same retryKey, and once its ID is known the form only
// changes that expense. Never sent without the receipt: "send" goes out only after every photo is on the server.
// When an answer gets lost, the app reads the expense first and decides on what is there.
//
// The camera sends the app to the background and the page can be made anew behind it. So everything here lives
// outside of the page, only in memory, and ends with the access (registerScopeReset).
import * as Crypto from "expo-crypto";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { useSyncExternalStore } from "react";
import { registerScopeReset } from "../../../../shared/communication/scopeReset";
import { beginAttempt, businessKey, clearAttemptScope, readAttempt, retireAttempt, useBusinessAttempt } from "../../businessAttempts";
import { appendCapture, companyFileIntent, type CaptureScope, type PreviewFile } from "../../capture";
import { CaptureOwner } from "../../captureOwner";
import { client } from "../../client";
import { refusalWords, type RefusalWords } from "../expenses/expenseWords";
import { readExpense } from "../expenses/useExpense";
import { isRefused } from "../shell/accessRule";
import { keptForms } from "../shell/keepForm";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { NativeExpense } from "../shell/workspaceTypes";
import type { PreparedExpense, SendGoal } from "./useExpenseDraft";
import { askSystem } from "../shell/systemQuestion";

export type SendStep = "saving" | "uploading" | "sending";

export interface ReceiptPhoto {
  id: string;
  file: PreviewFile;
  known: readonly string[] | null; // the receipts of the expense before the first try. null: never tried
}

export type SendAnswer =
  | { kind: "saved" | "sent" }
  /** The server said no to this step. What was done before it stays. */
  | { kind: "refused"; at: "save" | "upload" | "send"; words: RefusalWords }
  /**
   * No answer came. "create": nobody knows if there is an expense, only the same try may go again. "unknown": nobody
   * knows if it was sent. In all other cases this step is not done. Trying again is always safe.
   */
  | { kind: "failed"; at: "create" | "save" | "upload" | "send" | "unknown"; error: unknown }
  /** Somebody or another phone changed the expense. */
  | { kind: "conflict"; id: string }
  /** The expense is not there any more for this person. */
  | { kind: "gone" }
  /** The app went away or the access changed while it worked. */
  | { kind: "stopped" };

/** What the last request may have changed. The expense must be read before the next one. */
type Pending =
  | { kind: "created" | "saved" | "receipt" }
  | { kind: "save"; version: number; fields: string }
  | { kind: "submit"; version: number };

interface Round {
  no: number; // of this filled form. 0: nothing happened yet
  savedId: string; // the expense on the server
  saved: NativeExpense | null; // as it was read last
  savedFields: string; // what was sent and accepted last
  pending: Pending | null;
  photos: readonly ReceiptPhoto[];
  step: SendStep | null;
  goal: SendGoal; // of the last try, for "Try again"
  cameraOff: boolean;
}

const NONE: Round = {
  no: 0, savedId: "", saved: null, savedFields: "", pending: null, photos: [], step: null, goal: "draft", cameraOff: false,
};
const rounds = new Map<string, Round>();
const listeners = new Set<() => void>();
let lastNo = 0;

// One camera or file page at a time, also when the page of the form is made anew behind it
let choosing = false;
function startChoosing(): boolean {
  if (choosing) return false;
  choosing = true;
  return true;
}
function stopChoosing() {
  choosing = false;
}

const tell = () => listeners.forEach((listen) => listen());
const subscribe = (listen: () => void) => {
  listeners.add(listen);
  return () => {
    listeners.delete(listen);
  };
};
const read = (key: string) => rounds.get(key) ?? NONE;
function change(key: string, values: Partial<Round>) {
  rounds.set(key, { ...(rounds.get(key) ?? { ...NONE, no: ++lastNo }), ...values });
  tell();
}
function deleteFile({ file }: ReceiptPhoto) {
  try {
    file.delete();
  } catch {
    // The phone cleans its cache by itself
  }
}
function end(key: string) {
  const round = rounds.get(key);
  if (!round) return;
  round.photos.forEach(deleteFile);
  rounds.delete(key);
  tell();
}

const keyOf = (company: string, me: string, form: string) => JSON.stringify([client.endpoint, company, me, form]);

/** The expense is gone for this person: its photos and typed values go away, also in the middle of a try. */
export function dropExpenseForm(company: string, me: string, form: string) {
  keptForms.drop(form);
  end(keyOf(company, me, form));
}

/** The access ended: photos and the copy of the expense go away. */
export function clearExpenseRounds() {
  for (const { photos } of rounds.values()) photos.forEach(deleteFile);
  rounds.clear();
  tell();
}
registerScopeReset("expense_receipts", clearExpenseRounds);

const FIELDS = [
  "title", "vendor", "invoiceNumber", "expenseDate", "amountMinor", "departmentId", "categoryId", "description",
  "receiptExceptionReason", "projectId", "taskId",
] as const;
/** The values of an expense or of a request, to compare them. */
const fieldsOf = (one: Partial<Record<(typeof FIELDS)[number], unknown>>) =>
  JSON.stringify(FIELDS.map((field) => one[field] ?? ""));

const statusOf = (error: unknown) => {
  const { status } = (error ?? {}) as { status?: unknown };
  return typeof status === "number" ? status : 0;
};
/** The server said no. 408 is a request that did not arrive completely. */
const isNo = (error: unknown) => statusOf(error) >= 400 && statusOf(error) < 500 && statusOf(error) !== 408;

type Receipt = NativeExpense["receipts"][number] & { size?: number; uploadedBy?: string };
/** Is this photo with the expense now, and was it not there before the first try? */
export const hasReceipt = (
  receipts: readonly Receipt[],
  { file, known }: { file: Pick<PreviewFile, "name" | "size">; known: readonly string[] | null },
  me: string,
) =>
  receipts.some(
    (one) =>
      !known?.includes(one.id) &&
      (one.uploadedBy === undefined || one.uploadedBy === me) &&
      (one.size === undefined ? one.fileName === file.name : one.size === file.size),
  );

export const TOO_BIG = "This file is too big. Choose one under 10 MB.";
export const WRONG_KIND = "This kind of file does not work. Take a photo or choose a PDF.";
const EMPTY = "This file is empty. Choose another one.";
const NOT_ADDED = "This did not work. Try again.";

/** The sentences of the server and of CaptureOwner about a file, in the words of the design. */
function fileWords(error: unknown): string | null {
  const said = error instanceof Error ? error.message : "";
  if (statusOf(error) === 413 || /10 MiB/.test(said)) return TOO_BIG;
  return /^Unsupported|^Upload a valid|JPEG|file type/i.test(said) ? WRONG_KIND : null;
}

const KINDS: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
};
type Picked = { uri: string; name: string; mime?: string };

/** null: the person went back. "off": the phone does not give the camera to the app. */
async function takePhoto(): Promise<Picked | null | "off"> {
  const permission = await askSystem(() => ImagePicker.requestCameraPermissionsAsync());
  if (!permission.granted) return "off";
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.9, allowsEditing: false });
  if (result.canceled) return null;
  const [asset] = result.assets;
  return {
    uri: asset.uri,
    name: asset.fileName ?? (asset.uri.toLowerCase().endsWith(".png") ? "Photo.png" : "Photo.jpg"),
    mime: asset.mimeType,
  };
}
async function chooseFile(): Promise<Picked | null> {
  const result = await DocumentPicker.getDocumentAsync({
    copyToCacheDirectory: true,
    multiple: false,
    type: [...new Set(Object.values(KINDS))],
  });
  if (result.canceled) return null;
  const [asset] = result.assets;
  return { uri: asset.uri, name: asset.name, mime: asset.mimeType };
}

/** Copies what was picked into the private folder of the app. */
async function keepFile({ uri, name, mime }: Picked): Promise<PreviewFile> {
  const ending = /\.([a-z0-9]{1,6})$/i.exec(name)?.[1].toLowerCase() ?? "";
  const copy = new File(Paths.cache, `schach-capture-${Crypto.randomUUID()}.${ending || "bin"}`);
  const remove = () => {
    if (copy.exists) copy.delete();
  };
  try {
    await new File(uri).copy(copy);
    return {
      uri: copy.uri,
      name,
      mime: (mime === "application/octet-stream" ? undefined : mime) ?? KINDS[ending] ?? "application/octet-stream",
      size: copy.size,
      delete: remove,
    };
  } catch (error) {
    remove();
    throw error;
  }
}

/** @param form expenseForm(). @param expense the one that is corrected. */
export function useReceiptUpload(form: string, expense?: NativeExpense) {
  const { company, session } = useWorkspace();
  const me = session?.user.id ?? "";
  const { scope, attempt } = useBusinessAttempt<Record<string, unknown>>(form);
  const key = keyOf(company, me, form);
  const round = useSyncExternalStore(subscribe, () => read(key));
  const captureScope = (targetId: string): CaptureScope => ({
    serverOrigin: client.endpoint,
    companyId: company,
    userId: me,
    targetKind: "expense",
    targetId,
  });

  /** null: added, or the person went back. Else the sentence for the receipt card. */
  async function add(from: "camera" | "file"): Promise<string | null> {
    if (read(key).step || !startChoosing()) return null;
    const access = () => JSON.stringify(companyFileIntent(client.endpoint, company, me));
    const before = access();
    let file: PreviewFile | null = null;
    try {
      const picked = await (from === "camera" ? takePhoto() : chooseFile());
      if (!picked || access() !== before) return null;
      if (picked === "off") {
        change(key, { cameraOff: true });
        return null;
      }
      file = await keepFile(picked);
      // Another company, person or right by now: this photo belongs to nobody here
      if (access() !== before) {
        file.delete();
        return null;
      }
      if (!file.size) {
        file.delete();
        return EMPTY;
      }
      // It knows which files the server takes
      new CaptureOwner(captureScope(form)).select(file);
      change(key, {
        cameraOff: false,
        photos: [...read(key).photos, { id: Crypto.randomUUID(), file, known: null }],
      });
      return null;
    } catch (error) {
      file?.delete();
      return fileWords(error) ?? NOT_ADDED;
    } finally {
      stopChoosing();
    }
  }

  function remove(id: string) {
    const { photos, step } = read(key);
    const photo = photos.find((one) => one.id === id);
    if (!photo || step) return;
    deleteFile(photo);
    change(key, { photos: photos.filter((one) => one !== photo) });
  }

  /** @returns null for a second tap: nothing was done. */
  async function run(goal: SendGoal, { fields, version }: PreparedExpense): Promise<SendAnswer | null> {
    if (read(key).step) return null;
    change(key, { step: "saving", goal });
    const { no } = read(key);
    const generation = client.generation;
    const now = () => read(key);
    const mine = () => rounds.get(key)?.no === no;
    const current = () => mine() && client.generation === generation;
    // The form can be cleared meanwhile, because the access ended. Then nothing may come back
    const put = (values: Partial<Round>) => {
      if (mine()) change(key, values);
    };
    const finish = (kind: "saved" | "sent" | "gone"): SendAnswer => {
      if (mine()) {
        keptForms.drop(form);
        end(key);
      }
      return { kind };
    };
    const path = (id: string) => `/companies/${company}/expenses/${id}`;

    /** Reads the expense after a change. null: it is as the app thinks, and `saved` has the new version. */
    async function look(id: string, at: "save" | "upload" | "send" | "unknown"): Promise<SendAnswer | null> {
      let next: NativeExpense;
      try {
        next = (await readExpense(company, id)).expense;
      } catch (error) {
        if (!current()) return { kind: "stopped" };
        return isRefused(error) ? finish("gone") : { kind: "failed", at, error };
      }
      if (!current()) return { kind: "stopped" };
      const { pending, saved } = now();
      if (pending?.kind === "submit" && next.version !== pending.version)
        return ["submitted", "approved", "paid"].includes(next.status) ? finish("sent") : { kind: "conflict", id };
      const isSaved = pending?.kind === "save" && fieldsOf(next) === pending.fields;
      const before = saved ?? expense;
      const asExpected =
        ["draft", "rejected"].includes(next.status) &&
        (pending?.kind === "save"
          ? isSaved || next.version === pending.version
          : pending?.kind === "receipt"
            ? !before || fieldsOf(next) === fieldsOf(before)
            : true);
      if (!asExpected) return { kind: "conflict", id };
      put({ saved: next, pending: null, ...(isSaved ? { savedFields: pending.fields } : {}) });
      return null;
    }

    async function steps(): Promise<SendAnswer> {
      // 1. A new expense
      if (!expense && !now().savedId) {
        const before = readAttempt<Record<string, unknown>>(scope);
        const attempted = before ?? beginAttempt<Record<string, unknown>>(scope, { ...fields }, businessKey());
        let id = "";
        try {
          ({ id } = await client.request<{ id: string }>(`/companies/${company}/expenses`, "POST", {
            ...attempted.payload,
            retryKey: attempted.retryKey,
          }));
        } catch (error) {
          if (!current()) return { kind: "stopped" };
          // Only a "no" to the very first try proves that nothing was made
          const words = !before && isNo(error) ? refusalWords(error) : null;
          if (!words) return { kind: "failed", at: "create", error };
          retireAttempt(scope, attempted.retryKey);
          return { kind: "refused", at: "save", words };
        }
        // The try stays: with the same key the server gives the same expense again
        if (!current()) return { kind: "stopped" };
        put({ savedId: id, savedFields: fieldsOf(attempted.payload), pending: { kind: "created" } });
        retireAttempt(scope, attempted.retryKey);
      }
      const id = now().savedId || expense!.id;
      const target = fieldsOf(fields);
      const isDone = () => {
        const { pending, photos, savedFields } = now();
        const answered = pending?.kind === "created" || pending?.kind === "saved";
        return goal === "draft" && answered && !photos.length && savedFields === target;
      };
      if (isDone()) return finish("saved");
      // An earlier try stopped in the middle
      const { pending, photos } = now();
      if (pending) {
        const at = { submit: "unknown", save: "save", created: "", saved: "", receipt: "" } as const;
        const stop = await look(id, at[pending.kind] || (photos.length ? "upload" : "send"));
        if (stop) return stop;
      }

      // 2. Changed values
      const { saved, savedFields } = now();
      if (target !== savedFields && target !== fieldsOf(saved ?? expense!)) {
        const sentVersion = saved?.version ?? version;
        put({ savedId: id, pending: { kind: "save", version: sentVersion, fields: target } });
        try {
          await client.request(path(id), "PATCH", { ...fields, version: sentVersion });
          if (!current()) return { kind: "stopped" };
          put({ pending: { kind: "saved" }, savedFields: target });
        } catch (error) {
          if (!current()) return { kind: "stopped" };
          const words = refusalWords(error);
          if (isNo(error) && statusOf(error) !== 409 && !isRefused(error)) {
            put({ pending: null });
            return { kind: "refused", at: "save", words: words! };
          }
          const stop = await look(id, "save");
          if (stop) return stop;
          if (now().savedFields !== target)
            return words ? { kind: "refused", at: "save", words } : { kind: "failed", at: "save", error };
        }
        if (isDone()) return finish("saved");
      }

      // 3. The photos, one after the other
      for (let [photo] = now().photos; photo; [photo] = now().photos) {
        put({ step: "uploading", savedId: id });
        // The first try may have arrived after the app looked for it
        if (photo.known && !now().pending) put({ pending: { kind: "receipt" } });
        if (now().pending) {
          const stop = await look(id, "upload");
          if (stop) return stop;
        }
        const { receipts } = now().saved ?? expense!;
        const sent: ReceiptPhoto = { ...photo, known: photo.known ?? receipts.map((one) => one.id) };
        const isThere = () => hasReceipt(now().saved?.receipts ?? receipts, sent, me);
        if (!photo.known || !isThere()) {
          put({
            photos: now().photos.map((one) => (one.id === sent.id ? sent : one)),
            pending: { kind: "receipt" },
          });
          try {
            await appendCapture(captureScope(id), sent.file);
            if (!current()) return { kind: "stopped" };
          } catch (error) {
            if (!current()) return { kind: "stopped" };
            const words = fileWords(error);
            const refused = !isNo(error)
              ? null
              : words
                ? { text: words, field: "receipt" as const }
                : refusalWords(error);
            const stop = await look(id, "upload");
            if (stop) return stop;
            if (refused) return { kind: "refused", at: "upload", words: refused };
            if (!isThere()) return { kind: "failed", at: "upload", error };
          }
        }
        deleteFile(sent);
        put({ photos: now().photos.filter((one) => one.id !== sent.id) });
      }
      if (goal === "draft") return finish("saved");

      // 4. Send, with the version after the upload
      put({ step: "sending" });
      if (now().pending) {
        const stop = await look(id, "send");
        if (stop) return stop;
      }
      const ready = now().saved ?? expense!;
      put({ savedId: id, pending: { kind: "submit", version: ready.version } });
      try {
        await client.request(`${path(id)}/transition`, "POST", {
          version: ready.version,
          action: "submit",
          note: "",
          overrideReason: "",
        });
        return finish("sent");
      } catch (error) {
        if (!current()) return { kind: "stopped" };
        const words = refusalWords(error);
        if (isNo(error) && statusOf(error) !== 409 && !isRefused(error)) {
          put({ pending: null });
          return { kind: "refused", at: "send", words: words! };
        }
        const stop = await look(id, "unknown");
        if (stop) return stop;
        return words ? { kind: "refused", at: "send", words } : { kind: "failed", at: "send", error };
      }
    }

    try {
      return await steps();
    } finally {
      put({ step: null });
    }
  }

  return {
    photos: round.photos,
    /** The receipts that are on the server. */
    receipts: (round.saved ?? expense)?.receipts ?? [],
    savedId: round.savedId,
    step: round.step,
    goal: round.goal,
    /** Changes when the form was sent or thrown away. */
    round: round.no,
    /** A new expense without an answer: only the same try again, or a new start. */
    lost: !!attempt && !round.step,
    cameraOff: round.cameraOff,
    closeCameraOff: () => change(key, { cameraOff: false }),
    add,
    remove,
    run,
    /** `round` as it is now. "Try again" on a card can be pressed long after its form was sent or thrown away. */
    openRound: () => read(key).no,
    /** Gives the frozen values free. The expense of the lost try can be there already, so the page asks first. */
    startAgain: () => clearAttemptScope(scope),
    discard: () => {
      if (!read(key).step) end(key);
    },
  };
}

export type ReceiptUpload = ReturnType<typeof useReceiptUpload>;
