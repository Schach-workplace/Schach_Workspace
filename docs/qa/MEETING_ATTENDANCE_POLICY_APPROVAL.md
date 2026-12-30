# Historical attendance approval form

**Decision pending.** Candidate `7ee577cc67a88e41444bf8af29969ab761a2749e` on `fix/meeting-admission`. This is a design for review. No attendance ledger, historical export, additional collection or retention period has been enabled.

## Decisions the owner must sign

Complete each line with the named owner, decision, date and approval reference. An empty line keeps implementation blocked.

| Decision | Options requiring explicit agreement | Owner and decision |
| --- | --- | --- |
| Purpose and notice | Which business purpose permits attendance tracking? What notice or consent must members, external guests and minors receive? Which countries and contractual rules apply? | Privacy and business owner ___ |
| Identity | Required participant attributes, guest aliases or pseudonyms, shared devices, multi-device joins and corrections. Decide whether attendance can affect payroll or HR decisions. | Product and HR ___ |
| Read access | Own records, meeting organizer, delegated co-host, department lead, HR or auditor. Specify main-room and breakout visibility, authorization after transfer, departed employees and historical role changes. | Tenant owner ___ |
| Export | Separate permission, columns, recipients, watermark, audit trail, download expiry and revocation. Decide whether guest names and participant-level detail are permissible. | Information security ___ |
| Retention | Duration and start event for raw callbacks, intervals, summaries, exports and backups. Decide tenant overrides, legal holds, unscheduled rooms and regional storage. | Legal and privacy ___ |
| Deletion | Deadlines and approvers for subject requests, tenant removal, backup expiry, irreversible anonymization, replay after deletion and proof of purge. | Data owner and operations ___ |
| Accuracy | Provider evidence required for reconciliation, late-event window, clock tolerance, open intervals, corrections, disputes and permitted uses of incomplete records. | Product and operations ___ |

## Proposed processing after approval

1. Resolve verified provider events to the tenant, meeting, occurrence, room and participant connection using server-issued mappings. Reject ambiguous or cross-tenant matches. Authenticate callbacks, deduplicate provider event IDs and handle delayed or reordered delivery. A display name is never an identity key.
2. Open an interval at provider-confirmed connection and close it on confirmed disconnect for that participant connection. Keep UTC event time and observation time distinct. An invitation, a successful redemption, host approval, a token or a lobby refresh alone contributes zero confirmed time. Show **Approved, never connected** only with complete evidence. Use **Connection unknown** for incomplete evidence.
3. Track reconnects as separate intervals. Calculate actual duration from the union of confirmed intervals for the person within the occurrence. Exclude disconnected gaps. Retain separate main-room and breakout totals. Union simultaneous devices and overlapping rooms once for the meeting total. For example, 10:00–10:12 in the main room and 10:10–10:20 in a breakout give 20 confirmed minutes. A second join from 10:25–10:30 brings the total to 25.
4. Mark missing edges, unmatched leaves, conflicting clocks or incomplete provider delivery as **Unknown** or **Approximate** with a reason and evidence source. Display confirmed duration separately. Never fill a missing leave with the scheduled end. Apply corrections as audited, repeatable reconciliation.
5. Scope every write, lookup, aggregate, export and deletion by tenant. Enforce current role checks on server reads and downloads. Separate view and export rights. Minimize stored data and avoid media, access links, tokens, session proofs and callback bodies in QA evidence. Test stale permissions, cross-company access and exports after revocation.
6. After policy approval, design the numbered migration, idempotent ingestion, reconciliation tests and purge jobs together. Exercise provider replay, reconnect, breakout transfers, missing events, export authorization, deletion, backup restore and legal holds in a disposable tenant. Require privacy sign-off before data collection.

**Approval record** — Policy version ___ · purpose ___ · effective date ___ · approvers ___ · unresolved exceptions ___ · review date ___

Cross-reference the [manual checklist](MEETING_MANUAL_QA_CHECKLIST.md) and [release decision](MEETING_FINAL_PERFORMANCE_CLOSURE.md). A waiting-room result is evidence of an access decision only.
