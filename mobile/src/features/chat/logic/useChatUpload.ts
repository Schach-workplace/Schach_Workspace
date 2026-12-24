// M7-T02.2: one chosen or recorded file on its way into a chat: choose, keep, upload in parts, send as a
// message. The chosen file stays on the phone until it is sent or thrown away, also when the page closes.
import * as Crypto from "expo-crypto";
import { File } from "expo-file-system";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { attachmentKind, type AttachmentTransfer } from "../../../../../shared/communication/media";
import { featureUnavailableMessage } from "../../../../../shared/communication/readiness";
import { mediaUploads, UploadCancelledError } from "../../../../../shared/communication/resumableUpload";
import { captureImage, captureOwner, chatCaptureScope, chooseCapture, chooseChatGallery } from "../../../capture";
import { client } from "../../../client";
import { useCommunicationReadiness } from "../../../communicationReadiness";
import { listenForUploadResume, nativeFileSource, nativeSha256, nativeUploadTransport } from "../../../mediaUploads";

/** A send that was started. A second try goes on with it instead of sending the file twice. */
interface Pending {
  file: File;
  name: string;
  clientMessageId: string;
  reservation?: string;
  uploaded: boolean;
  clean: boolean;
}

export interface ChatUploadOptions {
  company: string;
  conversation: string;
  /** The message with the file is in the chat. */
  onSent: () => Promise<void>;
  /** Each step of the way, and null at its end. */
  onTransfer?: (value: AttachmentTransfer | null) => void;
}

export function useChatUpload({ company, conversation, onSent, onTransfer }: ChatUploadOptions) {
  const scope = chatCaptureScope(company, conversation);
  const owner = captureOwner(scope);
  const selected = useSyncExternalStore(owner.subscribe, () => owner.state).file;
  const file = selected ? new File(selected.uri) : null;
  const name = selected?.name ?? "";
  const kind = attachmentKind(name, selected?.mime);
  // Without a reachable scanner every upload stays quarantined, so explain it
  // before the person picks, records or uploads anything. Controls stay
  // pressable: each press re-reads readiness before staying blocked.
  const { readiness, admit } = useCommunicationReadiness(company);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [transfer, setTransfer] = useState<AttachmentTransfer | null>(null);
  const [picking, setPicking] = useState(false);
  const [retry, setRetry] = useState(!!owner.intent);
  const alive = useRef(true);
  const startGeneration = useRef(client.generation);
  // T047.03: transfers live in the shared resumable queue (progress, cancel).
  const uploads = useSyncExternalStore(mediaUploads.subscribe, mediaUploads.snapshot);
  const [uploadKey, setUploadKey] = useState("");
  const progress = uploads.find((u) => u.key === uploadKey);
  const waiting = progress?.phase === "waiting";

  useEffect(() => {
    listenForUploadResume();
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  function current() {
    if (!alive.current || startGeneration.current !== client.generation)
      throw new Error("Company or conversation changed.");
  }

  const canScan = () => admit("mediaScanning");
  async function pick(action: () => Promise<unknown>) {
    if (picking) return;
    setPicking(true);
    setError("");
    try {
      if (!(await canScan())) return;
      await action();
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setPicking(false);
    }
  }
  /** Takes over a file that is already on the phone, for example a voice note. */
  function keep(next: File, nextName: string, mime: string) {
    owner.select({
      uri: next.uri,
      name: nextName,
      mime,
      size: next.size,
      delete: () => {
        if (next.exists) next.delete();
      },
    });
  }

  async function send() {
    if (!file || !(await canScan()) || !owner.beginIntent()) return;
    let last: AttachmentTransfer["stage"] | null = null;
    function stage(value: AttachmentTransfer["stage"]) {
      if (value === last) return;
      last = value;
      const update = { fileName: name, kind, stage: value };
      setTransfer(update);
      onTransfer?.(update);
    }
    setBusy(true);
    setError("");
    stage("preparing");
    try {
      const attempt = {
        ...((owner.intent as Pending | null) ?? {
          file,
          name,
          clientMessageId: Crypto.randomUUID(),
          uploaded: false,
          clean: false,
        }),
      };
      owner.setIntent({ ...attempt });
      setRetry(true);
      if (!attempt.clean) {
        // Reserve, send verified parts (resuming from the server's list after
        // an interruption), complete and scan; older servers get the
        // single-request upload. Retries reuse the same reservation.
        setUploadKey(attempt.clientMessageId);
        attempt.reservation = await mediaUploads.start(
          { serverOrigin: client.endpoint, companyId: company, userId: client.userId ?? "", conversationId: conversation },
          nativeFileSource(attempt.file, attempt.name),
          {
            key: attempt.clientMessageId,
            transport: nativeUploadTransport(company, conversation, attempt.file),
            sha256: nativeSha256,
            onPhase: (phase) => {
              if (phase === "preparing" || phase === "uploading" || phase === "checking") stage(phase);
            },
          },
        );
        current();
        attempt.uploaded = attempt.clean = true;
        owner.setIntent({ ...attempt });
      }
      stage("sending");
      await client.request(
        `/companies/${company}/conversations/${conversation}/messages`,
        "POST",
        {
          body: attempt.name,
          clientMessageId: attempt.clientMessageId,
          mediaIds: [attempt.reservation],
        },
      );
      current();
      owner.setIntent(null);
      setRetry(false);
      if (attempt.file.exists) attempt.file.delete();
      owner.clear();
      await onSent();
    } catch (e) {
      if (e instanceof UploadCancelledError) {
        // Cancelled: the next send starts a new upload of the kept file.
        owner.setIntent(null);
        if (alive.current) setRetry(false);
      } else if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setUploadKey("");
      owner.endIntent();
      if (alive.current) {
        setBusy(false);
        setTransfer(null);
        onTransfer?.(null);
      }
    }
  }

  return {
    /** The chosen file, until it is sent or thrown away. */
    file,
    name,
    kind,
    keep,
    /** Throws the chosen file away. Ask the person first. */
    discard: () => {
      if (file?.exists) file.delete();
      owner.clear();
    },
    takePhoto: () => pick(() => captureImage(scope)),
    chooseFromGallery: () => pick(() => chooseChatGallery(scope)),
    chooseFile: () => pick(() => chooseCapture(scope)),
    /** The camera, the gallery or the files of the phone are open. */
    picking,
    /** Files cannot be checked now; "" when they can. */
    scanningUnavailable: featureUnavailableMessage(readiness, "mediaScanning"),
    /** Asks again whether files can be checked. False: do not record or choose. */
    canScan,
    send,
    busy,
    /** A send was started and did not end. Only the same file can be sent again. */
    retry,
    transfer,
    /** The upload goes on by itself when the connection is back. */
    waiting,
    /** 0 to 100, undefined before the size is known. */
    percent: progress?.size ? Math.round((progress.sentBytes / progress.size) * 100) : undefined,
    canCancel: (transfer?.stage === "uploading" || waiting) && !!uploadKey,
    cancel: () => void mediaUploads.cancel(uploadKey),
    error,
    setError,
  };
}
