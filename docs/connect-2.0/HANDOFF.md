# Connect 2.0: handoff

**Branch:** `connect-2.0-handoff` · **Date:** 2026-12-17 · **State:** all ongoing work is committed; the final tests of T033, T048 and T050 were still running

Connect 2.0 adds chat, calls, meetings and collaboration to Schach Workspace (Go backend, React web, Expo mobile, LiveKit for media). The plan has 57 tasks in milestones M0 to M8, in `docs/connect-2.0/`.

| | Tasks |
|---|---|
| Merged into this branch | **38 of 57** |
| Ongoing (code exists, not merged) | **16** |
| Not started, or needs people | **3** (T035, T054, T057) |

What you see checked out is the merged, tested code. The ongoing work is packed in `docs/connect-2.0/handoff/unfinished-branches.bundle`, because mixing half-finished code in would break the build.

---

## 1. Start here

```bash
git clone --branch connect-2.0-handoff https://github.com/Schach-workplace/Schach_Workspace.git
cd Schach_Workspace
bash docs/connect-2.0/handoff/restore-unfinished.sh              # list the unfinished branches
bash docs/connect-2.0/handoff/restore-unfinished.sh --branches   # create them as c2/<task>
bash docs/connect-2.0/handoff/restore-unfinished.sh --worktree t044 ../c2-t044   # one task in its own folder
(cd frontend && npm ci) && (cd mobile && npm ci)
```

On Windows, run these in Git Bash. You need Docker, Node and Git.

Then read, in this order:
1. This file.
2. [AGENT_RULES.md](handoff/AGENT_RULES.md): working rules, shared registries, test commands. Paths starting with `D:/Schach_C2` are from the old computer; use your own folders.
3. [decisions/T002_ACCESS_AND_PRIVACY_POLICY.md](decisions/T002_ACCESS_AND_PRIVACY_POLICY.md): the product rules.
4. For the task you pick up: its brief, report and merge notes in [handoff/reports/](handoff/reports/).
5. [progress-ledger.md](handoff/progress-ledger.md): the full history of reviews and decisions. Search it by task number.

---

## 2. Completed and merged

"Merged" means built, reviewed and passing the automated tests. Checks on real phones, browsers and servers are listed as **Pending lab** in each evidence file and haven't been done.

| Milestone | Merged tasks |
|---|---|
| M0 Baseline | T001*, T002, T003*, T004* |
| M1 Foundation | T005, T006, T007, T008, T009, T010, T011, T012 |
| M2 Realtime | T013, T014, T015, T016, T017, T018 |
| M3 Chat | T019, T020, T021, T022, T023, T024, T025, T026, T027 |
| M4 Calls | T028, T029, T030, T031, T032, T034 |
| M5 Meetings | T036 |
| M6 Collaboration | T047 |
| M7 Work | T049 |
| M8 Release | T053*, T055 |

\* Documents and tools are merged, but steps that need people are open:
- **T001:** compare real builds with the source (T001.01); approve scope and release gates (T001.04).
- **T003:** list real devices and browsers (T003.01); record real usage numbers (T003.03).
- **T004:** try signed builds with LiveKit (T004.02); compare hosting costs (T004.03); approve the architecture decisions (T004.04).
- **T053:** run the load harness at target size on a real server.

T030 (Kotlin) and T031 (Swift) have never been compiled. No Android or iOS build tools were available.

---

## 3. Ongoing

Each row is a branch in the bundle.

| Task | Branch | Migration now | State | Next step |
|---|---|---|---|---|
| T033 Reconnect, move a call to another device | `c2/batch2b-integrate` | 88 | Approved. Combined with the merged calls code; focused tests pass; full tests running at handoff | Full tests, then merge first |
| T048 Files, whiteboard | `c2/batch4-integrate` | 89 | Approved. Combined with T050 and T033; full tests running at handoff | Full tests, merge after T033 |
| T050 Workflow automation | `c2/batch4-integrate` (source: `c2/t050`) | 90 | Approved, off by default | Same branch as T048 |
| T037 Meeting links, guests | `c2/batch3-integrate` | 89, becomes 91 | Approved alone. Combining it exposed 3 serious bugs; all fixed and passing on SQLite. The combined code needs a second review and hasn't run on PostgreSQL | Merge this branch's latest code into it, renumber, full tests, review, merge |
| T040 Meeting chat, hands, polls | `c2/batch3-integrate` | 90, becomes 92 | Same branch as T037 | Same |
| T038 Pre-join, lobby | `c2/batch3-integrate` | 91, becomes 93 | Same branch as T037 | Same |
| T039 Host controls | `c2/t039` | 92, becomes 94 | **Approved.** The last small fix was tested on SQLite only | PostgreSQL and full tests, then merge after T038 using `T039-MERGE-NOTES.md` |
| T041 Meeting layouts | `c2/t041` | none | Review fixes and the 50-person limit done, not re-reviewed. Web and mobile tests pass; backend tested on SQLite only | Full backend tests and PostgreSQL, re-review, merge. Load-test 50 people on a real server before customers rely on it |
| T042 Breakout rooms | `c2/t042` | 98 | Built on T039, its own tests pass on SQLite. **Never reviewed** | Merge the last T039 commits into it, full tests, first review. Main risk: the call ending while everyone is in breakout rooms |
| T043 Stage, webinar | `c2/t043` | 99 | Review fixes done, pass on SQLite, not re-reviewed. Audience limit is 39 for now | PostgreSQL run of `TestStageJoinStormLeavesConnectionsForOthers`, full tests, re-review |
| T044 Recording | `c2/t044` | 96 | Review fixes and owner decisions done, not re-reviewed. Privacy-critical. Off by default. Only part of the tests ran (SQLite) | PostgreSQL and full tests, careful re-review, merge after T039 (both define `meetingCanRecord`) |
| T045 Captions, transcript | `c2/t045` | 100 | Built, off by default; its own tests pass on SQLite. The flaky retention test was a test fault, now fixed. **Never reviewed**, and the PostgreSQL matrix has never passed | PostgreSQL and full tests, first review (its report names the 5 places to check), merge after T044 |
| T046 Meeting recap | `c2/t046` | 101 | Review fixes done, pass on SQLite, not re-reviewed. Says "transcript unavailable" until T045 is connected | Full tests (a shared check in `tasks.go` changed), the PostgreSQL race test, re-review, connect T045 |
| T051 Admin policy, retention | `c2/t051` | 102 | Review fixes done, not re-reviewed. Deletes customer data. The PostgreSQL hold test passes; the rest ran on SQLite | Full tests and matrix, careful re-review, connect the data of T037, T040, T044, T045, T048 and T050 |
| T052 External channels | `c2/t052` | 103 | Review fixes done, not re-reviewed. Off by default. The changed migration hasn't run on PostgreSQL, and five tests only run there | PostgreSQL first (including the deadlock test), full tests, re-review |
| T056 Staged rollout | `c2/t056` | 97 | Review fixes committed; full tests not run on them | Full tests, re-review |

**Code from interrupted work has not been reviewed.** Read the diff before you build on it.

---

## 4. Not started, or waiting for people

| Task | Waiting for |
|---|---|
| T035 Physical call tests | Real Android and iOS devices, signed builds, a real LiveKit and TURN server. Needs T030 to T034. |
| T054 Security, accessibility, device release | Everything else merged (T051, T052, T053) |
| T057 Phase 2 roadmap | The product owner's decision on the merged memo |
| Sign-offs | Security review (T050, T052 before enabling), OAuth review (T050 calendar), legal and compliance (T051), UAT and training (T056) |

---

## 5. Dependencies

### What to do, in order

```
 1. T033 reconnect ............ final tests, merge (migration 88)
 2. T048 + T050 ............... final tests, merge (89, 90)          needs 1
 3. T037 + T040 + T038 ........ second review, merge (91-93)        needs 1, 2
 4. T039 host controls ........ merge with its notes (94)             needs 3
      |
      +-- 5a. T041 layouts .... re-review, merge                      needs 4 (T035 for real media)
      +-- 5b. T042 breakouts .. first review, merge                   needs 4
      +-- 5c. T043 stage ...... re-review, merge                      needs 4 (and T034, merged)
      +-- 5d. T044 recording .. finish fixes, re-review, merge        needs 4
                 |
                 +-- 6. T045 captions ... first review, merge         needs 5d
                 |        +-- 7. T046 recap ... re-review, merge      needs 6
                 +-- 8. T051 policies ... re-review, merge            needs 3, 5d, 6 and T048, T050
                          +-- 9. T052 external channels               needs 8, 3 and T050
10. T056 rollout .............. re-review, merge                      independent; best last, its gate covers the rest
11. T054, final review of the whole branch, migration rehearsal       needs all
```

Steps 5a to 5d can run side by side. Only the merging must be one at a time.

### Dependencies in the plan

| Task | Depends on | Missing today |
|---|---|---|
| T033 | T028, T029, T030, T031 | nothing |
| T037 | T036, T018 | nothing |
| T038 | T036, T037, T032 | T037 |
| T040 | T038, T022 | T038 |
| T039 | T038 | T038 |
| T041 | T039, T040, T035 | all three |
| T042 | T039, T040 | both |
| T043 | T034, T039 | T039 |
| T044 | T039, T012, T002, T047 | T039 |
| T045 | T044, T018 | T044 |
| T046 | T045, T010 | T045 |
| T048 | T047, T019 | nothing |
| T050 | T049, T002 | nothing |
| T051 | T037, T044, T047, T049 | T037, T044 |
| T052 | T020, T037, T051 | T037, T051 |
| T054 | T051, T052, T053 | all (T053 needs its real run) |
| T056 | T055 | nothing |

Several tasks were started before their dependency was merged, using a small stand-in. The merge notes say what to swap.

### Migration numbers

This branch ends at **87**. Numbers must stay unbroken, so renumber when you merge, in both `backend/migrations` and `encore/api/migrations` (byte-identical), plus the tests, comments and evidence that name the number. Register every `NOT VALID` constraint in `backend/migrations/online.go`.

### Traps when merging
The full list per task is in [REVIEW-MERGE-NOTES.md](handoff/reports/REVIEW-MERGE-NOTES.md). The most important:
- **T039:** follow `T039-MERGE-NOTES.md`. Keep T043's `callGrantSources` as the only token check, and keep calling `meetingSeen` in the gateways, or every host counts as away after 2 minutes.
- **T044 and T045:** guests must not be recorded or captioned until guest consent exists.
- **T043:** the 50-person limit must skip stages, which have their own audience limit. T033's handoff must use `callGrantSources`.
- **T050 and T052:** a guest's message must never start a workflow (`matchTrigger`). T050's `writeTenantFeature` must call T052's `tenantFeatureApproved`, or an admin can enable external channels without the operator.
- **T052:** huddle, recording and caption notices are posted as messages and must be hidden from guests.
- **T051:** remove the separate retention jobs of T040, T044 and T045; they ignore holds.
- **T056:** in production every company stays on the older realtime until an operator adds it to the list.

---

## 6. Product owner decisions

| Topic | Decision |
|---|---|
| Channel history | An admin sets it per channel |
| Guests | Meetings only, through the lobby. T052 is the one exception, off by default |
| Meeting links | Expiry and use limits block only new joins; guests get 15 minutes after the end |
| Recording and captions | Consent from everyone, kept 90 days. The host **and company admins** may start and play them; admin access is logged |
| Consent withdrawn | Keep the part before it only if the system can prove where it ends; otherwise delete everything. The code deletes everything for now: set `RECORDING_KEEP_PART_BEFORE_WITHDRAWAL=true` only after checking the cut on a real recorder |
| Absent host | After 2 minutes a co-host takes over, or an admin in the call if no co-host is there |
| Call size | 50 people (the plan and tests were for 25; 50 needs a real load test). Stage audiences: 100 planned, limited to 39 in the code until a larger load run passes |
| Captions and recap | Self-hosted Whisper and local Ollama only; a person approves every recap |
| Meeting chat | Follows its channel's retention |
| Whiteboards | Every current member sees all boards; exports and files follow the history rule |
| Guest files (T052) | Posted files are kept, unposted ones deleted |
| T050, T052 | Built, switched off by default for every company |

Defaults chosen during development that the owner may still change: whiteboards never expire; workflow history is kept 90 days; people are pseudonymised in audit exports of private rooms; guest links are managed by the organizer or current host; the kill switch of T056 doesn't stop workflow automation.

**Open questions for the product owner**
- T044, T045: may company admins also play recordings and read transcripts of one-to-one calls? They can in the current code; the decision said "any meeting".
- T052: may a message written offline be sent without asking, if the channel was shared with outsiders in the meantime?
- T042: breakout rooms close after 5 minutes without a host or co-host. This was the developer's choice.
- T037, T040: someone the host turned away can read the meeting chat after the meeting, if the channel's history rule allows it.
- T057: the phase 2 roadmap memo.

---

## 7. Running and testing

**Run it locally:** see the repository `README.md`; `go run ./cmd/server --demo` in `backend` seeds fictional accounts. Calls need LiveKit (`deploy/compose.livekit.yaml`); uploads need media storage and ClamAV.

| What | Command |
|---|---|
| Backend (Docker, from the repository root) | `docker run --rm -v "$PWD:/src" -w /src/backend golang:1.26 sh -c 'go vet ./... && go test -short -count=1 -timeout 60m ./...'` |
| Permission matrix (skipped by `-short`) | `go test -count=1 -timeout 60m ./platform -run '^TestRevocationMatrix$'` |
| PostgreSQL | same tests with `TEST_DATABASE_URL` pointing at your own `postgres:18` container |
| Web | `cd frontend && npx tsc --noEmit -p . && npx vitest run --maxWorkers=2` |
| Mobile | `cd mobile && npx tsc --noEmit && npx vitest run --maxWorkers=2` |

**Before each merge:** vet and `-short`, the matrix on SQLite and PostgreSQL, the upgrade runner (`TestNativeVersionedUpgradeRunner`) on PostgreSQL, the new migration up/down/up, web and mobile.

**Known test noise**
- `TestIntelligenceVoiceBoundsAndCleanup` always fails in the plain `golang` image because ffmpeg is missing.
- Only under heavy load: `TestRealtimeFallbackReplicaKeepsWakingRedisPeers`, `TestReportRuntimeWiderInvalidation`, web `ui.test.tsx`, mobile `client.test.ts` (multipart).

**After all migrations are merged:** run `scripts/connect2/migration-rehearsal.sh` again and update the table in `runbooks/MIGRATION_RESTORE_ROLLBACK.md`.

---

## 8. How the work was done

One branch per task, then: build with tests first, independent review, fixes, re-review, combine, full tests, merge with `--no-ff`, mark the milestone file and write the evidence. Reviews of the combined code found serious bugs that single-task tests had missed, so don't skip them.

After each merge, set the task in `docs/connect-2.0/milestones/M*.md` to "Code complete — lab evidence pending".

**This repository is public.** Never commit passwords, keys, certificates or customer data. The notes here describe weaknesses in code that isn't released yet; fix those before any release.
