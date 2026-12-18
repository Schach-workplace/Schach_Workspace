# T057 — Phase 2 roadmap decision memo

[Home](../README.md) · [M8](../milestones/M8.md#t057) · [Extended parity](../06_EXTENDED_PARITY.md)

**Audience:** product owner. **Date:** 16 December 2026. **Status:** Draft for decision.

**Every recommendation below is "Proposed — pending product owner decision". Nothing in this memo is decided.** Sizes are rough T-shirt sizes (S about 1–2 engineer-weeks, M 3–6, L 7–12, XL more than 12), not estimates or commitments. No demand, cost or provider data was gathered for this memo; where evidence is missing it is listed as "needed".

## Decisions already made that constrain phase 2

From [T002](T002_ACCESS_AND_PRIVACY_POLICY.md):

- Recording and captions are off by default, started only by host or admin, with consent from every participant, and kept 90 days unless an admin places a hold.
- Captions and transcripts use self-hosted Whisper. Recaps use self-hosted Ollama, with a human preview before posting. Cloud speech and cloud LLMs are not approved.
- Search is server-side, and access to history follows room membership.
- Guests join scheduled meetings only, through a host-approved lobby, with no access to anything else.
- The calendar connector (T050) and external shared channels (T052) are built but ship switched off behind tenant flags, pending security review (and OAuth review for the calendar).

## 1. SIP/PSTN and calendar federation demand (T057.01)

**What it is.** SIP/PSTN lets people dial into or out of a meeting by phone or from room systems (plan item X10). Calendar federation here means going beyond the T050 connector: two-way sync and free/busy across companies or providers.

| Option | Description |
|---|---|
| A | Do nothing in phase 2. Keep T050 (flagged off) as the only calendar integration. No phone access. |
| B | Dial-in only, through a hosted SIP trunk provider and the LiveKit SIP bridge. Meeting PIN, no dial-out. |
| C | Dial-in and dial-out, plus room-system SIP interop. |
| D (calendar) | Extend T050 to a second provider and cross-company free/busy. |

**Risks, costs, dependencies**
- Recurring per-minute provider cost, in addition to engineering. Phone participants cannot give the recording consent that T002.03 requires, so a phone leg would need a spoken consent step or exclusion from recorded meetings. Phone audio also goes to the server, so it ties into the Whisper caption path.
- Telecom compliance depends on the target jurisdictions (India and others) and needs a legal review. Toll fraud and abuse need rate limits and billing caps.
- Depends on T056 (general availability), the proven LiveKit/TURN setup, and a provider contract. Dial-out also needs verified caller authorization.
- Calendar: depends on T050 clearing the security and OAuth reviews. Cross-company free/busy touches the "no cross-company rooms" and guest rules, so it needs its own policy decision.

**Recommendation (Proposed — pending product owner decision).** Do not build SIP/PSTN until demand is shown. If it is shown, start with B, and keep dial-out and room systems for later. For calendar, finish and enable T050 first, and defer D.

**Evidence needed.** Count of customers or pilot users who ask for phone dial-in, and for which countries. Share of meeting attendees who cannot install the app. Provider quotes and per-minute cost per meeting-hour. Legal opinion on telephony rules. Number of requests for non-primary calendar providers.

**Size.** SIP dial-in B: L. Dial-out and room systems C: additional L. Calendar D: M per provider.

## 2. Remote control, advanced webinar and multi-share safety (T057.02)

**What it is.** Three X02/X04 items: a presenter lets another participant control their screen; webinars with registration, Q&A and external streaming; and several people sharing at once, with annotation.

| Item | Options |
|---|---|
| Multi-share | A: one share at a time (the current safe default). B: several simultaneous shares with a "pin active share" choice and synchronized annotation. |
| Remote control | A: not offered. B: desktop-only, per-session consent, instant stop, no background control. |
| Webinar | A: not offered; large meetings stay ordinary meetings. B: registration, attendee role (listen only) and moderated Q&A. C: B plus streaming out over RTMP. |

**Risks, costs, dependencies**
- Remote control is the highest-risk item in this memo. It lets one person act on another's machine. It needs its own threat model, an OS-level permission, and likely a desktop client (see section 4), because browsers and mobile cannot offer it safely. Abuse here would be a security incident.
- Multi-share multiplies video bandwidth and egress load, and needs load testing. It also raises a recording question: which shares appear in the composite, and do all sharers' consent states still hold.
- Webinar attendees are a new principal type. This must not weaken the guest rules in T002.02 or the consent rules in T002.03. RTMP streaming sends content off company infrastructure, so it needs an approved destination list, secret storage, and a clear on-air indicator. Audience size and egress cost need a benchmark first.
- Depends on the M5/M6 meeting and recording work being stable in production.

**Recommendation (Proposed — pending product owner decision).** Multi-share B first (lowest risk, most value). Webinar B (registration, listen-only, Q&A) only if there is demand. Defer RTMP streaming. Do not build remote control until a desktop client exists and a threat model is signed off by security.

**Evidence needed.** Support tickets or requests per feature. Typical meeting and webinar audience sizes. Load-test results for two or three simultaneous shares. Security threat model for remote control. Decision on whether RTMP destinations may ever leave company infrastructure.

**Size.** Multi-share with annotation: M. Webinar B: L. Webinar RTMP: M on top. Remote control: L, plus the desktop dependency, plus a security review.

## 3. E2EE vs recording/search, DLP/eDiscovery (T057.03)

**The trade-off.** Strict end-to-end encryption means the server cannot read content. Several features already decided depend on the server reading it. They cannot coexist in the same room.

| Decided feature | Why strict E2EE breaks it |
|---|---|
| Host-only recording with consent, kept 90 days | Recording composites media on the server. With E2EE the server sees only ciphertext, so it could not record at all. A client-side recorder is a different product. |
| Self-hosted Whisper captions | Whisper runs on the server and needs the audio. E2EE would force transcription onto each device, with a worse and slower result. |
| Local Ollama recaps | They read the server-held transcript. No transcript, no recap. |
| Server-side search | The server indexes message text. With E2EE it cannot, so search would have to be local to each device and limited to what that device holds. |
| Admin retention holds, DLP, eDiscovery | These need the company to read and export content. E2EE removes that ability by design. |

So the choice is between two promises: "the company can recover, search and hold content" (today's design), or "even the company cannot read it" (E2EE). Ordinary TLS in transit and encryption at rest are not E2EE and should not be described as such.

| Option | Description |
|---|---|
| A | Stay with server-side encryption, no E2EE. Keep all decided features. |
| B | Optional strict E2EE for selected meetings or rooms only (plan item X09). In those rooms recording, captions, recap and search are off, and the UI says so. |
| C | E2EE as the default everywhere. Not compatible with the decisions above. |
| DLP/eDiscovery 1 | None in phase 2. The existing audit log and 90-day retention with admin hold stay. |
| DLP/eDiscovery 2 | Legal holds, export by an authorized admin with a stated purpose and audit, plus content classification and redaction (X08). |

**Risks, costs, dependencies**
- B needs a threat model, a key-management design (multi-device keys, recovery, member removal), and an independent security review. Getting it wrong is worse than not offering it. A room that looks E2EE but is not would be misleading, so the room must clearly show its mode.
- DLP and eDiscovery need legal input on holds, separation of duties (a compliance admin must not be able to browse private content casually), and jurisdiction-specific retention. A hold must interact with the 90-day deletion and the per-channel retention already decided.
- DLP/eDiscovery 2 depends on server-readable content, which is incompatible with option B in the same room. This is why it needs a policy owner to choose which rooms get which promise.

**Recommendation (Proposed — pending product owner decision).** Keep A for phase 2. Do not offer E2EE until customers ask for it and there is a security reviewer and a key-management owner. If it is later wanted, take B scoped to opt-in meetings, with the lost features stated plainly. For compliance, take DLP/eDiscovery 2 in a reduced form (legal hold and audited admin export) only if a customer or regulator requires it; classification and redaction come later.

**Evidence needed.** Which customers or sectors require E2EE or eDiscovery, and whether they would accept losing recording, captions, recap and search in those rooms. Legal opinion on retention and holds for the jurisdictions in use. Security reviewer capacity. Result of the M8 security review of the controls already built.

**Size.** E2EE option B: XL (key lifecycle plus review). Legal hold and audited admin export: M to L. Classification and redaction: L. No-change option A: none.

## 4. Desktop wrapper and global multi-region, estimated separately (T057.04)

These two are unrelated and are sized apart. The diagnostic notes that today "desktop" means the website or a browser-installed shell; no Electron, Tauri or native desktop application exists.

### 4a. Desktop wrapper

| Option | Description |
|---|---|
| A | Enhanced PWA only: installable, notifications as the browser allows, no new codebase. |
| B | Signed desktop shell (Electron or Tauri) around the existing web client, for Windows and macOS. |
| C | B plus native features: remote control host, global shortcuts, tray, deeper OS integration. |

**Risks, costs, dependencies**
- B means ongoing ownership: code signing certificates (kept out of the repo), notarization on macOS, auto-update infrastructure, crash reporting, and security patches for the embedded runtime. This is permanent maintenance, not a one-time build.
- A revoked session must clear the local cache and be unable to rejoin. Local cache must be restricted.
- Remote control (section 2) depends on C. Accessibility and notification behavior must be tested on real machines, which is lab work that cannot be faked.
- Depends on the web client being stable and on a signing and release owner.

**Recommendation (Proposed — pending product owner decision).** A in phase 2. Take B only if there is a concrete reason the PWA cannot meet (for example reliable notifications or screen-share capture), and treat C as dependent on the remote-control decision.

**Evidence needed.** Where PWA falls short in real use (notifications, screen share, tray). Share of users on desktop. Who owns signing keys and releases.

**Size.** A: S. B: L plus ongoing upkeep. C: additional L.

### 4b. Global multi-region

| Option | Description |
|---|---|
| A | Single region with disaster-recovery backup and restore drills (the baseline). |
| B | Multiple media regions (SFU and TURN per region), with new meetings routed to the nearest region. Data stays in the home region. |
| C | Full multi-region data and large-meeting scale: database and broker replication, data residency per tenant. |

**Risks, costs, dependencies**
- Cost grows with each region (nodes, TURN, egress, monitoring). Residency adds a legal question: where may each tenant's recordings, transcripts and messages be stored. This interacts with the 90-day retention and the self-hosted Whisper/Ollama decisions, because those must also run in-region to keep audio and transcripts there.
- The plan states that in-progress failover is not seamless: users rejoin on region failure. A single room is not spread across nodes.
- Scale the database and broker only on a measured bottleneck.
- Depends on measured user geography and latency, and on the capacity results from the canary (T056).

**Recommendation (Proposed — pending product owner decision).** A for phase 2, with a disaster-recovery drill. Take B only when measured latency or user location shows a need. Defer C until a tenant requires data residency.

**Evidence needed.** User location and call-quality data from the canary. Residency requirements from customers or regulators. Per-region cost estimate.

**Size.** A: S. B: L. C: XL.

## Proposed phase-2 backlog (all pending product owner decision)

| # | Item | Option | Size | Depends on | Gate to start | Plan ref |
|---|---|---|---|---|---|---|
| 1 | Enable calendar connector (T050) and external shared channels (T052) | Existing, flagged off | S | Security and OAuth reviews | Reviews signed | T050, T052 |
| 2 | Multi-share with active-share pin and annotation | Multi-share B | M | M5/M6 stable, load test | Load-test result | X02 |
| 3 | Disaster-recovery drill, single region | Multi-region A | S | T056 | None | X12 |
| 4 | Enhanced PWA | Desktop A | S | Stable web client | None | X11 |
| 5 | Legal hold and audited admin export | DLP/eDiscovery 2 (reduced) | M to L | Legal opinion, customer need | Named requirement | X08 |
| 6 | SIP/PSTN dial-in | SIP B | L | Demand, provider quote, legal review | Demand evidence | X10 |
| 7 | Webinar: registration, listen-only, Q&A | Webinar B | L | Demand, benchmark | Demand evidence | X04 |
| 8 | Regional media nodes | Multi-region B | L | Latency or location data | Measured need | X12 |
| 9 | Signed desktop shell | Desktop B | L plus upkeep | Gap in PWA, signing owner | Documented PWA gap | X11 |
| 10 | Optional strict E2EE for opt-in meetings | E2EE B | XL | Threat model, review, customer need | Named requirement | X09 |
| 11 | Remote control | Remote control B | L plus review | Desktop shell, threat model | Item 9 done, security sign-off | X02 |
| 12 | RTMP streaming, SIP dial-out, second calendar provider, DLP classification and redaction, full multi-region | Deferred | L to XL each | Respective parents | Not scheduled | X04, X08, X10, X12 |

Items 1 to 4 are the cheap, low-risk set. Items 5 to 9 each need evidence first. Items 10 and 11 are highest risk and should not start without security sign-off. This ordering is itself a proposal.

## Decisions requested from the product owner

1. Which of items 1 to 12 enter phase 2, and in what order.
2. For each gated item, who supplies the demand evidence and by when.
3. Confirm that phase 2 keeps the current server-readable design (no E2EE by default), so that recording, captions, recap and search stay as decided.
4. Confirm that remote control stays out of scope until a desktop client and threat model exist.

## Limits of this memo

No customer, cost or telemetry data was available. Sizes are order-of-magnitude. Vendor and provider facts come from the plan's [source register](../12_SOURCE_REGISTER.md) (S20, S22, S23), which are carried forward and need rechecking before any commitment. Test status for all related QA ([QA-057-01](../qa/M8.md#qa-057-01), [QA-057-02](../qa/M8.md#qa-057-02)) is not run, because this is a documents-only deliverable.
