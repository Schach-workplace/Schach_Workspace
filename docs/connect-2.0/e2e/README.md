# End-to-end testing catalog

[Home](../README.md) · [QA strategy](../05_TEST_STRATEGY.md)

30 journey specifications, all Not run. Each milestone file contains detailed ordered steps, expected assertions, evidence and the original Gherkin in fenced text. These are specifications, not executable automation until step definitions are bound. Early-stage scenarios with later dependencies are explicitly scheduled for repeat verification.

| Scenario | Milestone | Title | Priority | Related tasks |
| --- | --- | --- | --- | --- |
| [E001](M1.md#e001) | M1 | Secure service smoke | P0 | [T005](../milestones/M1.md#t005), [T006](../milestones/M1.md#t006), [T012](../milestones/M1.md#t012) |
| [E002](M1.md#e002) | M1 | Incoming web ring while elsewhere | P1 | [T008](../milestones/M1.md#t008), [T007](../milestones/M1.md#t007) |
| [E003](M1.md#e003) | M1 | Large room and thread regression | P1 | [T009](../milestones/M1.md#t009), [T010](../milestones/M1.md#t010), [T011](../milestones/M1.md#t011) |
| [E004](M2.md#e004) | M2 | Commit lost response and three-device convergence | P0 | [T013](../milestones/M2.md#t013), [T014](../milestones/M2.md#t014), [T015](../milestones/M2.md#t015), [T016](../milestones/M2.md#t016), [T017](../milestones/M2.md#t017) |
| [E005](M2.md#e005) | M2 | Gateway restart and access epoch | P0 | [T015](../milestones/M2.md#t015), [T016](../milestones/M2.md#t016), [T018](../milestones/M2.md#t018) |
| [E006](M2.md#e006) | M2 | Broker failure and outbox recovery | P0 | [T014](../milestones/M2.md#t014), [T015](../milestones/M2.md#t015), [T053](../milestones/M8.md#t053) |
| [E007](M3.md#e007) | M3 | Project space membership and forum | P1 | [T019](../milestones/M3.md#t019), [T020](../milestones/M3.md#t020), [T022](../milestones/M3.md#t022) |
| [E008](M3.md#e008) | M3 | Rich message and search lifecycle | P1 | [T021](../milestones/M3.md#t021), [T023](../milestones/M3.md#t023), [T027](../milestones/M3.md#t027) |
| [E009](M3.md#e009) | M3 | Offline send survives restart then revoked | P0 | [T024](../milestones/M3.md#t024), [T016](../milestones/M2.md#t016), [T018](../milestones/M2.md#t018) |
| [E010](M3.md#e010) | M3 | Presence, DND and notification policy | P1 | [T025](../milestones/M3.md#t025), [T026](../milestones/M3.md#t026), [T017](../milestones/M2.md#t017) |
| [E011](M3.md#e011) | M3 | Schedule/cancel/race | P1 | [T027](../milestones/M3.md#t027), [T018](../milestones/M2.md#t018) |
| [E012](M4.md#e012) | M4 | Audio and video nine-direction matrix | P0 | [T028](../milestones/M4.md#t028), [T029](../milestones/M4.md#t029), [T030](../milestones/M4.md#t030), [T031](../milestones/M4.md#t031), [T035](../milestones/M4.md#t035) |
| [E013](M4.md#e013) | M4 | Locked phone and answer elsewhere | P0 | [T028](../milestones/M4.md#t028), [T030](../milestones/M4.md#t030), [T031](../milestones/M4.md#t031), [T033](../milestones/M4.md#t033) |
| [E014](M4.md#e014) | M4 | Restricted network and handoff | P0 | [T029](../milestones/M4.md#t029), [T033](../milestones/M4.md#t033) |
| [E015](M4.md#e015) | M4 | Last-leave and stale provider webhook | P0 | [T028](../milestones/M4.md#t028), [T007](../milestones/M1.md#t007), [T035](../milestones/M4.md#t035) |
| [E016](M4.md#e016) | M4 | Screen sharing and audio devices | P1 | [T032](../milestones/M4.md#t032), [T029](../milestones/M4.md#t029) |
| [E017](M4.md#e017) | M4 | Joinable huddle and voice channel | P1 | [T034](../milestones/M4.md#t034), [T019](../milestones/M3.md#t019) |
| [E018](M5.md#e018) | M5 | Recurring meeting and calendar update | P1 | [T036](../milestones/M5.md#t036), [T038](../milestones/M5.md#t038) |
| [E019](M5.md#e019) | M5 | Supplier guest lobby and meeting lock | P0 | [T037](../milestones/M5.md#t037), [T038](../milestones/M5.md#t038), [T039](../milestones/M5.md#t039) |
| [E020](M5.md#e020) | M5 | 25 participant conference | P1 | [T039](../milestones/M5.md#t039), [T040](../milestones/M5.md#t040), [T041](../milestones/M5.md#t041) |
| [E021](M6.md#e021) | M6 | Breakout isolation and return | P1 | [T042](../milestones/M6.md#t042), [T039](../milestones/M5.md#t039) |
| [E022](M6.md#e022) | M6 | Town hall stage | P1 | [T043](../milestones/M6.md#t043), [T034](../milestones/M4.md#t034) |
| [E023](M6.md#e023) | M6 | Recording consent, playback and retention | P0 | [T044](../milestones/M6.md#t044), [T045](../milestones/M6.md#t045), [T051](../milestones/M7.md#t051) |
| [E024](M6.md#e024) | M6 | Transcript to reviewed task | P1 | [T045](../milestones/M6.md#t045), [T046](../milestones/M6.md#t046), [T049](../milestones/M7.md#t049) |
| [E025](M6.md#e025) | M6 | Resumable upload and access revoke | P0 | [T047](../milestones/M6.md#t047), [T012](../milestones/M1.md#t012), [T018](../milestones/M2.md#t018) |
| [E026](M7.md#e026) | M7 | Existing Workspace work conversion regression | P0 | [T049](../milestones/M7.md#t049), [T010](../milestones/M1.md#t010), [T018](../milestones/M2.md#t018) |
| [E027](M7.md#e027) | M7 | Shared knowledge and vendor scoped integration | P1 | [T048](../milestones/M6.md#t048), [T050](../milestones/M7.md#t050), [T051](../milestones/M7.md#t051), [T052](../milestones/M7.md#t052) |
| [E028](M8.md#e028) | M8 | Upgrade and rollback mixed client builds | P0 | [T053](../milestones/M8.md#t053), [T055](../milestones/M8.md#t055), [T056](../milestones/M8.md#t056) |
| [E029](M8.md#e029) | M8 | Load, network impairment and 8h soak | P0 | [T053](../milestones/M8.md#t053), [T054](../milestones/M8.md#t054) |
| [E030](M8.md#e030) | M8 | Accessibility and final release canary | P0 | [T054](../milestones/M8.md#t054), [T056](../milestones/M8.md#t056) |
