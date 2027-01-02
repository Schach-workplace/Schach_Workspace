// Connect 2.0 T046: the recap of one call. Select transcript segments, let the
// local model draft, review and edit, approve, then create each task.
//
// Nothing is shared and no task exists until the person approves, and each
// item needs an owner they chose. The server re-checks everything; a recap
// whose transcript changed arrives as "stale" with no text.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FieldGroup } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { SelectOption, WorkspaceSelect } from '@/components/ui/workspace-select';
import { Download, FileText, NotebookPen, NotebookText } from 'lucide-react';
import { ConnectModal } from './ConnectModal';
import './MeetingDialogs.css';
import { ApiError } from '../data/api';
import { businessKey } from '../data/businessAttempts';
import { communicationRequest } from './api';
import { webCaptionApi } from './callCaptionsClient';
import { Transcript } from './CallTranscripts';
import { MinutesStatus } from './MeetingMinutes';
import { useMeetingMinutes } from './useMeetingMinutes';
import { saveTextFile } from './saveTextFile';
import type { TranscriptLine } from '../../../shared/communication/callCaptions';
import { minutesTitle, type MeetingMinutes } from '../../../shared/communication/meetingMinutes';
import { minutesText } from '../../../shared/communication/storage';
import {
  RECAP_POLL_MS,
  RECAP_STATE_LABEL,
  chooseThatFit,
  citedSegments,
  createRecapBody,
  differenceLabel,
  parseRecap,
  parseRecapList,
  parseRecapSources,
  parseReviewPreview,
  parseTaskPreview,
  recapPath,
  recapReason,
  recapSourcesPath,
  recapTaskPath,
  recapTime,
  recapsPath,
  reviewBody,
  reviewProblems,
  segmentLine,
  selectionFits,
  selectionLabel,
  selectionSize,
  startReview,
  unselectableLabel,
  type Recap,
  type RecapAction,
  type RecapItem,
  type RecapReview,
  type RecapSegment,
  type RecapSources,
  type RecapTaskPreview,
} from '../../../shared/communication/meetingRecap';

export interface RecapPerson {
  id: string;
  name: string;
}

/** The words behind an entry. A wrong claim can cite a real segment, so the
 * person reviewing compares the two here. */
function Cited({ ids, sources, label }: { ids: readonly string[]; sources: readonly RecapSegment[]; label: string }) {
  const cited = citedSegments(ids, sources);
  return (
    <ul className="connect-recap-cited" aria-label={`Transcript behind ${label}`}>
      {cited.length === 0 && <li>No source.</li>}
      {cited.map((s) => (
        <li key={s.segmentId}>{segmentLine(s)}</li>
      ))}
    </ul>
  );
}

const SEARCH_PEOPLE_FROM = 9;

const NOT_HERE = 'There is no recap or transcript here for you.';

/** A plain call has no minutes, so nothing tells that they are off. */
const minutesShown = ({ state }: MeetingMinutes, ofMeeting: boolean) => state !== 'unavailable' && (ofMeeting || state !== 'off');
/** The server writes the minutes by itself: until they are finished, only their state is shown. */
const finished = ({ origin, state }: Recap) => origin !== 'auto' || state === 'approved';

export default function MeetingRecap({
  company,
  call,
  occurrenceId,
  ofMeeting = false,
  title = '',
  people,
  onClose,
}: {
  company: string;
  call: string;
  /** The meeting, when it is known: its call can have been used by the next one too. */
  occurrenceId?: string;
  /** false: only the call is known. It can still be the call of a meeting. */
  ofMeeting?: boolean;
  /** The name of the meeting, for the file of the minutes. */
  title?: string;
  people: readonly RecapPerson[];
  onClose: () => void;
}) {
  const id = useId();
  const [sources, setSources] = useState<RecapSources | null>(null);
  const [recaps, setRecaps] = useState<Recap[]>([]);
  const [recap, setRecap] = useState<Recap | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [review, setReview] = useState<RecapReview | null>(null);
  const [preview, setPreview] = useState<{ reviewHash: string; blockedUserIds: string[] } | null>(null);
  const [task, setTask] = useState<{ item: RecapItem; preview: RecapTaskPreview } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [find, setFind] = useState('');
  const tools = useMeetingMinutes(company, call, true, { occurrenceId });
  const minutes = tools.minutes && minutesShown(tools.minutes, ofMeeting) ? tools.minutes : null;
  const ready = minutes?.state === 'ready';
  const minutesId = ready ? minutes.recapId : '';
  const writing = minutes?.state === 'writing' || minutes?.state === 'listening';
  // The words of the minutes. A transcript from captions is another one.
  const recordId = ready || minutes?.state === 'failed' ? minutes.transcriptId : '';
  const captions = useMemo(() => webCaptionApi(company), [company]);
  const [record, setRecord] = useState(false);
  const [withdraw, setWithdraw] = useState(false);
  const alive = useRef(true);
  // One key per selection: a retry after a lost answer is the same recap.
  const attempt = useRef(businessKey());
  const name = (person: string) => people.find((p) => p.id === person)?.name ?? 'Company member';
  // Not the store's command: there, a 404 means the room itself is lost. Here
  // it means an older server, or a transcript this person cannot read.
  const ask = (path: string, method = 'GET', body?: unknown) =>
    communicationRequest<unknown>(company, path, { method, body });

  function show(next: Recap | null) {
    setRecap(next);
    setReview(next?.draft ? startReview(next) : null);
    setFind('');
    setPreview(null);
    setTask(null);
    setWithdraw(false);
  }
  async function act(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      if (!alive.current) return;
      setError((e as Error).message);
      // The recap went stale under the reviewer: show that, not the old text.
      if (recap && e instanceof ApiError && e.code === 'recap_stale')
        await ask(recapPath(call, recap.id))
          .then((answer) => alive.current && show(parseRecap(answer)))
          .catch(() => undefined);
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  async function loadList() {
    const [list, available] = await Promise.all([ask(recapsPath(call)), ask(recapSourcesPath(call))]);
    if (!alive.current) return;
    setRecaps(parseRecapList(list));
    setSources(parseRecapSources(available));
  }
  useEffect(() => {
    alive.current = true;
    loadList()
      .catch((e: unknown) => {
        if (alive.current) setError(e instanceof ApiError && e.status === 404 ? NOT_HERE : (e as Error).message);
      })
      .finally(() => alive.current && setLoaded(true));
    return () => {
      alive.current = false;
    };
  }, [company, call]);
  const waiting = recap?.state === 'generating' ? recap.id : '';
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      ask(recapPath(call, waiting))
        .then((answer) => {
          const next = parseRecap(answer);
          if (alive.current && next && next.state !== 'generating') show(next);
        })
        .catch((e: Error) => alive.current && setError(e.message));
    }, RECAP_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, call]);

  const open = (recapId: string) =>
    act(async () => {
      const answer = parseRecap(await ask(recapPath(call, recapId)));
      if (alive.current) show(answer);
    });
  // The minutes are the result of a meeting: they open by themselves, once, also when they get ready meanwhile.
  const opened = useRef('');
  useEffect(() => {
    if (!loaded || busy || !minutesId || recap || selecting || opened.current === minutesId) return;
    opened.current = minutesId;
    void open(minutesId);
  }, [loaded, busy, minutesId, recap, selecting]);
  // Now there are words that were not there when the list was read.
  const wasWriting = useRef(false);
  useEffect(() => {
    if (wasWriting.current && ready) void loadList().then(() => setError('')).catch(() => undefined);
    wasWriting.current = writing;
  }, [ready, writing]);
  const save = () =>
    act(async () => {
      const lines: TranscriptLine[] = [];
      for (let after = 0; minutes!.transcriptId; ) {
        const page = await captions.transcript(minutes!.transcriptId, after);
        lines.push(...page.segments);
        if (page.next <= after) break;
        after = page.next;
      }
      if (!alive.current) return;
      const result = recap?.id === minutesId ? recap : null;
      // Who took part. The server names them all only to the host, the others read who got the minutes.
      const who = result && (result.eligibleUserIds.length ? result.eligibleUserIds : result.recipientIds);
      const took = who?.map((one) => people.find((p) => p.id === one)?.name ?? '') ?? lines.map((line) => line.speakerName);
      const began = new Date(minutes!.startedAt);
      const day = Number.isNaN(began.getTime()) ? '' : began.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
      const heading = title ? `Minutes of ${title}` : 'Minutes';
      saveTextFile(
        [heading, day].filter(Boolean).join(', ') + '.txt',
        minutesText({
          title: heading, startedAt: minutes!.startedAt, people: [...new Set(took)], minutes: minutes!, recap: result,
          ownerName: (one) => people.find((p) => p.id === one)?.name ?? '', lines,
        }),
      );
    });
  const back = () => {
    show(null);
    setSelecting(false);
    setError('');
    void loadList().catch(() => undefined);
  };
  const pick = (segmentId: string, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(segmentId);
    else next.delete(segmentId);
    setChosen(next);
    attempt.current = businessKey();
  };
  const more = () =>
    act(async () => {
      const next = parseRecapSources(await ask(recapSourcesPath(call, sources!.transcriptId, sources!.nextOffset)));
      if (alive.current) setSources({ ...next, segments: [...sources!.segments, ...next.segments] });
    });
  const create = () =>
    act(async () => {
      const answer = parseRecap(await ask(recapsPath(call), 'POST', createRecapBody(sources!, picked, attempt.current)));
      if (!alive.current) return;
      attempt.current = businessKey();
      setSelecting(false);
      setChosen(new Set());
      show(answer);
    });
  const change = (next: RecapReview) => {
    setReview(next);
    setPreview(null); // an edit always needs a new preview
  };
  const changeAction = (index: number, edit: Partial<RecapAction>) =>
    change({ ...review!, actions: review!.actions.map((a, i) => (i === index ? { ...a, ...edit } : a)) });
  const check = () =>
    act(async () => {
      const answer = parseReviewPreview(await ask(recapPath(call, recap!.id, 'preview'), 'POST', reviewBody(recap!, review!)));
      if (alive.current) setPreview(answer);
    });
  const approve = () =>
    act(async () => {
      const answer = parseRecap(
        await ask(recapPath(call, recap!.id, 'approve'), 'POST', reviewBody(recap!, review!, preview!.reviewHash)),
      );
      if (alive.current) show(answer);
    });
  const discard = () =>
    act(async () => {
      await ask(recapPath(call, recap!.id, 'discard'), 'POST');
      if (!alive.current) return;
      back();
      void tools.refresh();
    });
  const checkTask = (item: RecapItem) =>
    act(async () => {
      const answer = parseTaskPreview(await ask(recapTaskPath(call, recap!.id, item.id, true), 'POST'));
      if (alive.current) setTask({ item, preview: answer });
    });
  const createTask = () =>
    act(async () => {
      await ask(recapTaskPath(call, recap!.id, task!.item.id), 'POST', {
        reviewHash: task!.preview.reviewHash,
        confirmAudience: true,
      });
      const answer = parseRecap(await ask(recapPath(call, recap!.id)));
      if (alive.current) show(answer);
    });

  const problems = review ? reviewProblems(review) : [];
  const unavailable = sources && !sources.available ? recapReason(sources.reason, 'Recaps are not available on this server.') : '';
  const selectable = sources?.segments.filter((s) => s.selectable) ?? [];
  const picked = selectable.filter((s) => chosen.has(s.segmentId));
  const size = selectionSize(picked);
  const fits = !!sources && selectionFits(size, sources.limits);
  const others = recap?.eligibleUserIds.filter((person) => person !== recap.createdBy) ?? [];
  const found = others.filter((person) => name(person).toLocaleLowerCase().includes(find.trim().toLocaleLowerCase()));
  const shown = recaps.filter(finished);
  // The result on the page is the minutes, not a recap that a person wrote.
  const written = recap ? recap.origin === 'auto' || recap.id === minutesId : ready;
  const minutesResult = !!recap && written && recap.state === 'approved';
  // A recap that somebody wrote needs no words about minutes that do not exist, or that are another result.
  const tellsMinutes = ready ? written : writing || minutes?.state === 'failed' || !recap;
  const named = recap ? written : !!minutes && minutes.state !== 'off';
  return (
    <ConnectModal
      wide
      title={named ? minutesTitle({ state: 'ready' }) : 'Meeting recap'}
      description={named
        ? 'What was agreed, the next steps and the written record of the meeting.'
        : 'Review summaries and action items drafted from selected transcript segments.'}
      onClose={onClose}
    >
      <div className="meeting-recap-content connect-recap" aria-busy={busy}>
        {!loaded && <p role="status">Loading…</p>}
        {/* Minutes that are not ready have their own words */}
        {error && !(minutes && error === NOT_HERE) && <p role="alert">{error}</p>}

        {minutes && tellsMinutes && !selecting && (
          <>
            <MinutesStatus minutes={minutes} tools={tools} />
            {(recordId || ready) && (
              <div className="connect-recording-actions meeting-minutes-files">
                {recordId && (
                  <Button type="button" className="button button-secondary" onClick={() => setRecord(true)}>
                    <NotebookText aria-hidden="true" /> Written record
                  </Button>
                )}
                {ready && (
                  <Button type="button" className="button button-secondary" disabled={busy} onClick={() => void save()}>
                    <Download aria-hidden="true" /> Save as text file
                  </Button>
                )}
              </div>
            )}
          </>
        )}

        {loaded && !recap && !selecting && sources && (
          <>
            {shown.length === 0 && !minutes && <div className="meeting-recap-empty">
              <span className="meeting-recap-icon"><NotebookPen aria-hidden="true" /></span>
              <h3>No recap of this call yet.</h3>
              {sources.canCreate && sources.complete && selectable.length > 0 && <p>Select transcript segments to draft a recap.</p>}
            </div>}
            <ul className="connect-recap-list">
              {shown.map((r) => (
                <li key={r.id}>
                  <span>
                    {r.origin === 'auto' ? minutesTitle({ state: 'ready' }) : <>{RECAP_STATE_LABEL[r.state]} · {r.mine ? 'You' : name(r.createdBy)}</>}
                    {r.createdAt ? ` · ${new Date(r.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : ''}
                  </span>
                  <Button type="button" className="button button-secondary button-small" disabled={busy} onClick={() => void open(r.id)}>
                    {r.origin === 'auto' ? 'Open minutes' : 'Open recap'}
                  </Button>
                </li>
              ))}
            </ul>
            {unavailable && !minutes && <p role="status" className="meeting-recap-notice"><FileText aria-hidden="true" />{unavailable}</p>}
            {!unavailable && !minutes && !sources.transcripts.some((t) => t.complete) && (
              <p role="status" className="meeting-recap-notice"><FileText aria-hidden="true" />A recap needs a finished transcript. This call has none that you can read.</p>
            )}
            {!unavailable && !writing && sources.canCreate && sources.complete && selectable.length > 0 && (
              <Button type="button" className="button button-primary" onClick={() => setSelecting(true)}>
                Choose transcript segments
              </Button>
            )}
          </>
        )}

        {selecting && sources && (
          <>
            <p className="connect-hint">{sources.notice}</p>
            <fieldset className="connect-recap-segments">
              <legend>Transcript segments</legend>
              {sources.segments.map((s) =>
                s.selectable ? (
                  <Label key={s.segmentId}>
                    <input
                      type="checkbox"
                      checked={chosen.has(s.segmentId)}
                      onChange={(e) => pick(s.segmentId, e.target.checked)}
                    />
                    <span>
                      <strong>
                        {recapTime(s.startMs)} {s.speakerName}
                      </strong>{' '}
                      {s.text}
                    </span>
                  </Label>
                ) : (
                  <p key={s.segmentId} className="connect-hint">
                    {unselectableLabel(s)}
                  </p>
                ),
              )}
            </fieldset>
            <p role={fits || size.segments === 0 ? 'status' : 'alert'}>{selectionLabel(size, sources.limits)}</p>
            <div className="connect-dialog-footer">
              <Button type="button" className="button" onClick={() => setSelecting(false)}>
                Back
              </Button>
              {sources.nextOffset !== undefined && (
                <Button type="button" className="button" disabled={busy} onClick={() => void more()}>
                  Load more
                </Button>
              )}
              <Button
                type="button"
                className="button"
                disabled={busy || selectable.length === 0}
                onClick={() => {
                  setChosen(new Set(chooseThatFit(selectable, sources.limits).map((s) => s.segmentId)));
                  attempt.current = businessKey();
                }}
              >
                Choose all that fit
              </Button>
              <Button type="button" className="button button-primary" disabled={busy || !fits} onClick={() => void create()}>
                Draft recap
              </Button>
            </div>
          </>
        )}

        {recap && (
          <section aria-label={minutesResult ? minutesTitle({ state: 'ready' }) : RECAP_STATE_LABEL[recap.state]}>
            {/* Nobody approved the minutes: the note above says who wrote them */}
            {!minutesResult && <p role="status">
              <strong>{RECAP_STATE_LABEL[recap.state]}</strong>
              {recap.state === 'generating' && ' by the local model. You can close this and come back.'}
              {(recap.state === 'failed' || recap.state === 'stale') && '. ' + recapReason(recap.reason)}
            </p>}

            {recap.state === 'draft' && review && (
              <FieldGroup
                as="form"
                onSubmit={(e) => {
                  e.preventDefault();
                  e.stopPropagation(); // a portal still bubbles: never submit the composer
                  if (problems.length === 0) void (preview?.reviewHash ? approve() : check());
                }}
              >
                <p className="connect-hint">
                  Generated text can be wrong, also when it names a source. Compare each point with the words under it before you
                  approve.{recap.draft!.dropped > 0 && ` ${recap.draft!.dropped} suggestion(s) without a valid source, or beyond what a recap holds, were left out.`}
                </p>
                <h3>Summary</h3>
                {review.summary.map((line, i) => (
                  <div key={i} className="connect-recap-entry">
                    <Label htmlFor={`${id}-line-${i}`}>
                      Summary point {i + 1}
                      {line.uncertain ? ' (uncertain)' : ''}
                    </Label>
                    <Textarea
                      id={`${id}-line-${i}`}
                      maxLength={2000}
                      value={line.text}
                      onChange={(e) =>
                        change({ ...review, summary: review.summary.map((l, n) => (n === i ? { ...l, text: e.target.value } : l)) })
                      }
                    />
                    <Cited ids={line.segmentIds} sources={recap.sources} label={`summary point ${i + 1}`} />
                    <Button
                      type="button"
                      className="button button-small"
                      aria-label={`Remove summary point ${i + 1}`}
                      onClick={() => change({ ...review, summary: review.summary.filter((_, n) => n !== i) })}
                    >
                      Remove
                    </Button>
                  </div>
                ))}
                <h3>Action items</h3>
                {review.actions.length === 0 && <p>No action items.</p>}
                {review.actions.map((action, i) => (
                  <fieldset key={i} className="connect-recap-entry">
                    <legend>Action item {i + 1}</legend>
                    <Label htmlFor={`${id}-title-${i}`}>Title</Label>
                    <Input id={`${id}-title-${i}`} maxLength={240} value={action.title} onChange={(e) => changeAction(i, { title: e.target.value })} />
                    <Label htmlFor={`${id}-description-${i}`}>Description</Label>
                    <Textarea
                      id={`${id}-description-${i}`}
                      maxLength={4000}
                      value={action.description}
                      onChange={(e) => changeAction(i, { description: e.target.value })}
                    />
                    <Label>
                      Owner
                      <WorkspaceSelect
                        aria-label={`Owner of action item ${i + 1}`}
                        value={action.ownerId}
                        onValueChange={(ownerId) => changeAction(i, { ownerId })}
                      >
                        <SelectOption value="">Choose an owner</SelectOption>
                        {recap.eligibleUserIds.map((person) => (
                          <SelectOption key={person} value={person}>
                            {name(person)}
                          </SelectOption>
                        ))}
                      </WorkspaceSelect>
                    </Label>
                    <Label htmlFor={`${id}-due-${i}`}>Due date (optional)</Label>
                    <Input id={`${id}-due-${i}`} type="date" value={action.dueDate} onChange={(e) => changeAction(i, { dueDate: e.target.value })} />
                    <Cited ids={action.segmentIds} sources={recap.sources} label={`action item ${i + 1}`} />
                    <Button
                      type="button"
                      className="button button-small"
                      aria-label={`Remove action item ${i + 1}`}
                      onClick={() => change({ ...review, actions: review.actions.filter((_, n) => n !== i) })}
                    >
                      Remove
                    </Button>
                  </fieldset>
                ))}
                <fieldset className="connect-recap-entry">
                  <legend>Share the approved recap with</legend>
                  <p className="connect-hint">
                    Only people of this meeting's transcript are listed. Company admins can also open approved recaps; each time is recorded.
                  </p>
                  {others.length >= SEARCH_PEOPLE_FROM && (
                    <Input aria-label="Find a person" placeholder="Find a person" value={find} onChange={(e) => setFind(e.target.value)} />
                  )}
                  {others.length > 0 && found.length === 0 && <p>No matching person.</p>}
                  {found.map((person) => (
                      <Label key={person}>
                        <input
                          type="checkbox"
                          checked={review.recipientIds.includes(person)}
                          onChange={(e) =>
                            change({
                              ...review,
                              recipientIds: e.target.checked
                                ? [...review.recipientIds, person]
                                : review.recipientIds.filter((p) => p !== person),
                            })
                          }
                        />
                        {name(person)}
                      </Label>
                    ))}
                </fieldset>
                {problems.length > 0 && (
                  <ul aria-label="Before you can continue">
                    {problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                )}
                {preview && preview.blockedUserIds.length > 0 && (
                  <p role="alert">
                    These people did not take part in this transcript, so they cannot receive the recap or own an item:{' '}
                    {preview.blockedUserIds.map(name).join(', ')}.
                  </p>
                )}
                {preview?.reviewHash && (
                  <p role="status">
                    Ready to approve.{' '}
                    {review.recipientIds.length
                      ? `Shared with: ${review.recipientIds.map(name).join(', ')}.`
                      : 'Shared with nobody else.'}{' '}
                    No task is created yet.
                  </p>
                )}
                <div className="connect-dialog-footer">
                  <Button type="button" className="button" onClick={back}>
                    Back
                  </Button>
                  <Button type="button" className="button" disabled={busy} onClick={() => void discard()}>
                    Discard draft
                  </Button>
                  <Button className="button button-primary" disabled={busy || problems.length > 0}>
                    {preview?.reviewHash ? 'Approve recap' : 'Check recap'}
                  </Button>
                </div>
              </FieldGroup>
            )}

            {recap.state === 'approved' && (
              <>
                <h3>{written ? 'What was agreed' : 'Summary'}</h3>
                <ul>
                  {recap.summary.map((line, i) => (
                    <li key={i}>
                      {line.text}
                      <Cited ids={line.segmentIds} sources={recap.sources} label={`summary point ${i + 1}`} />
                    </li>
                  ))}
                </ul>
                <h3>{written ? 'Next steps' : 'Action items'}</h3>
                {recap.items.length === 0 && <p>{written ? 'No next steps.' : 'No action items.'}</p>}
                <ul className="connect-recap-list">
                  {recap.items.map((item) => (
                    <li key={item.id}>
                      <div>
                        <strong>{item.title}</strong>
                        {item.description && <p>{item.description}</p>}
                        {/* The computer does not always know who does it */}
                        {(item.ownerId || !written) && <p className="connect-hint">
                          Owner: {name(item.ownerId)}
                        </p>}
                        <Cited ids={item.segmentIds} sources={recap.sources} label={item.title} />
                        {item.task.state === 'available' && (
                          <p>
                            Task: {item.task.title} · {item.task.status}
                          </p>
                        )}
                        {item.task.state === 'unavailable' && <p>A task exists that you cannot open.</p>}
                      </div>
                      {item.task.state === 'none' && recap.canCreateTasks && task?.item.id !== item.id && (
                        <Button
                          type="button"
                          className="button button-secondary button-small"
                          aria-label={`Create task: ${item.title}`}
                          disabled={busy}
                          onClick={() => void checkTask(item)}
                        >
                          Create task
                        </Button>
                      )}
                      {task?.item.id === item.id && (
                        <div role="group" aria-label={`Confirm task: ${item.title}`}>
                          {task.preview.outcome === 'existing' && (
                            <>
                              <p>
                                This action is already a task
                                {task.preview.existingTask && `: ${task.preview.existingTask.title} · ${task.preview.existingTask.status}`}. You can link it
                                here. Linking does not change it.
                              </p>
                              {task.preview.differences.length > 0 && (
                                <ul aria-label="Differences from what you approved">
                                  {task.preview.differences.map((d) => (
                                    <li key={d.field}>{differenceLabel(d, name)}</li>
                                  ))}
                                </ul>
                              )}
                            </>
                          )}
                          <p>Can open the task: {task.preview.audienceUserIds.map(name).join(', ')}.</p>
                          {task.preview.roleReaderIds.length > 0 && (
                            <p>
                              By role, although they did not take part in the transcript: {task.preview.roleReaderIds.map(name).join(', ')}.
                            </p>
                          )}
                          <Button type="button" className="button button-small" onClick={() => setTask(null)}>
                            Cancel
                          </Button>
                          <Button type="button" className="button button-primary button-small" disabled={busy} onClick={() => void createTask()}>
                            {task.preview.outcome === 'existing' ? 'Link this task' : 'Confirm task'}
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                {recap.mine && !recap.canCreateTasks && recap.items.some((i) => i.task.state === 'none') && (
                  <p role="status">{written ? 'These minutes' : 'This recap'} can no longer create tasks. Make a new recap to continue.</p>
                )}
              </>
            )}

            {recap.state !== 'draft' && (
              <div className="connect-dialog-footer">
                <Button type="button" className="button" onClick={back}>
                  Back
                </Button>
                {recap.mine && recap.state !== 'stale' && recap.state !== 'discarded' && !withdraw && (
                  <Button type="button" className="button" disabled={busy} onClick={() => (minutesResult ? setWithdraw(true) : void discard())}>
                    {recap.state === 'approved' ? (written ? 'Withdraw minutes' : 'Withdraw recap') : 'Discard'}
                  </Button>
                )}
              </div>
            )}
            {withdraw && (
              // They are the result for everybody, so this asks first.
              <div role="group" aria-label="Withdraw these minutes?" className="connect-recording-actions">
                <span role="status">Withdraw these minutes? Nobody can read them any more. Tasks that were made from them stay.</span>
                <Button type="button" autoFocus className="button button-secondary" disabled={busy} onClick={() => setWithdraw(false)}>Keep</Button>
                <Button type="button" className="button button-secondary connect-danger" disabled={busy} onClick={() => void discard()}>Withdraw for everybody</Button>
              </div>
            )}
          </section>
        )}
        {record && recordId && (
          <Transcript id={recordId} api={captions} revision={0} minutes onClose={() => setRecord(false)} onChanged={() => {
            // Deleting the record deletes the minutes too.
            back();
            void tools.refresh();
          }} />
        )}
      </div>
    </ConnectModal>
  );
}
