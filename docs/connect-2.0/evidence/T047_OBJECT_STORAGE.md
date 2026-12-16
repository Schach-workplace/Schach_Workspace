# T047 evidence: private object storage and resumable files

Scope: T047.01 (S3-compatible adapter and private multipart), T047.02 (part and object checksums, quota, finalize scan), T047.03 (best-effort background resume with cancellation, web and mobile), T047.04 (object and database restore/reconcile tool with dry run). Also QA-047-01, QA-047-02 and E025 (automated parts only). Evidence refs F245, F246, F248, R03. Base `2201ed1`, branch `c2/t047`; fix round 1 (review "Needs fixes") on top of `66a8532`. Acceptance criterion: "exact hash, clean bind and authorized seek".

All results below come from automated tests on one developer machine: Docker `golang:1.26` with SQLite in memory and with PostgreSQL 18 (container `t047-pg`), an S3-compatible MinIO container (`t047-minio`, throwaway credentials generated at test time and never written to the repository), web tests under happy-dom and mobile tests under vitest. No real cloud bucket, KMS key, production ClamAV signature set or physical device was used; those items are listed as **pending** at the end and none is marked as passed.

## Design

There is still **one** media model. `CommunicationMedia` keeps its states (`reserved`, `uploaded`, `clean`, `unavailable`, `rejected`, `purged`) and its existing flow (reserve, upload, finalize, bind to a message, download/preview). T047 adds a resumable path that ends in the **same** `uploaded` state and the **same** scan-and-bind code, so nothing downstream (messages, previews, T044/T048/T051) sees a second kind of file.

```
reserve ──► (legacy) POST upload ─────────────────────────────► uploaded ─► scan ─► clean ─► bind
        └─► (multipart) GET parts / PUT parts/{n} … / POST complete ─┘          └─► rejected (never bound)
                         POST abort (cancel) ─► purged, parts and backend upload removed
```

- `MediaStore` (existing interface) is still the single path for Connect bytes. T047 adds `ObjectStore` = `MediaStore` + `MediaInventory` + `MultipartStore` + `MultipartInventory` + `Backend()` (`backend/platform/object_store.go`). Both backends implement all of it (compile-time assertions).
- The resumable path is offered only when the configured store is an `ObjectStore`; reserve then answers `{"ok":true,"id":…,"multipart":{"partSize":…,"partCount":…}}`. A plain store gives the old answer (no `multipart` key), and the old clients and the old `upload`/`finalize` endpoints keep working unchanged (`TestLegacyUploadStillWorksAndPlainStoreOffersNoMultipart`).
- Upload sessions and parts are two new tables (migration 80; assigned 81 on the task branch, renumbered at merge): `communication_media_uploads` (one row per reservation: backend, backend upload id, part size and count, state `open|completed|aborted`) and `communication_media_parts` (part number, size, SHA-256, ETag). Both carry `company_id` with tenant FKs; every query matches `company_id`.

### Adapter (T047.01)

| Backend | Selected by | Notes |
| --- | --- | --- |
| Filesystem (default) | `MEDIA_STORAGE` empty or `file`, with `MEDIA_ROOT` | Parts under `<root>/.parts/<key>/<n>`, written to a temp file, verified, then renamed. Complete re-reads and re-verifies every part while streaming it through the normal `Put`, then removes the part directory. |
| S3-compatible | `MEDIA_STORAGE=s3` | `minio-go/v7` (v7.4.1; justified: maintained S3 SDK with SigV4, multipart Core API and SSE; no AWS SDK tree). Objects at `<prefix>objects/<company>/<key>`, moved-aside orphans at `<prefix>orphaned/<company>/<key>` (fix round 1: one key segment per tenant). Objects of the earlier flat layout (`<prefix>objects/<key>`) are still read, listed, moved and deleted, and a multipart handle records the layout it began under, so sessions stored before the change still complete (`TestS3CompanyLayoutAndFlatLayoutCompatibility`). The company reaches the adapter in the request context (`withMediaCompany`) from every call site that knows the row; for row-less objects found by an inventory walk the adapter remembers the segment it listed (bounded to 200,000 keys). |

S3 configuration comes only from environment variables: `MEDIA_S3_ENDPOINT`, `MEDIA_S3_BUCKET`, `MEDIA_S3_REGION` (default `us-east-1`), `MEDIA_S3_PREFIX`, `MEDIA_S3_ACCESS_KEY_ID`, `MEDIA_S3_SECRET_ACCESS_KEY`, `MEDIA_S3_SESSION_TOKEN`, `MEDIA_S3_SSE` (`AES256` or `aws:kms` with `MEDIA_S3_KMS_KEY_ID`), `MEDIA_S3_SPOOL_DIR`, `MEDIA_S3_PATH_STYLE`, `MEDIA_S3_ALLOW_HTTP`, and the explicit opt-out `CONNECT_S3_SKIP_PUBLIC_CHECK` (below). No credentials are committed. The part size is `COMMUNICATION_MEDIA_PART_BYTES` (5 MiB to 25 MiB, default 5 MiB, the S3 minimum).

**Fails closed** (`TestS3ConfigurationFailsClosed`, `TestS3RefusesPublicOrMissingBucket`): startup refuses the S3 store when the endpoint is missing or not `https` (plain `http` only with `MEDIA_S3_ALLOW_HTTP=true`, for a local lab), the bucket or keys are missing, the prefix is not a clean relative path, SSE is unknown or `aws:kms` lacks a key id, `MEDIA_STORAGE` has an unknown value, `file` lacks `MEDIA_ROOT`, the bucket does not exist or cannot be reached within 15 s, or the bucket is not provably private. The server does not fall back to the filesystem when S3 is requested.

**Privacy check, fail closed (fix round 1, `verifyS3BucketPrivate`, `TestS3PrivacyChecksFailClosed`).** Before the first request is served the server requires:

| Check | Passes when | Refuses when |
| --- | --- | --- |
| Bucket policy (`GetBucketPolicy`) | no policy, or no `Allow` statement for principal `*` | the policy cannot be read (for example `AccessDenied`), cannot be parsed, or allows `*` |
| Bucket ACL (`GET ?acl`, signed SigV4 request) | no grant to the `AllUsers` or `AuthenticatedUsers` groups | a grant to either group, an unparsable ACL, or any read error other than `NotImplemented` |
| Public Access Block (`GET ?publicAccessBlock`) | `BlockPublicAcls`, `IgnorePublicAcls`, `BlockPublicPolicy` and `RestrictPublicBuckets` all on | no configuration (`NoSuchPublicAccessBlockConfiguration`), any setting off, or any read error other than `NotImplemented` |

A provider that answers `NotImplemented` for the ACL or Public Access Block API is logged as a warning and accepted (the policy check still applies). MinIO answers the ACL with an owner-only grant and the Public Access Block with `NotImplemented`, so a private MinIO bucket starts (every MinIO test above). `CONNECT_S3_SKIP_PUBLIC_CHECK=true` (exactly `true`) skips all three checks for a provider that implements none of them; it is logged at error level on every start, and the operator then owns proving the bucket private. Tests use a fake provider for the refusal cases (unreadable policy, public policy, `AllUsers` and `AuthenticatedUsers` grants, unreadable or unparsable ACL, missing or partly-off Public Access Block, unreadable Public Access Block) and for the accepted ones (private bucket, provider without ACL and Public Access Block APIs, opt-out with every probe denied). A real AWS account with account-level (not bucket-level) Block Public Access must also turn it on at bucket level or use the opt-out; this is part of the pending cloud lab item.

**Private, no URLs.** The bucket is never addressed by clients. There are no presigned or public URLs: every download, preview and range seek is streamed by the API after the per-request access check (`s3Object` implements `ReadAt`/`Seek` over a ranged `GetObject`), so a removed recipient is denied on the next request with no URL that outlives the decision.

### Part and object checksums (T047.02)

- Every part carries `X-Part-SHA256` (64 lowercase hex). The server requires `Content-Length` equal to the expected part length (last part may be shorter), limits the body, and verifies size and SHA-256 while streaming (`partVerifier`). A mismatch is `422 media_part_checksum`, audited as `connect_media_part_rejected`, and the part is not recorded.
- An **interrupted** part (fix round 1) is told apart from a mismatch before the checksum is judged: if the request context ended, the body failed while reading (a reset connection), or fewer bytes than the part length arrived, the answer is the retryable `408 media_upload_incomplete`, audited as `connect_media_part_aborted` with the bytes received, never as a checksum refusal (`TestMultipartInterruptedPartIsRetryableNotChecksum`).
- **CORS** (fix round 1): the preflight's `Access-Control-Allow-Headers` is now `Content-Type, X-Part-SHA256`, so a web client on an allowed origin can send parts cross-origin; a disallowed origin still gets `403 origin_rejected` with no CORS headers (`TestMultipartPreflightAllowsPartChecksumHeader`). Before this fix every cross-origin part PUT failed its preflight.
- On S3 the declared hash is also the **signed payload hash** (`x-amz-content-sha256`), so the bucket itself rejects bytes that differ from it (MinIO: `XAmzContentSHA256Mismatch`, `TestS3RejectsPartWhoseBytesDifferFromDeclaredHash`). The legacy whole-object `Put` on S3 spools to a temp file, hashes it and sends the hash the same way.
- `complete` requires every part with the recorded size (`409 media_parts_missing` otherwise), assembles the object, then **re-reads the whole stored object** and compares size, SHA-256 and sniffed type with the reservation (`verifyStoredMedia`). A mismatch deletes the object, aborts the backend upload, drops the session (`connect_media_upload_rejected`) and the client must start again; nothing is bound.

### Quotas

The reservation counts toward the company/user quota from reserve onward (`mediaQuotaHolds`, the same holds as the legacy path). The quota is **re-checked inside the complete transaction** and again before a clean verdict is committed, so a quota lowered or consumed by other uploads while parts were in flight stops the file before it becomes usable (`TestMultipartQuotaRecheckedBeforeFinalize` for the complete transaction; `TestMultipartQuotaRecheckedBeforeCleanVerdict` lowers the quota during the scan: the verdict is not committed, the file stays `uploaded`, no `connect_media_scanned` audit, binding refused). Cancel releases the hold at once (`TestMultipartCancelReleasesQuotaAndParts`).

### Scan and bind

`complete` moves the media to `uploaded` and then runs the same `scanAndCommitMedia` used by legacy finalize: the existing scanner adapter (ClamAV in production) decides; only a `clean` verdict lets the media be attached to a message. Every verdict is audited as `connect_media_scanned` with `{state, sha256, size}`. A reject never binds and is never downloadable (`TestMultipartScannerRejectNeverBinds`).

**Revocation during finalize.** Access is checked again in the transaction that commits the verdict. If the uploader lost access between start and commit (removed from the room, company, suspended, logged out, epoch rotated), the media becomes `purged`, the session and parts are deleted, the bytes are removed, and the action is audited as `connect_media_upload_revoked`; the caller gets the uniform 403/404 and any later request is denied (`TestMultipartRevocationDuringFinalizePurges`, where the scanner itself triggers the removal mid-finalize).

### Resume and cancel (T047.03)

`shared/communication/resumableUpload.ts` holds one upload queue (`mediaUploads`) shared by web and mobile:

- hashes the file once, reserves, then asks `GET …/parts` which parts the server already has and uploads only the missing ones, each with its own SHA-256; then `complete`. Older servers (no `multipart` in the reserve answer) get the legacy single upload plus finalize.
- **Best-effort resume while the app runs (fix round 1):** a retryable failure (network error, 408, 429, 5xx) never ends an upload. One round retries with backoff (1 s, 2 s, 5 s, 10 s); after the round the upload waits for the network **with no timer and no limit**, shown as "Waiting for the connection. The upload resumes automatically." with the Cancel button still available. `resumeAll()` starts a new, again capped, round: on web on `online` and on the tab becoming visible, on mobile when `AppState` becomes `active`, and on both from a probe every 30 s while in the foreground and some upload waits (a server outage fires no `online` event; React Native has no network event without a NetInfo module). A refusal a retry cannot fix (400, 403, 404, 409, 413, 422: checksum, quota, access) fails at once and is not revived. Every round resumes from the server's part list. Tests: shared cases (`after a round of retries waits for the network, and resumeAll revives it without a new reservation`, `a waiting upload can still be cancelled`, `fails at once without waiting on HTTP …` for each status), web `uploadResume.test.ts` and `MediaComposer.test.tsx` (`online` event revives a waiting upload, which then sends its message), mobile `uploadResume.test.ts` and `Media.test.tsx` (`AppState` active revives it; background does not; the probe runs only in the foreground).
- **What does not survive (stated exactly):** the queue lives in memory. A page reload, a closed tab, an app restart or the OS killing the app loses it: nothing is persisted, so nothing resumes by itself afterwards. The server keeps the reservation and its stored parts until the reservation expires, then purges and reconciles them; the person sends the file again, which reserves anew (the client upload ID is per attempt). Persisting `{clientUploadId, mediaId, file reference}` is possible on mobile (the file URI stays readable) but is not implemented; on web a `File` cannot be reopened after a reload, so a web resume across reloads would need the person to pick the same file again. True OS background transfer sessions (iOS background `URLSession`, Android WorkManager) are not used (see pending).
- **Cancel** aborts the in-flight request (`AbortSignal`), stops further parts and calls `POST …/abort` (fix round 1: the reservation request is deliberately not aborted; a cancel that lands while it is in flight waits for its ID and then discards it, so no reservation is left holding quota, shared case `cancel before the reservation answers discards the reservation once its ID arrives`); the server purges the media, deletes parts and the backend multipart upload, releases quota and audits `connect_media_upload_cancelled`. Abort is idempotent; a media already bound to a message answers `409 media_bound`.
- The queue is a **scoped store** (`media_uploads`, appended to `sharedScopeStores` and covered by `scopeReset.cases.ts`), so sign-out or a scope change cancels every upload and wipes the queue.
- Web (`frontend/src/communication/uploads.ts`, `MediaComposer.tsx`) and mobile (`mobile/src/mediaUploads.ts`, `Media.tsx`, ranged reads via `expo-file-system` `FileHandle`, `expo-crypto` digest, `expo/fetch`) share the same cases (`registerResumableUploadCases`) and both show progress and a "Cancel upload" button.

### Restore and reconcile (T047.04, R03)

Rows and bytes have no shared transaction, and a restore can bring them back from different moments. Two entry points share the same per-item rules:

- `RunMediaReconcile` (existing bounded background job) now also aborts upload sessions whose reservation is gone, no longer `reserved` or expired, and backend multipart uploads no open session owns (`UploadsAborted`, `MultipartsAborted`, cursor `uploads`). `RunMediaCleanup` aborts the backend upload of expired reservations.
- `ReconcileMediaStore` behind the new operator tool `backend/cmd/media-reconcile` (`--db`, `--media-root` or `MEDIA_STORAGE=s3`, `--apply`, `--max-changes` default 100, `--timeout`). **Default is a dry run** that prints the plan as JSON; exit 0 nothing to do, 2 changes planned or refused, 1 error.

| Situation after restore | Action |
| --- | --- |
| bytes without a row, older than the orphan safe age | moved aside to `orphaned/` (never deleted) |
| bytes without a row, recent | left alone (may be an upload in flight) |
| `purged` row whose bytes came back | bytes deleted |
| `clean` row with missing or wrong bytes (size or SHA-256) | row becomes `unavailable` (never served corrupt) |
| `unavailable` row whose exact bytes (size and SHA-256) are back | row returns to `clean` |
| stale upload session / unowned multipart upload | aborted |

Guards: the tool refuses to apply when the store is empty but clean rows exist (an unmounted or not yet restored volume), when the plan exceeds `--max-changes`, or when the media root is shared with finance storage. Apply re-checks every precondition per item, matches `company_id` and the prior state on every row update, and audits `connect_media_reconciled` (actor `system`). Tests: `TestReconcileMediaStoreDryRunThenApply`, `TestReconcileMediaStoreRefusesEmptyStore`, `TestRunMediaReconcileAbortsStaleUploads`.

Fix round 1:

- **Unverifiable is not missing.** Comparing a row with its bytes now has three outcomes: matches, differs (the object is missing, or was read fully and its size or SHA-256 differs) and unverified (a stat or read failed transiently). Unverified rows are listed under `unverified` and nothing changes for them; at apply time both `markUnavailable` and `restore` are verified again and only a definite outcome changes a row, so `--apply` never marks a healthy file unavailable because of a read hiccup (`TestReconcileTransientReadErrorNeverMarksUnavailable`).
- **Aborts are audited.** A stale session abort and an unowned multipart abort for which a media row exists write `connect_media_reconciled` (actor `system`, `{upload|multipart: aborted, reason}`); a multipart without any row is logged only (there is no company to file it under) (`TestReconcileAbortsAreAudited`).
- **Bounded output.** Each issue keeps at most 100 sample IDs for the report and at most 10,000 IDs to apply; the rest are counted in `omitted` and handled by a later run (`TestMediaInventoryIssueIsBounded`).
- **Cancel racing complete.** If a cancel purges the row while a completion is assembling, the completion's commit fails and it now deletes what it assembled, so a purged row never keeps bytes (`TestMultipartCancelRacingCompleteIsConsistent`, 12 races per run; `TestMultipartConcurrentCompleteIsSingle`: six concurrent completes assemble, audit and scan once).
- `cmd/media-inventory` and `cmd/media-reconcile` share one database and store setup (`backend/cmd/internal/mediatool`).

### Endpoints

All under `/api/companies/{cid}/conversations/{id}/media/{mid}`, authenticated, tenant-scoped and owner-scoped (another user's or company's unbound media is a uniform 404):

| Method and path | Purpose |
| --- | --- |
| `GET /parts` | Resume status: `{id, state, size, sha256, partSize, partCount, parts:[{number,size,sha256}]}` |
| `PUT /parts/{n}` | One part, header `X-Part-SHA256`; `422 media_part_checksum`, retryable `408 media_upload_incomplete` |
| `POST /complete` | Assemble, verify whole object, quota re-check, scan, commit verdict |
| `POST /abort` | Cancel: purge, abort backend upload, release quota; `409 media_bound` when attached |

Existing `upload`, `finalize`, `download` and `preview` are unchanged in shape; `download`/`preview` support `Range` and are authorized on every request. `503 media_resumable_unavailable` is returned when the store has no multipart support. No new realtime frame was added.

### Audit

`connect_media_upload_started`, `connect_media_part_rejected`, `connect_media_part_aborted`, `connect_media_upload_completed`, `connect_media_upload_rejected`, `connect_media_scanned`, `connect_media_upload_revoked`, `connect_media_upload_cancelled`, `connect_media_reconciled`; all are Activity rows with task id `connect:media:<id>`, before/after state, and never file contents.

### Migration

`backend/migrations/80_communication_media_uploads.{up,down}.sql`, byte-identical copy in `encore/api/migrations` (`TestMigration80MirrorsAndCoversModels`). Number 81 was assigned by the controller; on this branch 78 to 80 do not exist yet, so the native upgrade runner reports a version gap until the controller renumbers at merge (see concerns). Migrations 1 to 77 plus 81 were applied to PostgreSQL 18 with `psql`; 81 down and up again succeeded.

## QA and E025 mapping

| Item | Automated evidence |
| --- | --- |
| QA-047-01 interrupt 25 MiB upload and resume: exact hash, clean bind, authorized seek | `TestS3ResumableUpload25MiBEndToEnd` (MinIO), `TestMultipartUploadResumesWithExactHashCleanBindAndSeek` (filesystem), `TestS3RangeSeekIsReauthorizedPerRequest`, `TestMediaRangeSeekIsReauthorizedPerRequest`; web and mobile resume cases |
| QA-047-02 unsafe fixture: no clean bind or download, orphan cleanup | `TestMultipartScannerRejectNeverBinds`, `TestReconcileMediaStoreDryRunThenApply` |
| QA-047-02 revocation during finalize: storage reconciliation and immediate denial | `TestMultipartRevocationDuringFinalizePurges`, `TestRunMediaReconcileAbortsStaleUploads`, revocation matrix columns below |
| E025 checksum, scanner verdict, ACL, orphan count | `TestS3ResumableUpload25MiBEndToEnd` log (below) |

E025 run on MinIO (log of `TestS3ResumableUpload25MiBEndToEnd`): 26,214,400-byte file in 5 parts of 5 MiB; parts 1 and 2 sent, part 3 cut off after half its bytes (rejected, not recorded), resumed from `GET parts` with only the missing parts sent; whole-object SHA-256 `5a5a80e74b72b9dc0524ad450c1049686d5113f5be4e2da787b76670736f1f18` verified by the server on complete and again on the recipient's download; scanner verdict `clean`; object present only in the private bucket under the configured prefix; bound to a message; recipient removed, the same download URL then denied (404); repeated with an unsafe verdict (scanner stub): `422`, state `rejected`, binding refused. Range seek on MinIO, authorized per request and denied after removal, is `TestS3RangeSeekIsReauthorizedPerRequest`. Inventory afterwards: clean assets 1, orphans 0, objects 2, rows 1. A part whose bytes differ from the declared hash was rejected by the bucket (`XAmzContentSHA256Mismatch`).

## Revocation matrix

Columns added to `backend/platform/revocation_matrix_test.go` (fix round 1 split the upload column into a read, a write and a cancel):

- `media_seek`: a `Range: bytes=8-15` preview of a WAV attached to the secret message; allowed exactly when `media` is allowed, and then returns `206` with the exact bytes.
- `upload_status`: the actor reserved a 24-byte file with 16-byte parts and sent part 1 **before** the transition; after it, `GET parts` must list exactly part 1. A read of the actor's own pending upload.
- `upload_resume`: writing to that upload (`PUT parts/2`, then `complete`, which scans and makes it `clean`) succeeds exactly when `rest_write` is allowed.
- `upload_abort`: a second pending upload of the actor, reserved before the transition; `POST abort` must answer 200 and purge it.

`upload_status` and `upload_abort` follow the **room scope** (a valid session and membership or the public-channel scope, never a ban), which is exactly the `room_search` rule, not the posting rule: a member of an archived room, an announcement room or a blocked DM can still see and cancel their own pending upload and release its quota without being able to post; removal, leaving a private room, a ban, logout, company departure, suspension, role change (before re-login) and an invite revocation deny both. The invariant in the test is `upload_status = upload_abort = room_search`. Both act only on the actor's own reservation; no room content is exposed.

Cross-tenant probes include `parts`, `complete`, `abort` and ranged `preview`.

Result (fix round 1): **0 unexpected cells on both PostgreSQL 18 and SQLite** (`TestRevocationMatrix`, PostgreSQL 506 s, SQLite 155 s); the cells of the two databases are identical (diffed, latency column excluded). Table from the PostgreSQL run (the last column is the measured deny latency for the live channels):

| actor / transition | v2_socket | v1_stream | push | notify_open | call_grant | rest_read | replay_cursor | search | search_v2 | room_search | media | media_seek | upload_status | upload_resume | upload_abort | seen_by | rest_write | call_join | receipts | cross_tenant | deny latency |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| member / none | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny |  |
| member / role_change | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 53 ms, v1_stream 1021 ms, rtc_eviction_pipeline 7 ms |
| member / role_change_relogin | deny | deny | deny | deny | deny | allow | deny | allow | allow | allow | allow | allow | allow | deny | allow | allow | deny | deny | allow | deny | v2_socket 91 ms, v1_stream 1018 ms, rtc_eviction_pipeline 8 ms |
| member / archive | allow | allow | allow | allow | deny | allow | deny | allow | allow | allow | allow | allow | allow | deny | allow | allow | deny | deny | allow | deny | rtc_eviction_pipeline 43 ms |
| member / unarchive | allow | allow | allow | allow | deny | allow | deny | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny | rtc_eviction_pipeline 16 ms |
| member / removal | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 49 ms, v1_stream 1025 ms, rtc_eviction_pipeline 12 ms |
| member / room_epoch | deny | deny | allow | deny | deny | deny | deny | deny | deny | allow | deny | deny | allow | allow | allow | allow | allow | allow | allow | deny | v2_socket 53 ms, v1_stream 1009 ms, rtc_eviction_pipeline 8 ms |
| member / access_epoch | deny | deny | allow | deny | allow | allow | deny | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny | v2_socket 40 ms, v1_stream 1008 ms |
| member / logout | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 50 ms, v1_stream 1021 ms, rtc_eviction_pipeline 7 ms |
| member / company_departure | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 74 ms, v1_stream 1009 ms, rtc_eviction_pipeline 8 ms |
| member / account_suspension | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 39 ms, v1_stream 1006 ms, rtc_eviction_pipeline 29 ms |
| member / channel | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny | allow | allow | allow | deny |  |
| member / announcement | allow | allow | allow | allow | deny | allow | deny | allow | allow | allow | allow | allow | allow | deny | allow | deny | deny | deny | allow | deny | rtc_eviction_pipeline 8 ms |
| member / leave | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 58 ms, v1_stream 1018 ms, rtc_eviction_pipeline 22 ms |
| member / invite_rejoin | deny | deny | allow | deny | deny | deny | deny | deny | deny | allow | deny | deny | allow | allow | allow | allow | allow | allow | allow | deny | v2_socket 72 ms, v1_stream 1008 ms, rtc_eviction_pipeline 9 ms |
| member / invite_revoked | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 137 ms, v1_stream 1031 ms, rtc_eviction_pipeline 49 ms |
| member / public_ban | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 53 ms, v1_stream 1013 ms, rtc_eviction_pipeline 9 ms |
| member / public_unban | deny | deny | deny | deny | deny | allow | deny | allow | allow | allow | allow | allow | allow | deny | allow | deny | deny | deny | allow | deny | v2_socket 64 ms, v1_stream 1008 ms, rtc_eviction_pipeline 12 ms |
| member / public_leave | deny | deny | deny | deny | deny | allow | deny | allow | allow | allow | allow | allow | allow | deny | allow | deny | deny | deny | allow | deny | v2_socket 70 ms, v1_stream 1007 ms, rtc_eviction_pipeline 12 ms |
| member / public_rejoin | deny | deny | allow | deny | deny | allow | deny | allow | allow | allow | allow | allow | allow | allow | allow | deny | allow | allow | allow | deny | v2_socket 75 ms, v1_stream 1007 ms, rtc_eviction_pipeline 6 ms |
| member / from_join_rejoin | deny | deny | allow | deny | deny | deny | deny | deny | deny | allow | deny | deny | allow | allow | allow | deny | allow | allow | allow | deny | v2_socket 57 ms, v1_stream 1008 ms, rtc_eviction_pipeline 16 ms |
| member / from_join_leave | deny | deny | deny | deny | deny | deny | deny | deny | deny | allow | deny | deny | allow | deny | allow | deny | deny | deny | deny | deny | v2_socket 49 ms, v1_stream 1004 ms, rtc_eviction_pipeline 10 ms |
| member / dm_none | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny |  |
| member / dm_blocked_by_peer | allow | allow | allow | allow | deny | allow | allow | allow | allow | allow | allow | allow | allow | deny | allow | deny | deny | deny | allow | deny | rtc_eviction_pipeline 37 ms |
| member / dm_blocked_by_actor | allow | allow | allow | allow | deny | allow | allow | allow | allow | allow | allow | allow | allow | deny | allow | deny | deny | deny | allow | deny | rtc_eviction_pipeline 48 ms |
| member / dm_logout | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 65 ms, v1_stream 1016 ms, rtc_eviction_pipeline 10 ms |
| admin / none | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny |  |
| admin / role_change | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 97 ms, v1_stream 1019 ms, rtc_eviction_pipeline 11 ms |
| admin / role_change_relogin | deny | deny | deny | deny | deny | allow | deny | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny | v2_socket 84 ms, v1_stream 1017 ms, rtc_eviction_pipeline 6 ms |
| admin / archive | allow | allow | allow | allow | deny | allow | deny | allow | allow | allow | allow | allow | allow | deny | allow | allow | deny | deny | allow | deny | rtc_eviction_pipeline 12 ms |
| admin / unarchive | allow | allow | allow | allow | deny | allow | deny | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny | rtc_eviction_pipeline 14 ms |
| admin / removal | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 57 ms, v1_stream 1020 ms, rtc_eviction_pipeline 13 ms |
| admin / room_epoch | deny | deny | allow | deny | deny | deny | deny | deny | deny | allow | deny | deny | allow | allow | allow | allow | allow | allow | allow | deny | v2_socket 62 ms, v1_stream 1006 ms, rtc_eviction_pipeline 18 ms |
| admin / access_epoch | deny | deny | allow | deny | allow | allow | deny | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny | v2_socket 65 ms, v1_stream 1007 ms |
| admin / logout | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 51 ms, v1_stream 1009 ms, rtc_eviction_pipeline 16 ms |
| admin / company_departure | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 103 ms, v1_stream 1018 ms, rtc_eviction_pipeline 33 ms |
| admin / account_suspension | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 42 ms, v1_stream 1017 ms, rtc_eviction_pipeline 129 ms |
| admin / channel | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny | allow | allow | allow | deny |  |
| admin / announcement | allow | allow | allow | allow | deny | allow | deny | allow | allow | allow | allow | allow | allow | deny | allow | deny | deny | deny | allow | deny | rtc_eviction_pipeline 8 ms |
| admin / leave | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 51 ms, v1_stream 1021 ms, rtc_eviction_pipeline 14 ms |
| admin / invite_rejoin | deny | deny | allow | deny | deny | deny | deny | deny | deny | allow | deny | deny | allow | allow | allow | allow | allow | allow | allow | deny | v2_socket 44 ms, v1_stream 1008 ms, rtc_eviction_pipeline 23 ms |
| admin / invite_revoked | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 53 ms, v1_stream 1024 ms, rtc_eviction_pipeline 22 ms |
| admin / public_ban | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 64 ms, v1_stream 1010 ms, rtc_eviction_pipeline 16 ms |
| admin / public_unban | deny | deny | deny | deny | deny | allow | deny | allow | allow | allow | allow | allow | allow | deny | allow | deny | deny | deny | allow | deny | v2_socket 114 ms, v1_stream 1006 ms, rtc_eviction_pipeline 14 ms |
| admin / public_leave | deny | deny | deny | deny | deny | allow | deny | allow | allow | allow | allow | allow | allow | deny | allow | deny | deny | deny | allow | deny | v2_socket 66 ms, v1_stream 1006 ms, rtc_eviction_pipeline 12 ms |
| admin / public_rejoin | deny | deny | allow | deny | deny | allow | deny | allow | allow | allow | allow | allow | allow | allow | allow | deny | allow | allow | allow | deny | v2_socket 64 ms, v1_stream 1008 ms, rtc_eviction_pipeline 19 ms |
| admin / from_join_rejoin | deny | deny | allow | deny | deny | deny | deny | deny | deny | allow | deny | deny | allow | allow | allow | deny | allow | allow | allow | deny | v2_socket 88 ms, v1_stream 1007 ms, rtc_eviction_pipeline 8 ms |
| admin / from_join_leave | deny | deny | deny | deny | deny | deny | deny | deny | deny | allow | deny | deny | allow | deny | allow | deny | deny | deny | deny | deny | v2_socket 70 ms, v1_stream 1008 ms, rtc_eviction_pipeline 7 ms |
| admin / dm_none | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny |  |
| admin / dm_blocked_by_peer | allow | allow | allow | allow | deny | allow | allow | allow | allow | allow | allow | allow | allow | deny | allow | deny | deny | deny | allow | deny | rtc_eviction_pipeline 53 ms |
| admin / dm_blocked_by_actor | allow | allow | allow | allow | deny | allow | allow | allow | allow | allow | allow | allow | allow | deny | allow | deny | deny | deny | allow | deny | rtc_eviction_pipeline 70 ms |
| admin / dm_logout | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | deny | v2_socket 79 ms, v1_stream 1012 ms, rtc_eviction_pipeline 18 ms |

## Test results

Fix round 1 runs (the first-round runs are superseded):

| Suite | Command | Result |
| --- | --- | --- |
| Go, full (SQLite) | Docker `golang:1.26`: `go vet ./... && go test -short -count=1 -timeout 40m ./...` | vet clean; all packages pass except the known pre-existing `TestIntelligenceVoiceBoundsAndCleanup` (needs ffmpeg in the image; same failure message as before T047); `platform` 1262 s |
| T047 tests, PostgreSQL 18 | `TEST_DATABASE_URL=… go test -run 'Multipart\|Reconcile\|MediaInventory\|ObjectStore\|MediaRange\|MediaCleanup\|LegacyUpload\|Migration80' ./platform/` | PASS (33 tests, S3 conformance skipped without MinIO env) |
| Revocation matrix, PostgreSQL 18 | `TEST_DATABASE_URL=… go test -run '^TestRevocationMatrix$' -v ./platform/` | PASS, 0 unexpected cells (506 s) |
| Revocation matrix, SQLite | same without `TEST_DATABASE_URL` | PASS, 0 unexpected cells (155 s), cells identical to PostgreSQL |
| S3 backend (MinIO, `minio/minio`) | `MEDIA_S3_TEST_ENDPOINT/…ACCESS_KEY/…SECRET` set to a throwaway MinIO; `go test -run 'S3\|ObjectStore' -v ./platform/` | PASS: conformance, company layout and flat-layout compatibility, signed part hash rejection (`XAmzContentSHA256Mismatch` asserted), fail-closed configuration, privacy checks (fake provider, 13 cases), public/missing bucket refusal, 25 MiB E025 flow (SHA-256 `5a5a80e7…6f1f18`, clean assets 1, orphans 0), range seek re-authorization |
| Web | `npx tsc --noEmit -p . && npx vitest run --maxWorkers=2` | tsc clean; 146 files, 964 tests pass |
| Mobile | `npx tsc --noEmit && npx vitest run --maxWorkers=2` | tsc clean; 127 files, 1049 tests pass |

Mutation checks (fix round 1): dropping `X-Part-SHA256` from the CORS header list, removing the cancel-race cleanup, and treating a transient read error as a mismatch each made the corresponding new test fail; all mutations were reverted. First-round mutation checks on the multipart verification code still apply.

## Pending lab items (not run, not claimed)

- Real cloud bucket with production IAM (least-privilege policy, public access block) and real TLS endpoint.
- SSE-KMS with a real KMS key (`MEDIA_S3_SSE=aws:kms`); only configuration validation is tested.
- Bucket lifecycle rule `AbortIncompleteMultipartUpload` on AWS. MinIO lists incomplete uploads only by exact object name, so the prefix sweep (`StaleMultiparts`) returns nothing there and MinIO's own expiry cleans up; the per-session abort path is tested on MinIO.
- ClamAV with production signatures and a real unsafe fixture (EICAR in an isolated scanner); tests use the scanner adapter with a deterministic reject verdict.
- Physical iOS and Android devices: interrupted upload across app suspension and network change (an app restart loses the in-memory queue by design, see Resume and cancel); OS background transfer sessions (iOS background `URLSession`, Android WorkManager) are not implemented, resume is best effort while the process runs and on the next foreground.
- Real cloud bucket privacy checks: account-level vs bucket-level Block Public Access, `GetBucketAcl` on buckets with ACLs disabled (Object Ownership: bucket owner enforced), and the `CONNECT_S3_SKIP_PUBLIC_CHECK` path on a provider without these APIs.
- Real browsers (Safari, Firefox, Chrome) for `Blob.slice` + Web Crypto on large files.
- F247 automatic server-side compression is not part of the T047 subtasks and was not implemented.
