import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type MouseEvent,
} from 'react';
import { Camera, FileUp, Image as ImageIcon, Mic, Square } from 'lucide-react';
import { fileUploadSource, listenForUploadResume, webSha256, webUploadTransport } from './uploads';
import { mediaUploads, UploadCancelledError } from '../../../shared/communication/resumableUpload';
import { businessKey } from '../data/businessAttempts';
import {
  attachmentKind,
  attachmentTransferLabel,
  chatMediaSizeError,
  type AttachmentTransfer,
} from '../../../shared/communication/media';
import {
  browserCapabilities,
  browserPreflightMessage,
  featureUnavailableMessage,
  type BrowserCapabilities,
  type CommunicationReadiness,
} from '../../../shared/communication/readiness';
interface Pending {
  file: File;
  clientMessageId: string;
  reservation?: string;
  uploaded: boolean;
  clean: boolean;
}
export default function MediaComposer({
  company,
  conversation,
  onSend,
  disabled,
  onTransfer,
  readiness,
  onRecheck,
  capabilities,
}: {
  company: string;
  conversation: string;
  onSend: (body: string, mediaIds: string[], clientMessageId: string) => Promise<unknown>;
  disabled: boolean;
  onTransfer?: (value: AttachmentTransfer | null) => void;
  readiness?: CommunicationReadiness | null;
  onRecheck?: () => Promise<CommunicationReadiness | null>;
  capabilities?: BrowserCapabilities;
}) {
  // Preflight runs before any capture or digest: an insecure origin lacks
  // getUserMedia and crypto.subtle, and a server without a scanner keeps
  // every upload quarantined. Browser blocks disable the controls; a server
  // block keeps them pressable so a press re-reads readiness first.
  const browser = capabilities ?? browserCapabilities();
  const scanning = featureUnavailableMessage(readiness, 'mediaScanning');
  const browserAttach = browserPreflightMessage(browser, 'attachment');
  const browserRecord = browserAttach || browserPreflightMessage(browser, 'voiceNote');
  const attachBlocked = browserAttach || scanning;
  const recordBlocked = browserRecord || scanning;
  const attachGated = !browserAttach && scanning ? true : undefined;
  const recordGated = !browserRecord && scanning ? true : undefined;
  async function admitted() {
    if (!scanning) return true;
    if (!onRecheck) return false;
    // Unknown readiness never blocks; finalize stays fail-closed on the server.
    return !featureUnavailableMessage(await onRecheck(), 'mediaScanning');
  }
  function recheckPicker(event: MouseEvent<HTMLInputElement>) {
    if (!scanning) return;
    // Keep the file dialog closed; a successful re-check re-enables the picker.
    event.preventDefault();
    void admitted().then((ok) => {
      if (!ok && alive.current) setError(scanning);
    });
  }
  const noticeId = useId();
  const [busy, setBusy] = useState(false);
  const [transfer, setTransfer] = useState<AttachmentTransfer | null>(null);
  const inFlight = useRef(false);
  const [error, setError] = useState('');
  const [recording, setRecording] = useState(false);
  const [preview, setPreview] = useState<File | null>(null);
  const [previewURL, setPreviewURL] = useState('');
  const [retry, setRetry] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const pending = useRef<Pending | null>(null);
  const alive = useRef(true);
  const discard = useRef(false);
  // T047.03: transfers live in the shared resumable queue (progress, cancel).
  const uploads = useSyncExternalStore(mediaUploads.subscribe, mediaUploads.snapshot);
  const [uploadKey, setUploadKey] = useState('');
  const progress = uploads.find((u) => u.key === uploadKey);
  useEffect(() => {
    listenForUploadResume();
    alive.current = true;
    return () => {
      alive.current = false;
      discard.current = true;
      if (recorder.current?.state === 'recording') recorder.current.stop();
      stream.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  useEffect(() => {
    if (!preview) return;
    const url = URL.createObjectURL(preview);
    setPreviewURL(url);
    return () => URL.revokeObjectURL(url);
  }, [preview]);
  function current() {
    if (!alive.current)
      throw new Error('Conversation changed. Select the file again in the current conversation.');
  }
  async function upload(file: File) {
    if (inFlight.current) return;
    if (browserAttach) {
      setError(browserAttach);
      return;
    }
    inFlight.current = true;
    if (!(await admitted())) {
      inFlight.current = false;
      if (alive.current) setError(scanning);
      return;
    }
    let last: AttachmentTransfer['stage'] | null = null;
    function stage(value: AttachmentTransfer['stage']) {
      if (value === last) return;
      last = value;
      const update = {
        fileName: file.name,
        kind: attachmentKind(file.name, file.type),
        stage: value,
      };
      setTransfer(update);
      onTransfer?.(update);
    }
    setBusy(true);
    setError('');
    stage('preparing');
    try {
      const sizeError = chatMediaSizeError(file.size);
      if (sizeError) throw new Error(sizeError);
      const attempt = pending.current ?? {
        file,
        clientMessageId: businessKey(),
        uploaded: false,
        clean: false,
      };
      pending.current = attempt;
      setRetry(true);
      if (!attempt.clean) {
        // Reserve, send verified parts (resuming from the server's list after
        // an interruption), complete and scan; older servers get the
        // single-request upload. Retries reuse the same reservation.
        setUploadKey(attempt.clientMessageId);
        attempt.reservation = await mediaUploads.start(
          { serverOrigin: window.location.origin, companyId: company, userId: '', conversationId: conversation },
          fileUploadSource(attempt.file),
          {
            key: attempt.clientMessageId,
            transport: webUploadTransport(company, attempt.file),
            sha256: webSha256,
            onPhase: (phase) => {
              if (phase === 'preparing' || phase === 'uploading' || phase === 'checking') stage(phase);
            },
          },
        );
        current();
        attempt.uploaded = attempt.clean = true;
      }
      stage('sending');
      await onSend(attempt.file.name, [attempt.reservation!], attempt.clientMessageId);
      current();
      pending.current = null;
      setRetry(false);
      setPreview(null);
    } catch (e) {
      if (e instanceof UploadCancelledError) {
        // Cancelled: the next send starts a new upload.
        pending.current = null;
        if (alive.current) setRetry(false);
      } else if (alive.current) setError((e as Error).message);
    } finally {
      inFlight.current = false;
      if (alive.current) setUploadKey('');
      if (alive.current) {
        setBusy(false);
        setTransfer(null);
        onTransfer?.(null);
      }
    }
  }
  async function record() {
    if (browserRecord) {
      setError(browserRecord);
      return;
    }
    if (!(await admitted())) {
      if (alive.current) setError(scanning);
      return;
    }
    try {
      discard.current = false;
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: true });
      current();
      chunks.current = [];
      const type = MediaRecorder.isTypeSupported('audio/mp4') ? 'audio/mp4' : 'audio/webm';
      recorder.current = new MediaRecorder(stream.current, { mimeType: type });
      recorder.current.ondataavailable = (e) => {
        if (e.data.size) chunks.current.push(e.data);
      };
      recorder.current.onstop = () => {
        stream.current?.getTracks().forEach((t) => t.stop());
        if (!alive.current) return;
        setRecording(false);
        if (!discard.current)
          setPreview(
            new File(chunks.current, `Voice note.${type === 'audio/webm' ? 'webm' : 'm4a'}`, {
              type,
            }),
          );
      };
      recorder.current.start();
      setRecording(true);
    } catch (e) {
      stream.current?.getTracks().forEach((t) => t.stop());
      if (alive.current) setError((e as Error).message);
    }
  }
  function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    const sizeError = chatMediaSizeError(file.size);
    if (sizeError) {
      setError(sizeError);
      return;
    }
    setError('');
    setPreview(file);
  }
  const pickerDisabled = disabled || busy || retry || recording || !!browserAttach;
  const notice = attachBlocked || recordBlocked;
  const pickerDescription = attachBlocked ? noticeId : undefined;
  const previewKind = preview ? attachmentKind(preview.name, preview.type) : '';
  return (
    <div className="connect-media">
      {!!notice && (
        <p
          id={noticeId}
          role="status"
          aria-label={attachBlocked ? 'Attachments unavailable' : 'Voice notes unavailable'}
          className="connect-hint"
        >
          {notice}
        </p>
      )}
      <div className="connect-attachment-options">
        <Label className="connect-attach connect-camera">
          <Camera size={19} aria-hidden="true" /> Take photo
          <Input
            type="file"
            capture="environment"
            accept="image/jpeg,image/png,image/webp"
            aria-label="Take photo"
            aria-describedby={pickerDescription}
            disabled={pickerDisabled}
            aria-disabled={attachGated}
            onClick={recheckPicker}
            onChange={pick}
          />
        </Label>
        <Label className="connect-attach">
          <ImageIcon size={19} aria-hidden="true" /> Choose photo or video
          <Input
            type="file"
            accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
            aria-label="Choose photo or video"
            aria-describedby={pickerDescription}
            disabled={pickerDisabled}
            aria-disabled={attachGated}
            onClick={recheckPicker}
            onChange={pick}
          />
        </Label>
        <Label className="connect-attach">
          <FileUp size={19} aria-hidden="true" /> Choose file
          <Input
            type="file"
            aria-label="Attach media"
            aria-describedby={pickerDescription}
            disabled={pickerDisabled}
            aria-disabled={attachGated}
            onClick={recheckPicker}
            accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.webm,.mp4,.m4a,.wav,.ogg,.mp3"
            onChange={pick}
          />
        </Label>
        <Button
          type="button"
          className="connect-attach"
          disabled={disabled || busy || retry || !!preview || (!recording && !!browserRecord)}
          aria-disabled={recording ? undefined : recordGated}
          aria-describedby={recordBlocked ? noticeId : undefined}
          onClick={() => (recording ? recorder.current?.stop() : void record())}
        >
          {recording ? (
            <Square size={19} aria-hidden="true" />
          ) : (
            <Mic size={19} aria-hidden="true" />
          )}
          {recording ? 'Stop recording' : 'Record voice note'}
        </Button>
      </div>
      {recording && (
        <Button
          onClick={() => {
            discard.current = true;
            recorder.current?.stop();
          }}
        >
          Discard recording
        </Button>
      )}
      {preview && (
        <div className="connect-attachment-preview">
          <p>
            {preview.name} · {preview.size} bytes
          </p>
          {previewKind === 'audio' && previewURL && (
            <audio aria-label="Voice note preview" controls src={previewURL} />
          )}
          {previewKind === 'video' && previewURL && (
            <video aria-label="Video preview" controls playsInline src={previewURL} />
          )}
          {previewKind === 'image' && previewURL && (
            <img alt="Selected photo preview" src={previewURL} />
          )}
          <Button
            disabled={busy || disabled || !!browserAttach}
            aria-disabled={attachGated}
            aria-describedby={pickerDescription}
            onClick={() => void upload(preview)}
          >
            {retry ? 'Retry same media message' : 'Send selected media'}
          </Button>
          <Button disabled={busy || retry} onClick={() => setPreview(null)}>
            Cancel
          </Button>
        </div>
      )}
      {transfer && (
        <div className="connect-media-transfer" role="status">
          <strong>{attachmentTransferLabel(transfer)}</strong>
          <small>{transfer.fileName}</small>
          <Progress
            aria-label={attachmentTransferLabel(transfer)}
            value={progress && progress.size > 0 ? Math.round((progress.sentBytes / progress.size) * 100) : undefined}
          />
          {progress?.phase === 'waiting' && (
            <small>Waiting for the connection. The upload resumes automatically.</small>
          )}
          {(transfer.stage === 'uploading' || progress?.phase === 'waiting') && uploadKey && (
            <Button type="button" onClick={() => void mediaUploads.cancel(uploadKey)}>
              Cancel upload
            </Button>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
