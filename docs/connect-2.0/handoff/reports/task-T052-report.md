# T052 report: controlled external shared channels

Branch `c2/t052`, base 2ee229e. Evidence: `docs/connect-2.0/evidence/T052_EXTERNAL_CHANNELS.md` (design, access model, matrix, results, pending lab). Policy: the T052 addendum in `T002_ACCESS_AND_PRIVACY_POLICY.md`, which records this as the one exception to "guests join meetings only".

## What was built

- **T052.01, scoped grant.** `connect_external_guests`: one named person, one open channel, 1 to 90 days. Only a company admin who is a member of the channel creates it. The guest has no user, membership or member session.
- **T052.02, consent and labels.** Single-use link; a preview that grants nothing; explicit accept with a stored notice version; decline and leave. `externalShared` on rooms and `external` on messages, shown on web and mobile in the list, header, timeline, threads, search, saved items, export selection and above the composer.
- **T052.03, no leakage.** 13 named routes under `/api/external/`. Every other route refuses the credential. `externalRoute` panics for an unnamed route, and the sweep walks the server's own route table. Messages are projected field by field, and the socket says only "changed".
- **T052.04, revocation.** The grant, session and unposted uploads end in the revoking commit; sockets and running downloads end at the next recheck (1 s by default). Other guests are untouched. Posted files stay as company records.
- **Flag.** `external_channels`, off by default. With it off, host and guest surfaces answer 404. Switching it off ends every grant for good.

## Tests

| Command (through the heavy queue) | Result |
|---|---|
| `go vet ./...` | Clean |
| `go test -short ./...` | Pass except the known `TestIntelligenceVoiceBoundsAndCleanup` |
| `TestRevocationMatrix`, `TestRevocationMatrixExternal`, not short, SQLite and PostgreSQL 18 | Pass, 0 unexpected |
| T052 tests on PostgreSQL 18, migration 103 down/up/down/up | Pass |
| `TestNativeVersionedUpgradeRunner` on PostgreSQL | Fails on this branch with `noncontiguous migration version 103`, as expected. On a throwaway copy renumbered to 84 it passes, and `cmd/migrate` runs twice and validates the online constraint |
| Seven security rules removed one at a time, in a throwaway copy | Each removal fails at least one test |
| Web: `tsc --noEmit` and the full vitest suite | Clean; 1163 tests in 163 files pass |
| Mobile: `tsc --noEmit` and the full vitest suite | Clean; 1249 tests in 141 files pass |

## Merge contracts

1. **T050 flags.** Delete `connect_external_feature_seam.go`; it duplicates T050's names and its two routes, so leaving it breaks the build.
   - Append `featureExternalChannels` to T050's `tenantFeatureNames`.
   - Add `"externalChannels"` to the `features` object of `readTenantFeatures`.
   - Remove `s.tenantFeatureRoutes()` from `externalChannelRoutes`.
   - `migrateExternalChannels` also migrates `ConnectTenantFeature`; harmless, can be dropped there.
   - `TestExternalFlagOnlyByLeadership` then covers the T050 handler.
   - Migration 103 keeps T050's table and only widens its check.
2. **T050 automations need a decision.** The `message.posted` trigger would also fire for a guest's message, so an outside person could start a workflow that creates a task. Until someone decides otherwise, skip events whose message sender satisfies `isExternalGuestID`.
3. **T037 route table.** Both branches add `routeTable`, `routeEntry` and `register`. Keep one, with both markers (`guest`, `external`), and refuse a guest credential unless `guest`, and an external one unless `external`. Both sweeps then also cover the other's routes.
4. **T037 `Root.tsx` and `main.tsx`.** Both branches add the same file. Keep one Root that opens `#/meet` and `#/external`, and both test files' cases.
5. **T051 policy.** Replace the body of `externalGuestPolicy` with the two lines in its comment (`GuestsAllowed`, `guestLinkDeadline`). `TestExternalGuestsFollowTheGuestPolicy` already covers both effects through the seam.
6. **Matrix.** T037 also edits the `guest` skip in `TestRevocationMatrix`; drop the skip when both are in.
7. **Foreign keys.** Any later migration or restore check that expects `messages_company_id_sender_id_fkey` or `communication_media_company_id_user_id_fkey` must expect the triggers `messages_author_exists` and `communication_media_author_exists` instead.
8. **New code that resolves `senderId`.** Ids starting with `xguest_` are not users. Use `Message.External` on the server, and `externalAuthorName` or `withExternalNames` in clients.
9. **If 103 is renumbered,** change the two files, the mirror, the `online.go` entry and `TestMigration103...`.

## Concerns

- **Older app builds show an external author as "Company member"**, because they ignore the new field. The flag must stay off until everyone uses a build with the labels. The addendum says so; nothing enforces it.
- **The security review is a process step.** The server does not check that it happened before an admin switches the flag on (T050 works the same way).
- **The foreign key on `messages.sender_id` became a trigger.** It applies the same rule and locks, but it is the change most worth a reviewer's time.
- **A lost cookie needs a new invitation,** which makes a new author. There is no link reissue.
- **Link possession is the identity.** The server does not verify who opens the link.

## Pending

The real external pilot, the security review, real browsers and devices behind TLS, S3 and several replicas, and the manual QA-052 and E027 runs. No invitation or e-mail was sent to anyone.
