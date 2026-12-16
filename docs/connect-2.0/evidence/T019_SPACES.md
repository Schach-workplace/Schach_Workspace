# T019 evidence: spaces, categories and channel metadata

Branch `c2/t019`, base `c6535c8`. All results below come from automated tests on one developer machine:

- Go in Docker `golang:1.26`, with SQLite in memory and with a disposable PostgreSQL 18.7 container (`t019-pg` on network `t019-net`, since removed);
- web tests under vitest and happy-dom;
- mobile tests under vitest.

No real devices were used. No lab or device item below is marked as passed.

Acceptance (M3): *consistent order and permissions across clients*.

## Design

| Area | Change | Files |
|---|---|---|
| Schema (migration 73, additive) | New tables: `connect_spaces` (kind `project`, `department` or `team`, optional project or department reference, icon, description, position, version, archived), `connect_space_members` (`manager` or `member`), `connect_categories`, `connect_room_preferences` (per-user favorite and favorite position) and `connect_nav_sections` (per-user collapsed sections). New nullable `conversations` columns: `space_id`, `category_id`, `topic`, `description`, `icon`, `position`, and `posting_policy` (default `open`). All references are company-scoped composite FKs, so a room cannot point to another tenant's space or to a category of another space. CHECKs: placement only for channels, a category needs a space, the posting policy is valid only for channels, and the kind matches the reference. At most one active space per project and per department (partial unique indexes). The `.up` and `.down` files are byte-identical in `backend/migrations` and `encore/api/migrations` (`cmp` reports them identical). | `backend/migrations/73_connect_spaces.*.sql`, `encore/api/migrations/73_connect_spaces.*.sql` |
| Backend | `connect_spaces.go`: `GET /connect/v2/nav`, `PUT /connect/v2/nav/sections`, `POST/GET/PATCH /connect/v2/spaces[/{sid}]`, `GET/POST /connect/v2/spaces/{sid}/members`, `POST/PATCH/DELETE /connect/v2/spaces/{sid}/categories[/{cat}]` and `PATCH /conversations/{id}/preferences`. Every route runs inside `withCommunicationRead` / `communicationTransaction` (`communicationTransactionLocked` for preferences), fails closed, and answers 404 for anything the actor may not see, including other tenants. `createConversation` and `patchConversation` accept the new fields; old requests behave as before. `GET /conversations/{id}` also returns `permissions` (`post`, `manage`, `editDetails`, `setPostingPolicy`). `canPost` refuses non-owners and non-moderators in announcement channels. | `connect_spaces.go`, `conversations.go`, `communication_access.go`, `communication_models.go`, `server.go` |
| Events and replay | Metadata, placement and posting-policy changes bump the room `Version` and emit the existing `policy_changed` kind, which is in `FULL_RESYNC_EVENT_KINDS`. A replay cursor taken before the change gets 409 `refetch_required`, so clients take a new snapshot. Deleting a category moves its rooms to uncategorized and bumps each room's version. No new event kind was added, so both registries are unchanged. | `connect_spaces.go`, `conversations.go` |
| Shared order | `shared/communication/spaces.ts`: `buildConnectNav`, `flattenNav`, channel types, optimistic `withFavorite` and `withCollapsed`, and a scoped navigation cache. The cache is registered as `connect_nav` in `scopeStores.ts`, so `resetConnectScope` clears it. `spaces.cases.ts` holds the cross-client cases and the golden layout; web and mobile run the same file. | `shared/communication/spaces.ts`, `spaces.cases.ts`, `scopeStores.ts`, `scopeReset.cases.ts` |
| Web | Collapsible rail (`ConnectNav`), favorite star, channel types (standard, private, announcement) and topic in creation, space and category selection, space creation and management dialogs, channel details (topic, description, icon, posting policy, move), and a read-only notice in announcement channels. | `frontend/src/communication/*` |
| Mobile | Grouped and collapsible list using the shared order, "New channel" from a space or category header, channel types, topic, space and category in creation, a details section (favorite, type, placement, topic, description, icon, posting policy), and the announcement read-only notice. Space creation, space management and moving channels are web-only for now. | `mobile/src/ConnectList.tsx`, `navStore.ts`, `ChannelDetails.tsx`, `NativeConversation.tsx`, `ChatControls.tsx`, `Workspace.tsx` |

Backward compatibility:

- Older mobile builds keep every endpoint and field; all new request fields are optional.
- A room without a space is listed under "Channels", "Groups" or "Direct messages".
- If the navigation snapshot cannot be loaded (for example on an older server), every room stays listed in those default groups. Web and mobile tests cover this.

## Permission rules (server-side; clients only reflect them)

| Action | Who |
|---|---|
| Create a space | Leadership (founder, CEO, admin): any kind. Head: their own department's space, a project space for projects they own or that belong to their department, or a team space. Manager: a project space for projects they own or belong to, or a team space. Others: 403. A viewer: never. |
| See a space | Leadership; space members; anyone who can see a room in it. Only managers see archived spaces. Anyone else gets 404. |
| Manage a space (rename, icon, members, categories, archive) | Leadership or a space manager, never a company viewer. Changing a space's position needs leadership. The last manager cannot be removed; only managers who are still active company members count. Leaving the company deletes all of the person's space roles in the same transaction, so reactivation brings none back. |
| Create a channel in a space | A manager, or a member of an active space. Never a viewer. |
| Edit topic, description or icon | A room owner or moderator, or leadership on a channel. Never a viewer; never in DMs. |
| Set the posting policy | The room owner or leadership, channels only. |
| Send in an announcement channel | Room owners and moderators only: new messages, media, thread replies, edits and record responses. Calls are moderators-only too. Readers may still react and remove their own earlier messages (see the decision below). |
| Favorite or collapse | The user, only for rooms they can see. A foreign or invisible room returns 404. |

## T019 permission matrix (`TestSpacePermissionMatrix`)

The test builds a fresh fixture for each row:

- tenant A has a team space with a category;
- the space holds a private channel (the actor is a member and has made it a favorite), a public channel and an announcement channel;
- tenant B exists, and the actor is not a member there.

Verdicts: `allow` = 200, `deny` = 403, `hidden` = 404 (or not listed), `unauth` = 401. Output, identical on SQLite and PostgreSQL 18.7:

| actor / space role / transition | nav | favorite_visible | space_read | space_write | category_create | channel_create | private_metadata_read | public_details_write | posting_policy_write | announcement_post | favorite_write | cross_tenant_nav | cross_tenant_space | cross_tenant_room |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| member / member / none | allow | allow | allow | deny | deny | allow | allow | deny | deny | deny | allow | hidden | hidden | hidden |
| member / manager / none | allow | allow | allow | allow | allow | allow | allow | deny | deny | deny | allow | hidden | hidden | hidden |
| admin / – / none | allow | allow | allow | allow | allow | allow | allow | allow | allow | deny | allow | hidden | hidden | hidden |
| member / – / none | allow | allow | deny | deny | deny | deny | allow | deny | deny | deny | allow | hidden | hidden | hidden |
| viewer / member / none | allow | allow | allow | deny | deny | deny | allow | deny | deny | deny | allow | hidden | hidden | hidden |
| member / member / private_removal | allow | hidden | allow | deny | deny | allow | hidden | deny | deny | deny | hidden | hidden | hidden | hidden |
| member / member / space_removal | allow | allow | deny | deny | deny | deny | allow | deny | deny | deny | allow | hidden | hidden | hidden |
| member / manager / space_demotion | allow | allow | allow | deny | deny | allow | allow | deny | deny | deny | allow | hidden | hidden | hidden |
| member / member / role_change | unauth ×14 |
| member / member / role_change_relogin (→ viewer) | allow | allow | allow | deny | deny | deny | allow | deny | deny | deny | allow | hidden | hidden | hidden |
| admin / – / role_change_relogin (→ member) | allow | allow | deny | deny | deny | deny | allow | deny | deny | deny | allow | hidden | hidden | hidden |
| member / member / company_departure | unauth ×14 |
| member / manager / departure_reactivation | allow | hidden | deny | deny | deny | deny | hidden | deny | deny | deny | hidden | hidden | hidden | hidden |
| member / member / logout | unauth ×14 |

Result: `T019 permission matrix (0 unexpected cells)`.

Reading the matrix:

- **Announcement posting.** Admin's `announcement_post` is `deny` because only room owners and moderators post there; company leadership is not enough.
- **Role changes.** A company role change revokes the user's sessions, so the user must log in again (`role_change` → `unauth`). After logging in, they get the new role's rights (`role_change_relogin`).
- **Company departure.** A departed user cannot log in again. In `departure_reactivation` the space manager leaves the company, is reactivated and logs in again. No space right returns (`space_read` and `space_write` are `deny`), and the private channel and its favorite are gone (`hidden`), so the result is the same as for an outsider.

## Order rules (identical on web and mobile)

The order comes from `buildConnectNav` in `shared/communication/spaces.ts`. It uses code-point comparison of case-folded text, never `localeCompare`, so the result does not depend on the device locale.

1. **Favorites** come first, in the order the user added them. A favorite room is shown only there.
2. **Spaces** that are not archived come next, ordered by position, then name, then ID. Inside each space:
   - uncategorized channels come first, ordered by position, then title, then ID;
   - then come categories, ordered by position, then name, then ID, each holding its channels in the same order.
3. **Channels** follows: channels without a space, or whose space is unknown or archived. Rooms are never dropped.
4. **Groups**, then **Direct messages**, in the server's list order.
5. **While filtering**, every section is expanded and empty sections are hidden.

`spaces.cases.ts` checks a golden layout and its independence from input order; web (`frontend/src/communication/spaces.test.ts`) and mobile (`mobile/src/spaces.test.ts`) run the same cases.

## Tests and results

### Go

The tests are in `backend/platform/connect_spaces_test.go`:

- `TestSpaceChannelTypesFavoritesAndOrder` (QA-019-01)
- `TestChannelMetadataVersioningAndCursorResnapshot`
- `TestAnnouncementPolicyChangesAreRestricted`
- `TestPrivateIDsAndSpacesLeakNothing` (QA-019-02)
- `TestSpaceCreationRolesAndReferences`
- `TestSpaceManagementAndCategoryDelete`
- `TestSpacePermissionMatrix`
- `TestSpacePlacementConstraintsOnPostgres`. This one runs only on PostgreSQL. It checks that the schema rejects:
  - a category from another space;
  - a category without a space;
  - a group in a space;
  - an announcement group;
  - an unknown posting policy;
  - a cross-company space;
  - a topic longer than 250 characters;
  - a team space that references a project.

| Command | Result |
|---|---|
| `MSYS_NO_PATHCONV=1 docker run --rm -v "<worktree>:/src" -v schach-gomod:/go/pkg/mod -v schach-gocache:/root/.cache/go-build -w /src/backend golang:1.26 sh -c 'go vet ./... && go test -short -count=1 -timeout 40m ./...'` | Only `TestIntelligenceVoiceBoundsAndCleanup` fails (known ffmpeg failure). `platform` ran in 607 s. This run was on commit `6523b88`; after it, only test code and clients changed. |
| T019 tests on SQLite (`-run "TestSpace\|TestChannelMetadata\|TestAnnouncementPolicy\|TestPrivateIDsAndSpaces"`) | `ok` |
| The same T019 tests on PostgreSQL 18.7 (`TEST_DATABASE_URL=postgres://…@t019-pg:5432/schach`, `--network t019-net`) | All pass, including `TestSpacePlacementConstraintsOnPostgres`. Matrix: 0 unexpected cells. |
| PostgreSQL regression (`-run "Conversation\|Communication\|Revocation\|Replay\|Migration\|Space\|Channel\|Announcement\|Private\|Migrat" ./platform/`). | `ok platform 269.8s` |
| PostgreSQL migration runner (`-run "Upgrade\|Runner" ./platform/`). It applies every down file back to 27 (72 included) and then every up file again. | 5 of 5 pass (`TestNativeVersionedUpgradeRunner`, `TestMilestone5NumberedUpgradeFrom27`, `TestMilestone5SubmissionHistoryUpgradeFrom31`, `TestMilestone6NumberedUpgradeFrom32`, `TestPeoplePopulatedUpgradeFrom49`) |

### Web

| Command | Result |
|---|---|
| `cd frontend && npx tsc --noEmit -p .` | clean |
| `cd frontend && npx vitest run` | 126 files, 722 tests passed. A first run, made while two Go Docker runs were loading the machine, had 8 timeouts (15 s) in files that T019 does not touch (reports, login MFA, a11y, notifications). Those 8 files pass when run alone, and the full suite passed when run again without the load. |
| `ConnectSpaces.test.tsx` covers order, collapse PUT, filter expand, favorite PATCH, announcement read-only, creating an announcement channel in a space and category (exact request body), space-management visibility, and the fallback when nav fails. | 8 of 8 pass |

The `ECONNREFUSED :3000` messages printed during the web run come from `ConnectPagination.test.tsx`. They also appear on base `c6535c8` (6 occurrences in both).

### Mobile

| Command | Result |
|---|---|
| `cd mobile && npx tsc --noEmit` | clean |
| `cd mobile && npm test` | 108 files, 812 tests passed |

The new mobile tests are in two files.

`ConnectList.test.tsx`:
- the grouped order (favorites, space, category, groups, direct);
- collapse through `PUT /connect/v2/nav/sections`, and expand-all while filtering;
- creating an announcement channel in a space and category from the header (QA-019-01), checking the exact request body;
- the list falls back to the default groups when nav is unavailable.

`NativeConversation.test.tsx`:
- the announcement read-only notice, with no call controls, when the server denies posting.

## Review fixes (2026-12-16)

Review commits: `f29f47a` (backend and encore migration), `ee4261c` (shared and web), `f4cec8c` (mobile), and a final docs commit.

### Decision: sending vs. participating in announcement channels (the user may revisit)

The policy lives in one small function, `announcementAllows(action, moderator)` in `backend/platform/communication_access.go`. Every check goes through `conversationScope.can(action)`.

| Action (`roomAction`) | Announcement reader | Owner / moderator |
|---|---|---|
| `roomSend`: new messages, media, thread replies, edits, record responses | no | yes |
| `roomReact`: reactions | **yes** | yes |
| `roomRemoveOwn`: remove one's own earlier message | **yes** | yes |
| `roomCall`: start, join or get a token for a call | no | yes |

- Outside announcement channels every action needs only `canParticipate()`: not a viewer, the room is not archived, and the user is not blocked.
- `GET /conversations/{id}` permissions now carry `react`, `removeOwn` and `call` next to `post`.
- Both clients read them through the shared `roomAllows(permissions, action)`. An older server sends only `post`, and that value then applies to every action.

To change the decision, edit `announcementAllows` and the expectations in `TestAnnouncementSwitchFencesReadersAndKeepsParticipation` and in `spaces.cases.ts`.

### What changed

| Review item | Fix | Covering test |
|---|---|---|
| 1. Private room IDs leaked by category delete | The response lists only rooms the actor can see (`visibleRoomSQL`); every room is still moved and published. | `TestCategoryDeleteNamesOnlyVisibleRooms` |
| 2. Space roles survived departure | `revokeCompanyConversations` calls `revokeCompanySpaceRoles` in the departure transaction, which audits manager rows and deletes the person's `connect_space_members` rows. The last-manager count ignores inactive company members. | `TestDepartureEndsSpaceRoles`; matrix row `departure_reactivation` |
| 3. Readers stayed in calls after a switch to announcement | The PATCH that sets `announcement` calls `revokeReaderCallGrantsLocked` in the same commit. That ends every active grant of a non-owner and non-moderator and queues `RemoveParticipant` through the existing fail-closed call-job path. `policy_changed` bumps the room version, so replay cursors get 409. | `TestAnnouncementSwitchFencesReadersAndKeepsParticipation`; T018 matrix rows `channel` and `announcement` (below) |
| 4. Audits | `connectAudit` writes an `Activity` row with JSON `{subject, before, after}` for: space create, update and archive; manager grant and revoke (also on departure); category create, update and delete; room placement; posting policy. `task_id` is `connect:<subject>`, so these rows stay out of the workspace activity feed. | `TestSpaceAdministrationIsAudited`, which also checks that the feed shows none of them |
| 5. Mobile parity | `mobile/src/SpaceSheets.tsx` adds: create space (kind, project or department, name, icon, members); manage space (rename and icon, categories add, move and delete, members make manager or member, remove and add, archive). The list adds "New space" (when `canCreateSpace`) and "Manage" on managed space headers. `ChannelDetails` moves a channel between spaces and categories (`placementOptions`). All request shapes come from the shared helpers. | `ConnectList.test.tsx` (6 new tests), `ChatControls.test.tsx` (3) |
| 6. Split of `canPost` | See the decision above. Web and mobile: readers of an announcement channel see reactions and "Remove" on their own messages, but no composer, edit or call controls. | Go test above; `ChatControls.test.tsx`; shared case "splits sending from participation" |
| 7. Web nav freshness | `navStore.ts` reloads on `focus` and `visibilitychange` (throttled to 15 s, `navReloadThrottle`), and once per new set of unknown space or category references (`unknownNavRefs`). Mobile reloads when the app returns to the foreground (the hook's `enabled` follows it) and on unknown references. | `ConnectSpaces.test.tsx` (2 new), `ConnectList.test.tsx` |
| Minor: favorites past the first page | `GET /connect/v2/nav` returns `favoriteRooms` (list projection), and both clients merge them in (`withFavoriteRooms`). Mobile also asks attention for them. | `TestNavCarriesFavoriteRoomsBeyondTheFirstPage` (101 groups); web and mobile list tests |
| Minor: races | Unique and FK violations map to 409 (`constraintConflict`; `space_exists` for a duplicate project or department space). Placement locks the category `FOR SHARE`, and category delete locks its rooms and then the category `FOR UPDATE`. | `TestSpaceRacesAnswerConflict` (mapper), `TestSpaceRacesOnPostgres` (two real races) |
| Minor: bounded positions | ±2^31 in validation (`validPosition`, 422) and in both copies of migration 73 (`CHECK … BETWEEN -2147483648 AND 2147483647`; `favorite_position` 0…2^31−1). `nextPosition` answers 422 at the bound. | `TestPositionsAreBounded`; migration runner tests |
| Minor: index | `connect_room_preferences_conversation (company_id, conversation_id)` in both migration copies (byte-identical, `cmp`) and in the GORM tags. | migration runner tests |
| Minor: cache after scope reset | `clearNavCache` increments a scope generation. `writeNavCache(key, nav, generation)` refuses a write from an older generation, so a request in flight during logout or a company switch neither refills the cache nor reaches the screen (web and mobile). | shared case "generation guard" |
| Minor: M3 note | One dated line under T020 in `milestones/M3.md`. | – |

### T018 revocation matrix: new rows (PostgreSQL 18)

`revocation_matrix_test.go` gains two transitions: `channel` (the room relabelled as a channel) and `announcement` (a channel switched to announcement by its owner).

| actor / transition | v2_socket | v1_stream | push | call_grant | rest_read | replay_cursor | search | media | seen_by | rest_write | call_join | receipts | deny latency |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| member / channel | allow | allow | allow | allow | allow | allow | allow | allow | deny | allow | allow | allow | |
| member / announcement | allow | allow | allow | deny | allow | deny | allow | allow | deny | deny | deny | allow | rtc_eviction_pipeline 10 ms |
| admin / channel | allow | allow | allow | allow | allow | allow | allow | allow | deny | allow | allow | allow | |
| admin / announcement | allow | allow | allow | deny | allow | deny | allow | allow | deny | deny | deny | allow | rtc_eviction_pipeline 5 ms |

`seen_by` is `deny` in both rows because channels never show seen-by (T017.03).

### Review test runs

| Command | Result |
|---|---|
| Full Go suite in Docker (`go vet ./... && go test -short -count=1 -timeout 40m ./...`) on `f4cec8c` | `vet` clean. Only `TestIntelligenceVoiceBoundsAndCleanup` fails (known ffmpeg failure); `platform` ran in 456 s. |
| T019 and review tests on PostgreSQL 18 (`-run "TestSpace\|TestChannelMetadata\|TestAnnouncement\|TestPrivateIDsAndSpaces\|TestCategoryDelete\|TestDeparture\|TestNavCarries\|TestPositions"`, plus migration runner and departure tests) | `ok platform 188.5s`. T019 matrix: 0 unexpected cells. |
| T018 `TestRevocationMatrix` on PostgreSQL 18 (not `-short`) | The new `channel` and `announcement` rows pass. One run had a single `member/room_epoch` `v2_socket` timing miss; four reruns of `room_epoch` passed (`ok 30.6s`). Final run of both matrices on `f4cec8c` (`go test -count=1 -run "TestRevocationMatrix|TestSpacePermissionMatrix" -v ./platform/` against PostgreSQL 18): `ok platform 151.5s`, every row passes, T019 matrix 0 unexpected cells. |
| `cd frontend && npx tsc --noEmit -p . && npx vitest run` | tsc clean. 126 files: 729 of 731 passed. The 2 failures (`ui.test.tsx` notifications, `GoalRecovery.test.tsx`) are timeouts under load in files that T019 does not touch; both files pass when run alone (13 of 13). `src/communication` after the last change: 36 files, 258 tests passed. |
| `cd mobile && npx tsc --noEmit && npm test` | clean; 109 files, 828 tests passed |

## Pending lab and device items (not executed)

- QA-019-01 on a real web browser and on real iOS and Android devices: create a project space, create the three channel types, favorite one, and confirm that the same order appears on both clients.
- QA-019-02 against a deployed stack: a viewer tries to create a channel, and a nonmember guesses a private channel ID or space ID. Covered by the automated matrix and by `TestPrivateIDsAndSpacesLeakNothing` only.
- E007: not exercised beyond the automated tests above.
- Accessibility review on devices of the collapsible sections (screen-reader expanded state) and the favorite toggle.
