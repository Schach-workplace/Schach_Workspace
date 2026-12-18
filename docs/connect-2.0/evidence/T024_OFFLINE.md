# T024 evidence: durable drafts and offline queue

Branch `c2/t024`, base `31ff3bb`. All results below come from automated tests on one developer machine:

- Go in Docker `golang:1.26` (SQLite in memory);
- web tests under vitest (happy-dom, plus a node run with the real WebCrypto);
- mobile tests under vitest.

No Android or iOS device, no real browser and no real airplane-mode run were used. The device and lab items at the end are **not** marked as passed.

Acceptance (M3.md, T024): "draft/queued send restored once under allowed policy".

## What changed

| Subtask | Change | Files |
|---|---|---|
| T024.01 scoped drafts and frozen retry payload | One shared store (`OfflineStore`) holds the queued sends of the signed-in server, company and user. It mirrors the opted-in chat drafts and the queue into a sealed device vault when the tenant policy allows it. A queued send is frozen with its client message ID when it is queued; the ID and payload never change afterwards. Chat composers opt in with `markDraftDurable`; form drafts (business attempts, edit dialogs) are never written to the device. | `shared/communication/offline.ts`, `offlineVault.ts`, `drafts.ts` (durable set, clear notifications) |
| T024.02 native encrypted storage, web policy | Web: IndexedDB `schach-connect-offline`, every record sealed with AES-256-GCM (WebCrypto) under a non-extractable key. Native: files in `Paths.document/connect-offline/`, sealed with AES-256-GCM (expo-crypto) under a key kept in SecureStore with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`. The server advertises the tenant policy as the optional capability field `offlineStorage: "device" \| "memory"` (env `CONNECT_OFFLINE_STORAGE`, default `device`). Clients treat a missing field (older server) as `memory`. | `frontend/src/communication/offlineVault.ts`, `mobile/src/offlineVault.ts`, `backend/platform/richtext.go`, `communication_runtime.go`, `server.go`, `shared/communication/messageCapabilities.ts` |
| T024.03 flush on reconnect, same key, cancel | A runner flushes at start, for every newly queued message, on `online`/visibility (web), when the app returns to the foreground (native: the workspace restarts it) and every 30 s while anything waits. Each send reuses the frozen client ID. A send that got no answer (network error, 408, 425, 429, 5xx) moves into the queue under the same ID. Cancel is offered only before the first attempt left the device. | `shared/communication/offline.ts` (`flush`, `startOfflineRunner`), `frontend/src/communication/offlineQueue.ts`, `Composer.tsx`, `mobile/src/offlineQueue.ts`, `NativeComposer.tsx` |
| T024.04 conflicts, media, logout purge | Preflight room read before each room's sends; access lost → the room's queue is purged with a notice (E009). A refused send (409, 422, posting not allowed, reply source gone) becomes a visible failed row with Copy/Share, Edit, Retry and Discard, and holds the room's later sends. Media is never queued: Attach is disabled while offline. Every scope reset wipes memory and the vault. | `offline.ts`, `QueuedMessages.tsx` (web and mobile), `scopeStores.ts` |

No migration was needed. No endpoint, event kind or required field was added; one optional response field was added (`offlineStorage`). Older mobile builds ignore it.

A web bug found on the way was fixed in `frontend/src/store.tsx`. The connect-owner effect treated the session arriving on page load (owner `:` → `user:company`) as a company switch and ran `resetConnectScope('company_switch')`. Before T024 that only cleared memory that was empty anyway. With a vault it would wipe the restored drafts and queue on every reload. The effect now ignores a previous owner that had no user.

## Storage design

### What is stored

One record per scope (server origin, company ID, user ID):

```
{ v: 1, scope: {serverOrigin, companyId, userId}, savedAt, policy: "device",
  formats, drafts: [...], queue: [...] }
```

- `drafts`: opted-in chat drafts (room, thread, body, mentions, reply, format, pending payload). At most 20, newest first; a draft with a pending payload is always kept.
- `queue`: `QueuedSend` items, each holding the room and thread, the frozen payload (client message ID, body, reply, mentions, format), creation time, order, state, attempt count, the member epoch seen when queued, and the failure, if any.
- Nothing else: no history, no member lists, no attachments, no tokens.

### Sealing and torn writes (`shared/communication/offlineVault.ts`)

- The record name is `scope-` plus a 64-bit hash of the scope. The sealed payload repeats the scope, and a read whose sealed scope differs from the requested one returns nothing. A hash collision can therefore never show another scope's data (test "never reads a record whose sealed scope differs from the name").
- Each record is written to alternating slots `name.a` and `name.b` with a sequence number. A read opens both and keeps the newest that decrypts and parses. A write torn by a crash leaves the previous slot readable (test "survives a torn write with the previous record").
- `wipe()` destroys the key first and then clears the records. If the process dies between the two steps, the leftover ciphertext cannot be opened (crypto-shred).

### Platforms

| Client | Records | Key | Cipher |
|---|---|---|---|
| Web | IndexedDB `schach-connect-offline`, store `records` | Store `keys`: a WebCrypto `CryptoKey`, generated with `extractable: false` | AES-256-GCM, a fresh 96-bit IV per write, format `g1.<iv>.<ciphertext>` |
| Android, iOS | Files under `Paths.document/connect-offline/` | SecureStore `schach.connect.offline.key` (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`; Android Keystore and iOS Keychain back it) | AES-256-GCM via expo-crypto, format `n1.<combined base64>` |

Web uses the vault only in a secure context with IndexedDB and `crypto.subtle`. Native loads the vault module lazily, and if it fails to load or open, the store keeps everything in memory. In both cases the queue still works for the life of the process.

### Threat model

| Threat | Handling |
|---|---|
| Another user, company or server on the same device | Records are per scope and checked inside the sealed payload. Every logout, company switch and denial wipes the vault (key first). |
| Lost or stolen phone, locked | The native key is only available while the device is unlocked, and it never leaves the device (`THIS_DEVICE_ONLY`, so it is not in backups). The files are ciphertext. |
| Copy of the browser profile | The web key is non-extractable but stored in the same profile. **This is obfuscation at rest, not a hardware vault** (02_ARCHITECTURE: "browser offline storage not a secure hardware vault"). Tenants that need more set `CONNECT_OFFLINE_STORAGE=memory`. |
| Malicious script in the page (XSS) | Out of scope: it could call the vault as the app does. The existing CSP and rich-text safety rules apply (T021). |
| Tampered or replayed record | GCM authentication fails, and the record is ignored. An older slot can be replayed, but only within the same scope and key: at most it restores drafts or items that the server dedupes by client ID. |
| Revoked access while offline | The flush preflights the room and purges its queue (E009). A 403 on any company path also resets the whole scope (T018 hard denial). |
| Stale content kept forever | Queued sends expire after 24 h (shown as failed, not sent). On start everything older than 7 days is pruned with a notice. |
| Restricted tenant | `memory` policy: nothing is written, and switching to it wipes what the device held. |

## Key namespacing and reset coverage

| Store | Name | Cleared by |
|---|---|---|
| shared (memory) | `offlineStore` queue, notices, attached scope | `offline_queue` registration: logout, company switch, denial |
| web | IndexedDB `schach-connect-offline` (`records`, `keys`) | `offline_queue` → `reset` → `vault.wipe()` (key deleted, then records) |
| native | `Paths.document/connect-offline/scope-*.a\|b` | Same: `wipe()` deletes the SecureStore key, then the directory contents |
| native | SecureStore `schach.connect.offline.key` | Deleted first by `wipe()` |
| shared (memory) | `drafts.ts` durable set | `clearAllDrafts`, and the existing `drafts` registration |

- `offline_queue` is added to `sharedScopeStores`. Web registers it through `frontend/src/communication/scope.ts` and mobile through `mobile/src/scope.ts`, the same as every other shared store.
- The T018 scope-reset suite (`scopeReset.cases.ts`) now seeds an attached scope with a queued send and a sealed record. It asserts that after `logout`, `company_switch` and `denied` the queue is empty and no record opens with the current key. It also asserts that `offline_queue` never survives an access-basis change.
- `reset('logout')` discards unsent items without a notice, because nobody is signed in to read it. For `company_switch` and `denied` the next scope shows "N unsent messages were removed from this device because your company, account or access changed."
- Room boundaries (T016 `clearConversationDrafts`: room version change, removal, archive) also purge that room's queued sends, with an `access_lost` notice.

## Exactly once

The server already deduplicates on (company, room, sender, client message ID). The same key with the same request hash returns the stored message; a different hash returns 409 (`backend/platform/messages.go`). `canPost` is checked before the lookup, so a revoked user cannot even learn whether an earlier attempt landed. Retention purges content but keeps the row, so the dedupe window does not end. No server change was needed.

Client rules:

1. The payload and its client ID are frozen when the message is queued (or when the online send starts) and are never rebuilt.
2. The item is written to the vault before any request. An online send also calls `persistNow()` before the request leaves.
3. The attempt counter is written before each request.
4. The item is removed only after the server's answer, and the removal is persisted.
5. Flushes are single-flight. A second call waits for the running one and then re-checks (at most 5 rounds).
6. A flush belongs to the scope it started in. Every scope reset bumps a generation; a running flush stops at the next step once its generation is gone and never starts another round. The runner's requests are also bound to their scope (`FlushDeps.scope`), so a late kick of the previous company's runner sends nothing. Before fix round 1, a flush hanging in company A could start another round after a switch to B and POST B's queue to A's paths (test "never sends the next company's queue through a flush that started before a company switch").

### Crash-step matrix (`offline.cases.ts`, run on web and mobile)

The fake device store can block writes mid-way (a crash: the old process stops and its pending writes never land). The fake server deduplicates like the Go code.

| Crash at | After restart | Delivered | Test |
|---|---|---|---|
| Before persist | Queue empty; the typed draft is restored once | 0 | `delivers a queued send exactly once after a crash before persist` |
| After persist | One queued item with the original ID; composer empty | 1 | `… after persist` |
| After the send request, no answer | Same item, attempts 1, same ID | 1 (server dedupes the resend) | `… after send request` |
| After the server ack, before the removal was written | Same item; the resend returns the stored message | 1 | `… after server ack` |

Each case flushes twice after the restart, asserts one stored message per client ID, an empty queue, and that one more restart restores nothing.

Other exactly-once tests:

- an online send that was waiting for its answer when the app died continues under the same ID;
- overlapping flushes send each message once;
- transient failures keep the item and its ID;
- mutation checks: restoring with new client IDs fails 5 tests; skipping the vault wipe on reset fails the scope-reset and wipe tests; removing the hold after a failure fails the ordering test; on mobile, disabling the adoption of an unanswered send fails the composer test. Fix round 1 checks:
  - removing the generation fence fails the company-switch test;
  - treating every capabilities error as final fails the 503, 429 and network cases;
  - marking offline on a 5xx fails 2 tests;
  - warning on every attempted item (ignoring `answered`) fails 3 tests;
  - not clearing the inferred offline flag when the queue empties fails the offline-flag test.

## Policy at flush

For each room with queued items, before the first send:

1. `GET …/conversations/{id}`, then `roomCheckFromMeta`:
   - room gone (403/404/410) or the member epoch changed since queueing (removed and re-added while offline) → the room's queue and drafts are purged (`clearConversationDrafts`), with "N unsent messages were removed from this device because you can no longer post in that conversation.";
   - `canPost` false (archived, viewer, posting restricted) → the head item fails as `not_allowed` and stays visible for copy/share.
2. The item's format must still be supported (`connect.rich.v1` from capabilities). If not, it fails as `format_unsupported`. Restored drafts in a format that is no longer supported are converted to plain text.
3. Send with the frozen payload:
   - success → removed, and the room view reloads;
   - no answer, 408, 425, 429 or 5xx → stays queued (backoff for HTTP answers). Only a request without any answer marks the store offline, which disables Attach and queues new sends. A 5xx or 429 does not. The flag is cleared by the next answered request, by the browser `online` event, and when no send is waiting any more (sent, cancelled or edited);
   - 401 → stops (the session flow takes over);
   - 403/404/410 → the room is checked again: gone → purge as above; otherwise the message fails (`source_missing` for a 404 about its reply source, else `not_allowed`). A failed row adds "An earlier attempt may have been delivered." whenever any attempt got no definite answer: an unanswered attempt before a refusal, or an expired or refused-at-preflight item that had been tried. Edit sends the text under a new client ID, so the warning comes first. An attempt the server answered with a refusal does not count;
   - 409 → `conflict` (not retryable); other 4xx → `invalid`, showing the server's message.
4. A failed item holds the room's later items ("Waiting: an earlier message was not sent.") until the user edits, retries or discards it, so order within a room is kept.

The tenant policy itself is read from capabilities on every attach. Switching to `memory` wipes the vault at once. Only a definite answer turns device storage off: a 404 (an older server without the endpoint) or another final 4xx means memory. A request without an answer, 408, 425, 429, a 5xx or a 401 keeps the policy restored with the record and is retried every 30 s, so a server blip at start never wipes restored drafts (`watchOfflinePolicy`, shared by both clients).

On web, a 403 on any `/companies/` path is a T018 hard denial (`schach-api-hard-denial` → `resetConnectScope('denied')`); mobile treats 401/403/404 outside the contextual reads the same way. Such a denial wipes every queue of the scope, not only the room's, and the notice says "your company, account or access changed".

## Limits

| Limit | Value |
|---|---|
| Send window | Queued sends older than 24 h fail as `expired` instead of being sent |
| Retention | Everything older than 7 days is pruned on start (notice) |
| Queue | 50 items in total, 20 per room (`OfflineQueueFullError`, shown in the composer) |
| Drafts on the device | 20, plus any draft with a pending payload |
| Draft write delay | 500 ms |
| Retry interval | 30 s while anything waits |
| Media | Not queued; Attach is disabled offline ("Attach media (needs a connection)") |
| Background send | None (F045 deferred). The queue only flushes while the app or tab is open. |
| Multiple web tabs | Last writer wins per scope record. Two tabs can both send a queued item; the server dedupes it by client ID. |

## Tests

| Suite | Command | Result |
|---|---|---|
| Shared offline cases (34 after fix round 1) | `cd frontend && npx vitest run src/communication/offline.test.ts` and `cd mobile && npx vitest run src/offline.test.ts` | 34/34 on each |
| Capabilities error wiring (404, 503, 429, network) | `cd frontend && npx vitest run src/communication/offlineQueue.test.tsx` and `cd mobile && npx vitest run src/offlineQueue.test.tsx` | 4/4 on each |
| Web vault (node, real WebCrypto) | `cd frontend && npx vitest run src/communication/offlineVault.test.ts` | 2/2 |
| Native vault (node AES in place of expo-crypto) | `cd mobile && npx vitest run src/offlineVault.test.ts` | 2/2 |
| Web composer | `cd frontend && npx vitest run src/communication/ComposerOffline.test.tsx` | 4/4 |
| Native composer | `cd mobile && npx vitest run src/NativeComposerOffline.test.tsx` | 3/3 |
| Scope reset (T018 suite, extended) | `scope.test.ts` on web and mobile | pass |
| Go | `TestConnectCapabilities…`, `TestConnectOfflineStoragePolicyIsConfigurable` | pass |
| Mobile, full | `cd mobile && npx tsc --noEmit && npx vitest run --maxWorkers=2` | tsc exit 0; 116 files, 948 tests passed (baseline 113 / 916) |
| Go, full (Docker `golang:1.26`) | `go vet ./... && go test -short -count=1 -timeout 40m ./...` | vet clean; every package passes except the known pre-existing `TestIntelligenceVoiceBoundsAndCleanup` (ffmpeg) |
| Web, full | `cd frontend && npx tsc --noEmit -p . && npx vitest run --maxWorkers=2` | tsc exit 0. Vitest: 125 of 132 files and 841 of 854 tests passed. 11 of the 13 failures were 15 s timeouts while other agents' Go containers loaded the machine (the run took about 22 min against a 306 s baseline). See below. |

About the web failures: the 7 failing files were rerun with one worker; 4 passed. The 3 that still timed out (`finance.ui`, `ui`, `CommitmentTimezoneSelect`) were then run A/B under the same load, first on this branch's base web code (T024 web changes stashed) and then with them. Base: 2 of 22 failed. T024: 1 of 22 failed, the timezone select, which does not touch any T024 code. An earlier full run of the web integration, under less load, passed 851 of 851 tests; one worker crashed for memory in `ProjectMilestones.test.tsx`, and that file passed 3/3 when rerun.

## Pending lab and device items (not run, not passed)

| Item | What is needed |
|---|---|
| QA-024-01 | On a real Android and iPhone and in Chrome/Safari/Firefox: compose offline (airplane mode), kill the app or close the tab, restart, reconnect; the message is delivered once and the draft is not duplicated. |
| QA-024-02 | Revoke the membership while the device is offline with queued sends; reconnect; the send is denied, the queue is purged and the notice explains it. |
| E009 | Two messages queued offline survive a restart and deliver once, in order. Then revoke and queue a second batch: it is blocked and purged, and no inaccessible cached history remains. |
| Native crypto | `expo-crypto` AES-GCM and SecureStore `WHEN_UNLOCKED_THIS_DEVICE_ONLY` have only been exercised through test doubles. Verify on Android (Keystore) and iOS (Keychain), including a locked-device restart and an app reinstall (the key must be gone). |
| Web storage | Check eviction behaviour (Safari ITP 7-day storage cap, private windows without IndexedDB) and that the memory fallback keeps working. |
| F045 background send | Deferred: OS background work is best effort (08_PLATFORM_PARITY). |
