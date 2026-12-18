# T014 evidence: outbox and independent workers

Scope: R02 (fan-out cost and backlog), diagnostic §15 item 5 (one sequential worker tick) and §21/§28.
All numbers come from Docker on one shared developer host (`golang:1.26`; PostgreSQL 18 in a
disposable container). They are not production capacity figures.

## What changed

| Before (base `56b9a09`) | After |
| --- | --- |
| One 1 s ticker ran outbox, email, call revocation, missed calls, occupancy, call cleanup, communication push and attention push one after another; a hung provider delayed every later step | `RunCommunicationWorker` starts one goroutine per job (`runWorkerJobs`), each with its own interval and 30 s run budget; a panic in one run is recovered and logged by job name |
| `RunCommunicationOutbox`, `RunCommunicationPush`, `RunMissedCalls`, `RunCallOccupancy`, `RunCallCleanup`, `RunCallRevocations`, `RunMediaCleanup` and `RunAttentionPush` returned on the first failing item | Every item has its own deadline and failure handling; the batch continues and the run returns the joined errors |
| Fixed retry delays (5 s, 30 s, up to 60 s), silent `done` after 5 push attempts, unbounded outbox and call-job retries, no claim for email | Exponential backoff with equal jitter (`workerRetryDelay`), caps and a dead-letter state per queue (see the retry policy below); email rows are claimed with a lease token |
| Outbox delivery share-locked and read every company membership and user per event | Delivery reads memberships, users and room members of the captured audience only (subquery on `communication_audiences`) |
| The sender of a message could receive a push for it | `communication_events.actor_id` records the actor; push candidates exclude it in SQL before the batch limit and re-authorization excludes it again (falling back to the message author for older events) |
| No way to see stuck work | `GET /api/platform/worker-dead-letters` (platform administrators only, identifiers and fixed error classes only) and a once-a-minute backlog log line (queue depth, oldest pending age, dead letters) |

## Retry and dead-letter policy

| Queue | Backoff (base / cap, equal jitter) | Gives up after | On give-up |
| --- | --- | --- | --- |
| Outbox (inbox fan-out) | 5 s / 10 min | 20 attempts: at least ~65 min of continuous failure (shortest delays), ~2 h with the longest | `dead_lettered_at`, listed |
| Communication push | 30 s / 15 min | 5 attempts | `dead_lettered_at`, listed |
| Attention push | 30 s / 15 min | 5 attempts (provider or authorization failures) | marked done, logged with ids and class |
| Email | 15 s·2^n / ~4 h | 8 attempts, counted at claim time | `dead_lettered_at`, listed |
| Call provider jobs (`DeleteRoom`, `RemoveParticipant`) | 2 s / 10 min | never: these enforce revocation and call end at the provider (fail closed) | overdue after 20 attempts (at least an hour): one Error log, Error-level backlog line, listed as `call_jobs_overdue` |
| Missed calls, call occupancy, media cleanup | 5 s / 10 min | 10 attempts | row in `communication_job_failures`, listed |

## Measurements

| Measurement | Before | After |
| --- | --- | --- |
| Rows read from `memberships` / `users` to deliver one DM event in a 27-member company (`TestOutboxDeliveryReadsOnlyTheEventAudience`) | 27 / 27 | 2 / 2 |
| GORM statements for one outbox delivery, 31-member room (`CONNECT_PROFILE=1 TestCommunicationHotPathProfile`, SQLite) | 12 (T013) | 14 (constant in company size; includes the claim) |
| Outbox delivery while the push provider hangs (`TestCommunicationWorkerJobsAreIndependent`) | not delivered within 4 s (push step held the tick for its 10 s send timeout) | delivered within the next 1 s tick |
| Duplicate email sends with 3 concurrent workers, 5 queued emails (`TestEmailOutboxLeasesAndDeadLetters`) | 3 sends per email | 1 send per email |

## Replay and idempotency proof

- QA-014-01 (`TestWorkerCrashMidBatchReplayConvergesWithoutDuplicates`): a worker delivers one event and
  crashes holding leases on two more. A restart does not steal the live leases, resumes after they expire,
  and ends with exactly one inbox row per (event, user) (9 rows, no duplicates). A push worker that crashes
  after the provider accepted a send resends the same event with the same collapse key, and every intent
  ends done.
- QA-014-02 (`TestPushProviderTimeoutAfterAcceptHoldsNoConnectionAndRetriesWithDedupKey`): the fake
  provider accepts, then never answers. The room lock probe succeeds during the wait (no transaction or
  connection held), the send is bounded by its deadline, the intent is retried with backoff (`timeout`
  class) and the retry carries the identical event id and collapse key. External delivery stays
  at-least-once; providers and devices collapse the repeat.
- Concurrent workers (`TestConcurrentWorkersDeliverWithoutDuplicates`): 4 outbox workers with batches of 2
  and then 4 push workers race on 12 events in 3 rooms; every event is delivered once (60 inbox rows), no
  (event, device) pair is sent twice and no intent is left pending.
- Shutdown (`TestOutboxShutdownMidBatchReleasesUnprocessedClaims`): cancelling a run mid-batch completes the
  item in flight and returns the other claims with their attempt uncounted; a restart delivers them once.

These ran on SQLite and on PostgreSQL 18; the four concurrency and replay tests also passed five
consecutive times on PostgreSQL (20/20).
