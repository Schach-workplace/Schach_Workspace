# T042 evidence: breakout rooms

Scope: T042.01 (breakout sets, rooms, assignments, generations), T042.02 (moves with grant fencing), T042.03 (announcements and countdown), T042.04 (closing and safe return). QA-042-01, QA-042-02 and the automated parts of E021. Base `94fc162` (T039 head, branch `c2/t039`), branch `c2/t042`. Acceptance: "correct audio isolation and return to main".

**What this does not prove.** The call provider in every test is a fake that keeps people per room and passes a text marker to the others in the same room. No real LiveKit room, real audio, browser across networks or physical device was used. Real audio isolation is **pending lab**; see the last section.

## Model (migration 98)

| Table | One row per | Holds |
| --- | --- | --- |
| `connect_breakout_sets` | meeting occurrence | state (`planned`, `open`, `closed`), call, `generation` (counts openings), `closes_at` (server deadline), why and by whom it closed |
| `connect_breakout_rooms` | room | name, position, `media_room`: the provider room, new at every opening |
| `connect_breakout_assignments` | person and occurrence (primary key) | the person's one place: `in_room` in `room_id`, or the main room; its own `generation`, which grows with every change; the room membership epoch it was given under |
| `connect_breakout_grants` | media grant | person, room, provider room, both generations, device and session; a partial unique index allows one active grant per person and occurrence |
| `connect_breakout_announcements` | announcement | text, author, opening |

`communication_call_grants` and `connect_meeting_guest_grants` gain `breakouts boolean NOT NULL DEFAULT false`: whether the client that asked can follow its person into a room.

All new CHECKs are on new, empty tables, so they are validated at creation. No constraint is added to an existing table, so there is nothing to register as `NOT VALID` in `online.go`.

## Who may do what

| Action | Host | Co-host | Participant | Guest | Outsider |
| --- | --- | --- | --- | --- | --- |
| Plan, assign, open, announce, countdown, close | yes | yes | 403 `moderator_only` | no route (401) | 404 |
| Move someone | yes | yes, not the host (`target_is_host`) | 403 | 401 | 404 |
| Return to the main room | own place | own place | own place | no: guests go only where a host sends them | 404 |
| Grant for a breakout room | only the room the server has them in | same | same | same, and only while a member is in that room | 404 |
| See rooms and people | all | all | own room only | own room only | 404 |

Authority is T039's (`meetingRoleOf`). Every action writes a `connect_meeting_breakout*` audit row (planned, assigned, opened, moved, joined, returned, announced, countdown started or cancelled, closed); one that changes nothing writes none. The announcement's text is not copied into the audit trail.

## Moving with a grant fence (T042.02)

1. The move runs under the meeting's room row lock. One commit writes the new place under a new generation, ends every grant of the old place (main or breakout) and queues the provider removals.
2. From that commit on, the old grant is refused at the transport (checked every second) and no grant for the old place is issued.
3. A grant for the new place is issued only once the provider has confirmed the removal of a connection the person really had. Until then the answer is `409 breakout_moving` and the client asks again after a second. If the provider cannot be reached, the person waits: the fence fails closed.

So a person never holds two usable grants, and never gets the second room while the provider still has them in the first.

Refusals: not assigned or another room `403 breakout_not_assigned`; an older assignment generation `409 breakout_stale`; rooms closed or past their deadline `409 breakouts_closed`; main room while assigned `409 breakout_assigned`. Removed people, guests still waiting in the lobby and people outside the conversation cannot be assigned (`404 participant_not_found`), get no grant, and lose an existing one in the commit that removed them. Someone who leaves the conversation and returns has to be assigned again.

## Guests

A guest is never alone in a room: opening or moving needs a member in the same room (`422 breakout_guest_alone`), a grant needs a member actually present there (`409 meeting_host_absent`), and a guest left without a member for two minutes goes back to the main room. This is the product owner's T037 rule applied to breakout rooms.

## Announcements and countdown (T042.03)

Announcements (at most 500 characters, retry-safe, 100 per opening) go to the main room and every breakout room: members get a `moderation` frame and read the text in the breakout view; guests get it with their three-second session poll. The countdown is a server deadline. Past it nobody gets in, even before the closing job has run. Clients show it on the server's clock. A host can cancel it, or open the rooms for a fixed time.

## Closing and return (T042.04)

`closeBreakoutsLocked` is the one way to close, whoever triggers it: every breakout grant ends, every place becomes the main room, provider removals and room deletions are queued, all in one commit. Closing again changes nothing.

| Trigger | Done by |
| --- | --- |
| Host or co-host closes | request |
| Countdown or timed opening ends | job, or the first request after it |
| Call ends, host ends the meeting for all | the same commit that ends it |
| Meeting or occurrence cancelled, call ended some other way | job |
| No host or co-host in any room for 5 minutes (crashed host) | job, after asking the provider |

The job (`RunMeetingBreakouts`, every second, in the communication worker) keeps all its state in the database, so a restart or a second replica continues where it stopped. An unanswered provider query changes nothing. While everyone is in breakout rooms the empty main room does not end the call.

## Clients

- **Web:** the call screen reads its place (on a frame, and every 5 seconds) and reconnects when it changed. The microphone and camera stay as they were: a move never unmutes anyone. Hosts plan, open, move, announce and close from the call or from "People & controls" in the calendar. The guest page follows the same way.
- **Mobile:** the same in the active call, with the host controls in a sheet.
- **Older apps** never say they can follow, so they are never moved: they stay in the main room and keep working, and the host sees that. A person who joins from an older app while assigned is put in the main room, and only there.
- An ordinary call asks for one extra thing, whether it belongs to a meeting (404), and then joins exactly as before.

## Revocation matrix

New member columns: `breakout_read` (equals `meeting_read`), `breakout_manage` (equals `meeting_moderate`), `breakout_grant` (equals `call_grant`; a deny also requires the provider removal), `breakout_token` (equals `call_join`, except after a new room membership or an archive, which empty the rooms). Denies must be a real 401, 403, 404 or 409. The cross-tenant column probes all breakout routes under both company paths, including another tenant's transport with a valid grant. New guest column: `guest_breakout`.

## Test results

RESULTS_PLACEHOLDER

## QA and E2E mapping (automated parts)

| Item | Test |
| --- | --- |
| QA-042-01, E021 steps 1-3, 5, 6 | `TestBreakoutRoomsIsolateAndReturn` (two rooms, markers heard only in the own room, everyone back in main, roster), `TestBreakoutAnnouncementsAndCountdown` |
| QA-042-02, E021 step 4 | `TestBreakoutRoomsIsolateAndReturn` (unassigned person and wrong room refused, grant useless on other transports), `TestBreakoutGenerationsFenceOldPlaces` (old grant after a transfer), `TestBreakoutAuthorityAndDenials` |
| Guests | `TestBreakoutGuests` |
| Older apps | `TestBreakoutOlderClientsStayInMain` |
| Return after a disconnect, crashed host, call or meeting end | `TestBreakoutCloseIsDurable`, `TestBreakoutCrashedHostAndDisconnects`, `TestBreakoutRoomsKeepTheCallAlive` |
| Concurrent moves, returns and joins | `TestBreakoutConcurrentMovesKeepOnePlace` |
| Mute follows the person | `TestBreakoutModerationFollowsThePerson` |

E021 asks for a host and six attendees; the automated run uses a host, three members and, separately, a guest.

## Residual risks

- Built before T028 (final), T038 and T040 merged. The functions to rewire are in the first section of `meeting_breakout_access.go`; the contracts are in the task report.
- A move costs a short gap in the call: removal at the provider, then a new connection, with up to a second between attempts.
- While the provider is unreachable a moved person is in neither room.
- Room names are shown to the people in the room, guests included.

## Pending lab items (not run, not claimed)

- Real LiveKit: audio markers in two breakout rooms and the main room, with nothing heard across rooms, before, during and after a move.
- Real LiveKit: `RemoveParticipant` and `DeleteRoom` end live media within the expected time; measured gap of a move.
- Web, iOS and Android devices in one meeting with a guest, including an older mobile build that stays in the main room.
- Host device killed during open rooms; everyone returns.
