# Cross-platform capability matrix

[Home](README.md) · [Extended parity](06_EXTENDED_PARITY.md)

Target scope, not currently implemented or passed. “Full core” means common supported workflows, not identical OS UI, and requires physical-device evidence where relevant. Conditional follow-on work is not a promise of full vendor parity.

| Inspiration | Capability | Current baseline | Tasks | Milestone | Web target | Android target | iOS target | Limit / policy |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Slack | DM/group/text channels, threads, reactions, pins, saved messages | Existing plus gaps | [T009](milestones/M1.md#t009), [T011](milestones/M1.md#t011), [T019](milestones/M3.md#t019), [T021](milestones/M3.md#t021), [T022](milestones/M3.md#t022) | M1–M3 | Full core | Full core | Full core | Existing policy and history fences |
| Slack | Search, advanced filters, channel discovery | Partial | [T023](milestones/M3.md#t023) | M3 | Full | Full | Full | Scope before limit, stale index denied |
| Slack | Huddles, channel notes and audio/video | Partial calls | [T028](milestones/M4.md#t028), [T032](milestones/M4.md#t032), [T034](milestones/M4.md#t034) | M4 | Full foreground | Full | Full | OS restrictions and real media gate |
| Slack | Scheduled messages, reminders, safe forwarding | Partial | [T027](milestones/M3.md#t027) | M3 | Full | Full | Full | Explicit source/destination preview |
| Slack | Canvas, lists, workflows | Existing structured/work tools; missing canvas | [T048](milestones/M6.md#t048), [T049](milestones/M7.md#t049), [T050](milestones/M7.md#t050) | M6–M7 | Edit/view | Edit/view | Edit/view | Use current tasks not duplicate engine |
| Teams | Project/department spaces, private/shared channels | Missing team hierarchy | [T019](milestones/M3.md#t019), [T020](milestones/M3.md#t020), [T052](milestones/M7.md#t052) | M3/M7 | Full | Full | Full | External scope only after approval |
| Teams | Calendar, recurring meetings, RSVP and reminders | Structured event only | [T036](milestones/M5.md#t036) | M5 | Full | Full | Full | ICS first, connectors conditional |
| Teams | Enterprise files and approval workflows | Partial | [T047](milestones/M6.md#t047), [T048](milestones/M6.md#t048), [T049](milestones/M7.md#t049) | M6–M7 | Full | Full | Full | Separate business and document ACL |
| Teams | Guest identity, organization policies, audit, retention | Partial internal controls | [T037](milestones/M5.md#t037), [T051](milestones/M7.md#t051), [T052](milestones/M7.md#t052) | M5–M7 | Full | Full | Full | Least privilege guest and legal review |
| Discord | Persistent voice rooms, channel categories | Missing | [T019](milestones/M3.md#t019), [T034](milestones/M4.md#t034) | M3–M4 | Joinable | Joinable | Joinable | Definition survives empty media |
| Discord | Presence, typing, role overrides, forums, tags | Missing/partial | [T020](milestones/M3.md#t020), [T022](milestones/M3.md#t022), [T025](milestones/M3.md#t025) | M3 | Full | Full | Full | TTL and deny precedence |
| Discord | Stage, speaker/listener, moderated live stream | Missing | [T043](milestones/M6.md#t043) | M6 | Full | Full | Full | Capped stage; external streaming later |
| Discord | Push-to-talk and live screen share | Partial | [T032](milestones/M4.md#t032), [T034](milestones/M4.md#t034) | M4 | Capability-based | Capability-based | Capability-based | No background capture without consent |
| Zoom | Instant/scheduled meetings, meeting links, lobby, roles | Missing/partial | [T036](milestones/M5.md#t036), [T037](milestones/M5.md#t037), [T038](milestones/M5.md#t038), [T039](milestones/M5.md#t039) | M5 | Full | Full | Full | Atomic cap and guest grant |
| Zoom | Screen sharing, camera controls, device switching | Partial; iOS publish absent | [T029](milestones/M4.md#t029), [T032](milestones/M4.md#t032), [T033](milestones/M4.md#t033) | M4 | Supported browsers | Native consent | Native extension/compatibility | Mobile browser limitations documented |
| Zoom | Gallery, active speaker, pin, quality, hand raise, meeting chat | Partial | [T040](milestones/M5.md#t040), [T041](milestones/M5.md#t041) | M5 | Full | Full | Full | Actual media and performance gate |
| Zoom | Breakout rooms and participant moderation | Missing | [T039](milestones/M5.md#t039), [T042](milestones/M6.md#t042) | M5–M6 | Full | Full | Full | Host management UX adaptation |
| Zoom | Recording, transcript, captions, AI recap | Missing; selected assistance exists | [T044](milestones/M6.md#t044), [T045](milestones/M6.md#t045), [T046](milestones/M6.md#t046) | M6 | Full | Full | Full | Consent, retention and policy |
| Zoom | Webinars, Q&A, polls and whiteboard | Poll exists | [T040](milestones/M5.md#t040), [T043](milestones/M6.md#t043), [T048](milestones/M6.md#t048) | M5–M6 | Full core | Full core | Full core | Stage load benchmark; lightweight board |
| All four | Offline recovery, device sync, notification routing | Partial | [T015](milestones/M2.md#t015), [T016](milestones/M2.md#t016), [T017](milestones/M2.md#t017), [T024](milestones/M3.md#t024), [T026](milestones/M3.md#t026) | M2–M3 | Policy based | Native queue | Native queue | OS background work best effort |
| All four | Native locked phone ringing | Partial | [T028](milestones/M4.md#t028), [T030](milestones/M4.md#t030), [T031](milestones/M4.md#t031) | M4 | In-app/notification reopen | Telecom bridge | CallKit/PushKit | OS force-stop and permission restrictions |
| Schach | Message to task/intake/expense; source lineage; attention and goals | Existing | [T010](milestones/M1.md#t010), [T046](milestones/M6.md#t046), [T049](milestones/M7.md#t049) | M1/M6/M7 | Regression | Regression | Regression | Do not broaden business rights |
| Extended parity | PSTN/SIP, external RTMP, advanced webinar, multi-share, remote control, federation, DLP/eDiscovery, strict E2EE, native desktop | Unverified/not in core scope | [T057](milestones/M8.md#t057) | Follow-on ADR | Conditional | Conditional | Conditional | Separate budget, privacy, policy and capacity decision; not claimed complete |
