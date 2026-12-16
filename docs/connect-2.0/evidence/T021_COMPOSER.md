# T021 evidence: rich composer and message actions

Branch `c2/t021`, base `c6535c8`. All results below come from automated tests on one developer machine:

- Go in Docker `golang:1.26`, with SQLite in memory and with a disposable PostgreSQL 18 container;
- web tests under happy-dom;
- mobile tests under vitest, with React Native rendered through react-native-web.

No Android or iOS device and no real browser were used. The device and lab items at the end are **not** marked as passed.

Acceptance (M3.md, T021): "Equivalent safe formatting, mentions and message actions across web, Android and iOS; no unsafe rendering."

## What changed

| Subtask | Change | Files |
|---|---|---|
| T021.01 grammar | `connect.rich.v1` is a versioned, constrained grammar. It is parsed to an AST in shared TypeScript and rendered natively: React elements on web, nested RN `Text` spans on mobile. No HTML is ever interpreted. | `shared/communication/richText.ts`, `frontend/src/communication/RichText.tsx`, `mobile/src/RichText.tsx` |
| T021.01 server | `messages.format` and `message_revisions.format` (migration 72, `''` or `connect.rich.v1`, CHECK constraint added `NOT VALID`; see below). Send and edit validate the format; rich bodies refuse hidden control characters and more than 1,000 lines. `GET /api/companies/{cid}/connect/v2/capabilities` advertises the formats. | `backend/platform/richtext.go`, `messages.go`, `communication_retention.go`, `backend/migrations/72_message_formats.*.sql` (byte-identical copy in `encore/api/migrations/`) |
| T021.01 negotiation | Clients send `format` (and edit `mentionIds`/`mentionAll`) only after the capability answer lists `connect.rich.v1`. The answer is cached in a shared store, registered as scope reset `message_capabilities`. On mobile a 404 from an older server is not treated as an access change (`client.requestCapabilities`). | `shared/communication/messageCapabilities.ts`, `scopeStores.ts`, `frontend/src/communication/messageFormat.ts`, `mobile/src/messageFormat.ts`, `mobile/src/client.ts` |
| T021.02 composer | A labeled formatting toolbar (roving focus on web, touch-size buttons on mobile), an emoji picker (search plus grid, Escape closes on web), links, mentions, reply. Formatting buttons appear only when the server negotiated the format; emoji always. | `frontend/src/communication/Composer.tsx`, `RichComposerTools.tsx`, `mobile/src/NativeComposer.tsx`, `mobile/src/RichComposerTools.tsx`, `shared/communication/emoji.ts` |
| T021.02 edit/delete | Edits keep the stored format when the field is absent, record it on the revision, and may only **narrow** mentions (`An edit can only remove mentions.`). A removal clears the format. Web uses a new edit dialog with the same tools; mobile's edit sheet gains the formatting bar and emoji. The payload builder is shared. | `messages.go` (`narrowMentions`), `shared/communication/messageEdit.ts`, `frontend/src/communication/MessageEditDialog.tsx`, `mobile/src/ChatControls.tsx` |
| T021.03 link and copy | Message links are `${origin}/#connect?company=…&conversation=…&message=…` (IDs only, no text). Opening one goes through the normal scoped thread read, so it is authorized again. Links from another workspace are refused with a message. Web: action menu "Copy text" and "Copy link" (clipboard API). Mobile: "Share message text" and "Share message link" through the system share sheet. Both clients copy or share the shared `messagePlainText` (no markers; labeled links as `label (url)`), never the raw source. | `shared/communication/messageLink.ts`, `frontend/src/communication/Connect.tsx`, `mobile/src/ChatControls.tsx`, `mobile/src/NativeConversation.tsx` |
| T021.04 fixtures and keyboard | One adversarial corpus (`richText.corpus.json`, 70 cases) is run by Go, web and mobile. Keyboard shortcuts (Mod+B, Mod+I, Mod+Shift+X, Mod+E, Mod+Shift+U, Mod+Shift+8/7/9, Mod+Shift+C) are exposed as `aria-keyshortcuts` and in button labels; ArrowUp in an empty draft edits the last own message; Ctrl/Cmd+Enter saves an edit. | `shared/communication/richText.corpus.json`, `richText.cases.ts`, `richComposer.cases.ts` |

A server fix was needed (found by the action matrix): in `communicationTransactionLocked`, mention participants were validated **before** room access, so a non-member got `422 Participants must be active company members.` instead of the uniform `404`. Participant problems are now deferred until `conversationAccess` succeeds for room-scoped calls (`communication_access.go`). This changes every room-scoped caller that passes extra users: a non-member now gets 404 instead of 422.

No event kind, frame or required field was added. Older builds read `body` exactly as before.

## Grammar `connect.rich.v1`

The stored `body` is the readable source. `format` absent or `""` is legacy plain text; an unknown format is shown as plain text.

- Blocks: paragraph (blank line), kept line breaks, ```` ``` ```` code fence (an unclosed fence runs to the end), `>` quote (one level), `-`/`*`/`•` bullets, `N.`/`N)` numbered list with its start.
- Inline: `**bold**`, `_italic_`/`*italic*`, `~~strike~~`, `` `code` ``. Delimiters follow word-boundary flanking rules, so `snake_case` and `2*3*4` stay literal.
- Links: autolinks only for `http`, `https` and `mailto`; `[label](url)` always shows its real host next to the label. A `mailto` target must be one plain address: local part `[A-Za-z0-9._+-]+`, a valid ASCII host, and no `?`, `%`, `&`, query or fragment; anything else stays plain text, so the shown host is the only recipient and nothing is prefilled. Hosts must be ASCII; credentials, protocol-relative and scheme-confused targets are refused; zero-width or other non-ASCII characters end or invalidate an autolink. `safeHref` re-checks every link at render time and on press.
- Mentions: `@Name` becomes a mention only for IDs the server accepted (`mentionIds`) or for `@everyone` when `mentionAll` was accepted. Typed names of anyone else are plain text.
- Bounds: depth 3, 2,000 nodes, 20,000 UTF-16 units parsed, URL 2,048, label 200, 101 mentions. Server: 10,000 code points, and 1,000 lines for rich messages.
- Forbidden characters (refused by the server for rich, removed on display for legacy, and stripped by the composer before a rich send): C0 except tab/LF/CR, DEL and C1, the Arabic letter mark U+061C, the LRM/RLM marks U+200E–200F, bidi U+202A–202E and U+2066–2069, U+FFF9–FFFB. `TestRichTextRulesMatchSharedGrammar` parses the shared TypeScript source so the two lists cannot drift.
- Legacy plain text gets links and verified mentions only.

## Rendering safety model

- Web never uses `dangerouslySetInnerHTML`; every text is a React text child. Mobile renders only `Text` and `View`.
- Allowed web elements: `p`, `blockquote`, `ul`, `ol`, `li`, `pre`, `code`, `strong`, `em`, `s`, `span`, `a`, `bdi`, `br`. A link's label and its host are each wrapped in `<bdi>` on web, and in first-strong isolates (U+2068 … U+2069, rendered as marker spans outside the content) on native, so right-to-left text in a label cannot reorder the host shown next to it. External links get `target=_blank` and `rel="noopener noreferrer nofollow ugc"`; links of this server open in the app.
- On mobile, links inside a message bubble are also reachable from the message actions sheet (the bubble itself is one button for screen readers).
- Every corpus case checks the rendered tree on web and mobile: no dangerous tag (`script`, `iframe`, `img`, `svg`, `form`, …), no `on*` attribute, every `href`/`src` equal to `safeHref` of itself, no `javascript:`/`data:`/`vbscript:` in any attribute, and every link `http`, `https` or `mailto`. A forged AST with a `javascript:` href renders as text (`paragraph("forged")`).

## Action authorization matrix

`TestMessageActionAuthorityMatrix` (`backend/platform/message_actions_matrix_test.go`). Company A has owner, author, peer, a room viewer, an outsider (company member, not in the room) and a removed member; tenant B has eve. The target is the author's rich message mentioning the peer. Every 404 body is compared with the body for an ID that never existed, and responses are checked for leaked names and text. Output from the PostgreSQL 18 run:

| principal | send_rich | reply | mention_member | mention_non_member | mention_other_tenant | edit_author_message | narrow_mentions | delete_author_message | pin | react | read_interactions | open_message_link | capabilities |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| author | 200 | 200 | 200 | 422 | 422 | 200 | 200 | 200 | 403 | 200 | 200 | 200 | 200 |
| owner (room manager) | 200 | 200 | 200 | 422 | 422 | 403 | 403 | 200 | 200 | 200 | 200 | 200 | 200 |
| peer | 200 | 200 | 200 | 422 | 422 | 403 | 403 | 403 | 403 | 200 | 200 | 200 | 200 |
| viewer | 403 | 403 | 403 | 403 | 422 | 403 | 403 | 403 | 403 | 403 | 200 | 200 | 200 |
| outsider (company, not room) | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 200 |
| removed from room | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 200 |
| eve (tenant B) with A's path | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 |
| eve (tenant B) with B's path | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 200 |
| owner via tenant B's path | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 404 | 200 |

The two 422 refusals have **different** messages, and `TestMentionsNeverEnumerateOrNotifyOutsiders` pins both:

- An ID that is not an active member of this company gets "Participants must be active company members." Another tenant's user and an ID that never existed get byte-identical bodies, so nothing about other tenants is revealed.
- An active member of this company who is not in the room gets "Mention only current conversation participants."

The difference reveals only company-level information: whether an ID belongs to an active member of the caller's own company. A room member already has this from the company directory. Neither refusal names the person, and neither creates an inbox entry. The viewer's `mention_other_tenant` is 422 rather than 403 because the company-participant verdict is checked before the room role.

`TestMentionsNeverEnumerateOrNotifyOutsiders`: mentions of a non-member and of eve are refused, and no inbox row is created for either in the room.

## Adversarial corpus results

70 cases in `shared/communication/richText.corpus.json` (hidden characters written as `\uXXXX`). Groups: inline formatting and nesting; blocks and lists; autolinks and labeled links; mentions (verified, unverified, `@everyone`, email, zero-width joiner forgery); legacy and unknown formats; hostile markup (`<script>`, event handlers, `javascript:`/`data:`/`vbscript:`/`file:`, scheme confusion, protocol-relative, credentials, quote breakout, image syntax, `mailto` queries and headers, HTML entities); bidi marks, isolates and overrides, zero-width, homoglyph and control characters; resource bounds (unclosed openers, underscores, brackets, backticks repeated, node budget, long URL, 10,000-character and 1,000-line limits, 10,000 emoji). 61 are accepted by the server and 9 refused.

Correction (review I1): the first version claimed `mailto` header injection was covered. It was not. The only `mailto` case had two `@` and failed for that reason, while `[Email support](mailto:?cc=attacker%40evil.com&x=@bank.com)` rendered as "Email support (bank.com)" but addressed attacker@evil.com. The rule is fixed (see Links above), and the corpus now has that payload and its variants: encoded `@`, upper-case `MAILTO`, leading whitespace, several `?`, a prefilled body, the same in legacy text, and a plain upper-case `MAILTO` address that stays a link.

Each case runs:

- in Go (`TestRichTextCorpusMatchesServerValidation`): the server verdict;
- on web and on mobile (`registerRichTextCases`): the parse outline, the rendered outline (same structure on both platforms), the client validation equal to the server verdict, a time bound where given, text preservation, and the safety checks above.

Result: all 70 pass on all three. Against the parser before the review fixes, 11 of the 14 new cases fail on web (5 `mailto`, 3 bidi marks, 3 backtick), so they test the fixes. A mutation check (renaming the rendered `bold` marker on mobile) failed 5 cases, so the rendered-outline comparison is live.

QA-021-02 (hostile HTML/script and an invalid mention) is covered by these cases plus the matrix: markup is shown as text, nothing executes, and an invalid mention is either text (client) or refused (server).

## Migration 72 lock footprint

`ADD COLUMN … NOT NULL DEFAULT ''` is a catalog-only change on PostgreSQL 11+ (no rewrite). The format CHECK is added as a separate `ADD CONSTRAINT … NOT VALID`, so it does not scan `messages` or `message_revisions` while ACCESS EXCLUSIVE is held. It is enforced for every new and updated row; `TestMessageFormatColumnIsConstrainedOnPostgres` shows an unknown format is refused and the constraint is present but not validated.

`VALIDATE CONSTRAINT` is deliberately not in the migration. `backend/migrations/runner.go` applies all pending versions in one transaction, and Encore applies a file in one transaction. A VALIDATE there would still scan under the ADD COLUMN's ACCESS EXCLUSIVE lock, which is what M4 wanted to avoid. Every existing row holds the default `''` by construction. An operator can run `ALTER TABLE … VALIDATE CONSTRAINT` later outside a migration; it takes only SHARE UPDATE EXCLUSIVE. The SQL migrations are PostgreSQL-only: the runner refuses other dialects, and SQLite tests use the GORM schema. Both copies are byte-identical (`cmp`).

## Review fixes (round 1)

| Item | Fix | Covering tests |
|---|---|---|
| I1 mailto spoofing | `EMAIL_LOCAL` is `[A-Za-z0-9._+-]+`; the host must be valid ASCII with no `?`, `%`, `&` or fragment. The server does not validate links; it treats them as text, so its verdict for these bodies is accept. | 8 new corpus cases (Go verdicts, web and mobile render) |
| I2 backtick memo | The unmatched-run memo is local to each `scanTokens` call instead of shared across lines and slices. | 3 new corpus cases: multiline paragraph, list items, quoted lines |
| I3 F038 | Note under T027 in M3.md; pointer above. | — |
| M1 422 wording | Documented accurately above; both messages are pinned in the test. | `TestMentionsNeverEnumerateOrNotifyOutsiders` |
| M2 share/copy text | Shared `messagePlainText` on web Copy text and mobile Share message text. | shared case "copies and shares the plain text…", `mobile/src/ChatControlsShare.test.tsx` |
| M3 bidi marks | U+061C, U+200E, U+200F added on both sides (drift test updated); label and host isolated. | 3 new corpus cases, `TestRichTextRulesMatchSharedGrammar`, isolation tests in `frontend/src/communication/richText.test.tsx` and `mobile/src/richText.test.tsx` |
| M4 migration | `NOT VALID` CHECK; no VALIDATE, for the reason above. | `TestMessageFormatColumnIsConstrainedOnPostgres` (PostgreSQL) |
| M5 parse memo | `RichText` memoizes the parse with `useMemo`, keyed on body, format and the mention list's content. | web suite |

Test results after the fixes:

- Go short suite (SQLite): vet clean; only the known `TestIntelligenceVoiceBoundsAndCleanup` fails.
- PostgreSQL 18.7 (`t021-net2`/`t021-pg2`, removed afterwards): 29 tests pass, including `TestMessageFormatColumnIsConstrainedOnPostgres`, the matrix and the mention test. Two load/profile tests skip by design.
- Migration 72 run by hand on PostgreSQL 18.7: both constraints are present with `convalidated = f`; an existing row reads `''`; an insert of `text/html` is refused by `messages_format_check`; up, down and up again applies cleanly.
- Web: type check clean; 127 files, 792 tests pass (run with `--maxWorkers=2`, because the shared host ran out of commit memory for worker processes at the default).
- Mobile: type check clean; 111 files, 884 tests pass.

Note on M3: rich messages from the composer are stripped of these marks before sending, so right-to-left writers are not refused. A message that relied on an LRM or RLM for punctuation placement may show slightly differently. The paragraph uses `dir="auto"` on web.

## Tests run

| Suite | Command | Result |
|---|---|---|
| Go, full short suite (SQLite) | `MSYS_NO_PATHCONV=1 docker run --rm -v "<worktree>:/src" -v schach-gomod:/go/pkg/mod -v schach-gocache:/root/.cache/go-build -w /src/backend golang:1.26 sh -c 'go vet ./... && go test -short -count=1 -timeout 40m ./...'` | vet clean; `cmd/connect-fixtures` ok; `platform` 704 s, every test passes except the known `TestIntelligenceVoiceBoundsAndCleanup` (`ffmpeg` missing, subtests `success` and `cancel`) |
| Go on PostgreSQL 18.7 | private network `t021-net`, container `t021-pg` (`postgres:18`), `TEST_DATABASE_URL=postgres://postgres:…@t021-pg:5432/schach?sslmode=disable`, `go test -count=1 -run "TestRichText\|TestLegacySendRetryHash\|TestRichMessages\|TestConnectCapabilities\|TestMessageActionAuthorityMatrix\|TestMentionsNever\|TestCommunication\|TestConversation\|TestMessage\|TestRetention\|TestMention" ./platform/ -v` | `ok platform 76.7s`; 27 tests pass (2 load/profile tests skip by design). Migrations including 72 are applied by the test schema setup. Container and network removed afterwards. |
| Web | `cd frontend && npx tsc --noEmit -p . && npx vitest run` | type check clean; 127 files, 776 tests (richText corpus 58, composer helpers 8, composer UI 7). In the final full run, two unrelated long DOM tests (`src/ui.test.tsx`, `src/components/SavedReports.test.tsx`) timed out under machine load; both files passed on rerun, and the earlier full run before the last commit passed 126/126 files. |
| Mobile | `cd mobile && npx tsc --noEmit && npm test` | type check clean; 110 files, 867 tests pass (richText corpus 58, composer helpers 8, native composer 5) |

New Go tests: `TestRichTextCorpusMatchesServerValidation`, `TestRichTextRulesMatchSharedGrammar`, `TestLegacySendRetryHashIsUnchanged` (the `format,omitempty` field keeps legacy retry hashes), `TestRichMessagesAreAdditiveAndValidated`, `TestConnectCapabilitiesAdvertiseFormatsOnlyInsideTheCompany`, `TestMessageActionAuthorityMatrix`, `TestMentionsNeverEnumerateOrNotifyOutsiders`.

## Deferred and pending

Deferred to other tasks:

- URL previews (F038) and forwarding (F036) go to T027: previews need a server fetcher with SSRF controls, and forwarding needs a cross-room policy. The F038 decision is recorded under T027 in [M3.md](../milestones/M3.md#t027) (note dated 2026-12-16).
- Native copy to clipboard: `expo-clipboard` is not installed, so mobile uses the system share sheet (which offers Copy). Adding the dependency needs a native build.

Known gaps:

- Push notifications and attention previews built on the server (`LatestText`) still show the raw source, e.g. `**bold**`. Clients use `messagePreview` for their own lists.
- Mobile has no hardware-keyboard shortcuts; the formatting bar is the only path there.

Lab and device items (not done, not marked as passed):

- QA-021-01 on real devices: send a formatted message and a mention from web, Android and iOS, and check rich rendering, legacy fallback on an older build, mentions and safe rendering on the other two.
- QA-021-02 on real devices: paste hostile HTML/script and an invalid mention from each platform.
- E2E E008 in a real browser and on devices.
- Screen reader passes (VoiceOver, TalkBack, NVDA) for the toolbar, the emoji picker and links inside messages.
- An older mobile build against the new server, and the new clients against an older server (capabilities 404).
