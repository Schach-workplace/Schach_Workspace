import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { FieldSet, FieldLegend } from '@/components/ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Label } from '@/components/ui/label';
import { useConfirmation } from './ConfirmationDialog';
import PeopleProjection from './PeopleProjection';
import { useState } from 'react';
import { useWorkspace } from '../store';
import { useExecutionInput } from '../data/executionInput';
import {
  usePeopleEditorBasis,
  usePeopleRowIDs,
  usePeopleRead,
  usePeopleMutation,
  usePeopleResult,
  initialDecisions,
  directRevocationCopy,
  type PeopleContext,
  type AccessReviewView,
  type ReviewDecision,
} from '../data/people';
import { Modal, Field, ErrorMessage } from './UI';
import MembershipFields from './PeopleMembershipFields';
import SessionEffect from './SessionEffect';

export default function AccessReview({ onClose }: { onClose: () => void }) {
  const w = useWorkspace();
  const confirm = useConfirmation();
  const context = usePeopleRead<PeopleContext>('/people/context');
  const history = usePeopleRead<{ items: AccessReviewView[] }>('/people/access-reviews');
  const [draft, setDraft, , retire] = useExecutionInput('$people-review', 'draft', () => ({
    reason: '',
    decisions: [] as ReviewDecision[],
  }));
  const [search, setSearch] = useState('');
  const [review, setReview] = usePeopleResult<{ basis: string; value: AccessReviewView }>();
  const [done, setDone] = usePeopleResult<AccessReviewView>();
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const previewAction = usePeopleMutation('$people-review-preview');
  const action = usePeopleMutation('$people-review-complete');
  const basis = usePeopleEditorBasis(w.data?.readBasis);
  const current = context.ready && review?.basis === basis ? review.value : undefined;
  const ready = context.ready && !w.authorizing;
  const visibleIDs = usePeopleRowIDs(
    context.data?.people
      .filter((p) => `${p.name} ${p.email}`.toLowerCase().includes(search.toLowerCase()))
      .map((p) => p.id),
    basis,
  );
  const unknown = action.attempt?.state === 'unknown';
  const update = (uid: string, change: Partial<ReviewDecision>) => {
    setReview(undefined);
    setDraft({
      ...draft,
      decisions: draft.decisions.map((d) => (d.userId === uid ? { ...d, ...change } : d)),
    });
  };
  async function preview() {
    previewAction.abandon();
    try {
      const value = await previewAction.execute<AccessReviewView>(
        '/people/access-reviews/preview',
        draft,
      );
      setReview({ basis, value });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function complete() {
    const payload =
      action.attempt?.payload ??
      (current
        ? { previewId: current.previewId, expectedReviewVersion: current.version }
        : undefined);
    const path =
      action.attempt?.target?.path ??
      (current ? '/people/access-reviews/' + current.id + '/complete' : '');
    if (!payload || !path) return;
    try {
      await action.execute<AccessReviewView>(path, payload, 'POST', (r) => {
        retire(draft);
        setDone(r);
      });
      await history.retry();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Modal
      open
      title="Review company access"
      description="Capture every current membership, decide each person's access, then attest the review."
      onClose={onClose}
    >
      <div className="entity-form people-form">
        <ErrorMessage error={error || action.error || previewAction.error} />
        <div
          className="people-checking"
          aria-hidden={ready}
          style={{ visibility: ready ? 'hidden' : 'visible' }}
        >
          <p role="status">Checking current company authority…</p>
        </div>
        {unknown ? (
          <section className="people-card people-card-warning">
            <p>Completion may already have succeeded. Retry the original captured review.</p>
            <div className="people-actions">
              <Button
                variant="default"
                size="workspace"
                className="button button-primary"
                disabled={!ready || action.busy}
                onClick={() => void complete()}
              >
                Retry the same submission
              </Button>
              <Button
                variant="secondary"
                size="workspace"
                className="button button-secondary"
                onClick={async () => {
                  if (
                    await confirm({
                      title: 'Discard this recovery request?',
                      description:
                        'Inspect the current access-review history first. The original submission may already have completed.',
                      confirmLabel: 'Discard request',
                    })
                  )
                    action.abandon();
                }}
              >
                Discard after inspecting history
              </Button>
            </div>
          </section>
        ) : done ? (
          <>
            {ready && (
              <>
                <p role="status" className="people-success">
                  Access attestation completed. Handover is recorded separately.
                </p>
                <ul className="people-grant-list">
                  {done.decisions.map((d) => (
                    <li key={d.userId}>
                      {context.data?.people.find((p) => p.id === d.userId)?.name ??
                        'Company member'}
                      : {d.accessOutcome}; handover {d.handoverStatus}
                    </li>
                  ))}
                </ul>
                <SessionEffect effect={done.sessionEffect} />
                <div className="people-actions">
                  <Button
                    variant="secondary"
                    size="workspace"
                    className="button button-secondary"
                    onClick={() => {
                      setDone(undefined);
                      setReview(undefined);
                    }}
                  >
                    Start another review
                  </Button>
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <div className="people-capture-row">
              <p className="people-muted">
                {draft.decisions.length
                  ? `${draft.decisions.length} memberships captured for this review.`
                  : 'Start by capturing the current company memberships.'}
              </p>
              <Button
                className="button button-secondary button-small"
                disabled={!ready}
                onClick={() => {
                  setReview(undefined);
                  setDraft({
                    reason: draft.reason,
                    decisions: initialDecisions(context.data!.people),
                  });
                }}
              >
                Capture current company memberships
              </Button>
            </div>
            <Field label="Review reason">
              <Textarea
                value={draft.reason}
                onChange={(e) => {
                  setReview(undefined);
                  setDraft({ ...draft, reason: e.target.value });
                }}
              />
            </Field>
            <Field label="Filter reviewed members">
              <Input value={search} onChange={(e) => setSearch(e.target.value)} />
            </Field>
            {draft.decisions.map((d) => {
              const p = context.data?.people.find((p) => p.id === d.userId);
              if (!visibleIDs.includes(d.userId)) return null;
              return (
                <FieldSet key={d.userId} className="people-item-card">
                  <FieldLegend>
                    <PeopleProjection current={ready}>
                      {p?.name} · {p?.role}
                    </PeopleProjection>
                  </FieldLegend>
                  <Field label="Access decision">
                    <NativeSelect
                      aria-label={ready && p ? 'Access decision for ' + p.name : 'Access decision'}
                      disabled={!ready}
                      value={d.action}
                      onChange={(e) =>
                        update(d.userId, {
                          action: e.target.value as ReviewDecision['action'],
                          fields:
                            e.target.value === 'change' && p
                              ? {
                                  role: p.role,
                                  departmentId: p.departmentId,
                                  managerId: p.managerId,
                                  title: p.title,
                                  capacityHours: p.capacityHours,
                                }
                              : undefined,
                        })
                      }
                    >
                      <NativeSelectOption value="keep">Keep access</NativeSelectOption>
                      <NativeSelectOption value="change">Change reviewed access</NativeSelectOption>
                      <NativeSelectOption value="departure_required">
                        Departure follow-up required
                      </NativeSelectOption>
                      <NativeSelectOption value="revoke_access">
                        Revoke company access
                      </NativeSelectOption>
                    </NativeSelect>
                  </Field>
                  {d.action === 'change' && (
                    <MembershipFields
                      context={context.data}
                      disabled={!ready}
                      value={{
                        role: 'member',
                        departmentId: '',
                        managerId: '',
                        title: '',
                        capacityHours: 40,
                        ...d.fields,
                      }}
                      onChange={(fields) => update(d.userId, { fields })}
                    />
                  )}
                </FieldSet>
              );
            })}
            <p className="people-muted">Filtered members remain in the complete captured review.</p>
            {draft.decisions.some((d) => d.action === 'revoke_access') && (
              <>
                <p className="people-note people-note-danger">{directRevocationCopy}</p>
                <Label className="check-field people-check">
                  <Input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  I confirm the explicit company access revocations.
                </Label>
              </>
            )}
            <div className="people-actions">
              <Button
                className={current ? 'button button-secondary' : 'button button-primary'}
                disabled={
                  !ready ||
                  previewAction.busy ||
                  !draft.reason.trim() ||
                  draft.decisions.length === 0
                }
                onClick={() => void preview()}
              >
                Preview access decisions
              </Button>
            </div>
            {current && (
              <>
                <p className="people-note">
                  Review captured at version {current.version}. Pending departures do not certify a
                  completed handover.
                </p>
                <SessionEffect effect={current.sessionEffect} />
                <div className="people-actions">
                  <Button
                    variant="default"
                    size="workspace"
                    className="button button-primary"
                    disabled={
                      !ready ||
                      action.busy ||
                      (draft.decisions.some((d) => d.action === 'revoke_access') && !confirmed)
                    }
                    onClick={() => void complete()}
                  >
                    Complete access attestation
                  </Button>
                </div>
              </>
            )}
          </>
        )}
        {history.ready && (
          <section className="people-history">
            <h3 className="people-section-title">Review history</h3>
            {history.data?.items.length ? (
              <ul className="people-grant-list">
                {history.data.items.map((r) => (
                  <li key={r.id}>
                    {r.reason} · {r.state} · {r.completedAt || r.createdAt}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="people-muted">No access reviews recorded yet.</p>
            )}
          </section>
        )}
      </div>
    </Modal>
  );
}
