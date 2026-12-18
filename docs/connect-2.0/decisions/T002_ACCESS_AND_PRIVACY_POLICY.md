# T002 — Access and privacy policy decisions

[Home](../README.md) · [M0](../milestones/M0.md#t002)

**Decided:** 15 December 2026 by the product owner (Schach Workspace). **Status:** Approved for implementation; security review of the implemented controls still required at the M8 gate.

Everything not explicitly allowed below is denied.

## T002.01 — Room types and history

| Room type | Who can see it | History for a new member |
|---|---|---|
| Direct message / small group | Participants only | Full history of that DM/group |
| Private channel | Explicit members only | Full history |
| Public channel | Any active company member can find and join | **Per channel, set by an admin or channel owner:** `full` (everything already posted) or `from_join` (only messages after the member joined). Default for new channels: `full`. |

- Changing a channel from `full` to `from_join` applies to members who join afterwards; it never revokes history already visible to existing members.
- Changing from `from_join` to `full` requires a company admin and is audited.
- Leaving or removal ends access to new content immediately; rejoining a `from_join` channel starts a new floor at the rejoin time.
- **Explicit denies:** no cross-company rooms; no access via search, export, notifications, call history or files to history the member cannot read in the room itself.

### Addendum (2026-12-17, T048): live boards are room state

**Status: confirmed by the product owner, 2026-12-17.**

- A live board or notes page is room state, like pins and tabs. Every current member who can read the room sees its current content, whatever their history floor. That includes a member re-added after removal and a member who rejoined a `from_join` channel.
- A preview-only non-member of a `from_join` channel sees no boards.
- Exports and files still follow the history floor:
  - An export is a frozen copy and part of the history from the moment it was made.
  - A re-added or `from_join` member does not list or download exports made before their current join, even when no message was posted in between.
  - A new member of a private room, who reads the full history, does see them.

## T002.02 — Guests and external sharing

- Guests (people outside the company) may join **scheduled meetings only**, through an opaque invite link and a **host-approved lobby**.
- Guests get a bounded meeting principal for that meeting occurrence only; it expires 15 minutes after the scheduled occurrence end, or earlier when the invite is revoked or the host removes the guest. *Decision by product owner (2026-12-16): the 15-minute grace after the scheduled end is approved, so a meeting that runs a little over does not drop its guests.*
- **Explicit denies:** guests cannot access chat channels, DMs, files, people directory, work items, recordings, recaps or other meetings; invite URLs never contain RTC/session tokens; guests cannot start recording or captions; no external channel sharing in v2, except the [T052 pilot](#addendum-2026-12-17-t052-external-shared-channels-the-one-exception), which is off by default.

## T002.03 — Recording and caption consent and retention

- Recording and captions are **off by default**. Only the meeting host or a company admin can start them. For recordings, the admin must be in the call, and the same people can stop them (confirmed by the product owner, 2026-12-17).
- Every participant sees a persistent banner and must acknowledge before their media is captured; late joiners acknowledge on entry. Declining leaves the participant connected without being recorded only where the provider supports it; otherwise they may leave.
- **Withdrawal of consent stops the recording.** The part recorded before that moment is kept only if the system can prove where it ends; otherwise everything is deleted (confirmed by the product owner, 2026-12-17). The kept part ends at least 2 seconds before the withdrawal reached the server. Everything after it is deleted, not hidden. Until a lab run with the real recorder confirms the timing, keeping a part is switched off and everything is deleted. If someone was recorded who never agreed, everything is deleted.
- Recordings and caption transcripts are **retained for 90 days**, then deleted automatically, unless a company admin places an audited retention hold.
- Access (confirmed by the product owner, 2026-12-17): the host, the company's people who were in the call, and company admins for any meeting in their own company, also ones they did not attend. Every playback by an admin is audited, and the recordings list says that admins have access. Losing the admin role ends access at the next check, also while a recording plays. Never guests, never other companies.
- **Explicit denies:** no recording without consent events; no silent start; nobody starts a recording from outside the call; consent change stops recording fail-closed; no access after deletion or after the viewer loses company access.

**Captions and transcripts, confirmed by the product owner, 2026-12-17:**

- **Who starts and stops.** The meeting host, or a company admin who is in the call.
- **Withdrawing consent.** Text captured before the withdrawal is kept and stays readable. Nothing captured from that moment on is kept. The audio's capture time decides, not when the text was ready. A segment that spans the withdrawal is dropped whole.
- **Admin reads.** Company admins may read any transcript in their own company, also when they were not in the meeting or are not in the room. Every such read is audited. This is reading only: who may correct or delete a transcript does not change.

## T002.04 — Do-not-disturb, device takeover and read receipts

- **Read receipts:** shown in DMs and small groups only. Each user can turn off sharing their own receipts (opt-out); a user who opts out also does not see others' receipts. No "seen by" in channels.
- **Do-not-disturb:** silences all message and mention alerts. Calls ring through only from people the user has marked as allowed; all other calls are recorded as missed without ringing.
- **Device takeover:** joining an ongoing call from a second device moves the user's participation to the new device; the old device leaves the media session but keeps chat.
- **Explicit denies:** admins cannot read another user's DND/receipt preferences beyond what the UI shows; receipts are never exposed to guests.

### Addendum (2026-12-16, T017): read receipts as implemented

- **Small group means 8 or fewer active members** (`SEEN_BY_MAX_MEMBERS` = `seenByMaxMembers` = 8). Larger groups, channels and public rooms show no seen-by. A blocked DM shows none, from either side.
- **The opt-out is reciprocal, per company and per user.** No preference stored means the user shares receipts.
  - A user who opts out is left out of everyone's seen-by. Their reads send no receipt hint to others.
  - That user also sees no one else's receipts: the endpoint answers `opted_out`.
  - Others see only a count of hidden participants, never who they are.
- **Delivered is not read.** "Delivered" means at least one of the member's devices in their current membership stored the message. "Read" needs the room to have been viewed (foreground or focused, visible, at the latest message). Inbox acknowledgement is separate from both.
- **Admins.** No endpoint lets anyone read another user's preference. A company admin who is not in a private room gets 404 for its receipts and cannot write receipts for it.
- **Guests.** Guests do not exist yet. Guest exclusion from receipts moves forward to [T037](../milestones/M5.md#t037) (meeting guests) and [T052](../milestones/M7.md#t052) (external shared channels). Both must keep receipts unavailable to guest principals.

### Addendum (2026-12-16, T025): presence, last seen and typing as implemented

- **Who sees presence.** Only active members of the same company. Presence is kept per company: activity in one company is never visible from another. People who are not visible are left out without any detail.
- **Blocks.** A block in either direction hides each person's presence from the other without revealing the block: each sees the other exactly like a coworker who is offline and does not share last seen, and no change is sent. An unblock is picked up within one revalidation pass (5 s).
- **Statuses.** `online`, `away`, `dnd`, `in_call` and `offline`, folded over the person's devices: `in_call` if any device is in a call, otherwise `dnd` if any device is in do-not-disturb, otherwise `online` if any is active, otherwise `away`. The status says nothing about which call or which device. The do-not-disturb *policy* (alerts, ring-through) stays with [T026](../milestones/M3.md#t026).
- **Last seen is opt-in and reciprocal,** per company and per user. With no preference stored, it is not shared.
  - It is stored (in the database, in gateway memory and on the broker) only while the person shares it. Opting out erases the stored time; opting in starts from then, never from an earlier time.
  - It is shown only while the person is offline, at minute precision.
  - Only someone who shares their own last seen sees anyone else's.
  - No endpoint lets anyone, including an admin, read another user's preference.
  - Web and mobile offer the choice in a direct message's settings, off by default, with the reciprocity explained.
- **Typing** is shown only to current members of the room who have it open, never to the typist's own devices. It is not shown in rooms with more than 100 active members. A person who may not post (viewer, archived room, blocked DM) cannot send it.
- **Guests.** Guests do not exist yet. Guest exclusion from presence and typing moves forward with receipts to [T037](../milestones/M5.md#t037) and [T052](../milestones/M7.md#t052).

### Addendum (2026-12-16, T037): meeting guests as implemented

- **One link, one occurrence.** A guest link is an opaque random token (`cmg_` + 64 hex) for one meeting occurrence. Only the organizer issues it, chooses 1-50 uses (default 1) and an expiry, and can revoke it. The link never outlives the occurrence: its expiry is checked against the occurrence's current end, so a reschedule moves it both ways. Only a domain-separated SHA-256 of the token is stored; the token is in the issue response only. The join URL carries it in the fragment (`/#/meet?invite=…`), never an RTC or session token.
- **Redemption** opens 15 minutes before the start and closes at the end. It is limited per client address, and every unusable link (malformed, unknown, revoked, expired, used up, cancelled or finished meeting, organizer no longer able to host) gets the same answer.
- **Decision by product owner (2026-12-16): link expiry and the use cap only block new redemptions.** Guests already redeemed and admitted keep access until the occurrence ends (plus the 15-minute grace of T002.02). The host can still remove a guest or revoke the link, which ends that access at once.
- **Lobby.** A redeemed guest waits and gets no call grant until the organizer admits it. Only the organizer admits, turns away or removes guests (T038 builds the lobby experience on this). A guest never joins, or stays in, a call without a member: no grant while no member is in the provider room (and none while the provider cannot answer), and a guest left alone loses its media after two minutes (it can rejoin from the lobby once a member is back). Participants whose identity starts with `guest.` do not count as members. The room check fails closed: a guest already alone for two minutes is evicted at the next check unless the provider then answers that a member is in the room (an empty or guest-only room, or no answer, evicts), and three checks in a row that the provider does not answer (about 30 seconds) evict the call's guests too.
- **What a guest sees of members in a call.** Members' call participants carry an opaque per-grant identity and the member's display name, and no metadata: no user, device, company or grant id reaches a guest.
- **Deny by default.** A guest is not a user or member: its credential is a separate cookie that only the `/api/meeting-guest/` surfaces accept, and every other API refuses it. Guests therefore get no chat, DMs, files, people directory, work items, HR, finance, reports, search, notifications, receipts, presence, typing, recordings or other meetings. A guest sees the meeting title and times, the organizer's display name and the company name; members see each guest by display name, always labelled as a guest.
- **Revocation.** Revoking the link, removing the guest, cancelling the meeting or occurrence, the occurrence ending, or the organizer losing the right to host calls in the room ends the guest's API access at the next request and its call grant within about one second, with provider removal queued.
- **Ended access stays ended (2026-12-17).** A final denial is persisted the first time a request or the revocation job sees it: the guest is marked removed with the reason (meeting or occurrence removed or cancelled, link revoked, guest removed, occurrence over plus the grace, organizer unable to host) and never comes back. Removing or cancelling an occurrence or the meeting also revokes its links in the same commit, so a revived occurrence needs a new link, redemption and admission. When the organizer loses the room, current guests end for good, but the links stay valid: once a host is available again they can be redeemed, into the lobby, again. The session (and the guest cookie, refreshed on each lobby poll) lasts until the occurrence's current end plus the grace, so a reschedule moves it both ways.

## Product owner decisions (2026-12-16): M5–M7 data processing and rollout

These are decisions by the product owner, made on 2026-12-16.

- **Meeting chat retention ([T040](../milestones/M5.md#t040)).** Meeting chat is kept exactly as long as the channel's own messages, under the per-channel retention the admin sets. No separate meeting retention exists. Guests lose read access when they leave or when the meeting ends; the 15-minute grace applies.
- **Live captions and transcripts ([T045](../milestones/M6.md#t045)).** Captions and transcripts use the self-hosted Whisper engine already used for voice notes. Meeting audio never leaves company infrastructure. Cloud speech services are not approved.
- **Meeting recap and action items ([T046](../milestones/M6.md#t046)).**
  - Recaps use the existing self-hosted Ollama model, so transcripts stay on company infrastructure.
  - A person previews every recap before it is posted or turned into tasks.
  - Cloud LLMs are not approved.
- **External shared channels ([T052](../milestones/M7.md#t052)) and the calendar connector ([T050](../milestones/M7.md#t050)).**
  - Both are built and tested, but ship switched off behind tenant flags.
  - An admin may switch them on only after the security review, and for the calendar connector also the OAuth review.

### Addendum (2026-12-17, T051): retention, holds and audit export as implemented

This records how [T051](../milestones/M7.md#t051) implements the decisions above. It makes no new product decision. Legal and compliance sign-off on the periods, holds and redaction rules is pending.

- **Retention.** A company administrator sets a company default and, for a channel or private group they can open, its own value. Nothing set means the deployment default. Direct messages follow the company. Recordings never exceed 90 days.
- **Shortening deletes.** The administrator sees what would be deleted and must confirm it. If more would be deleted by then, they are asked again with the new numbers.
- **Holds.** A hold pauses automatic deletion and gives nobody access. An expired file on hold stays unreadable. People can still remove their own messages.
- **Administrators outside a private room** still get 404 for it. The policy page shows only a count of such rooms.
- **Audit export** holds redacted Connect audit entries only, never content, and needs a second administrator. People and rooms that are not public to the requesting administrator appear under pseudonyms.
- **Published copies.** Tasks, expenses and intake requests created from a message stay when the message goes. Polls, decisions and other records inside a conversation go with it.

Product owner decisions of 2026-12-17 that this work has to fit:

- Company administrators may play recordings and read transcripts of any meeting in their company. This is audited, and is an exception to the rule above on private rooms.
- Text and media from before a consent withdrawal is kept, under the recording retention.
- Guest display names are cleared with the same retention as the meeting's chat, honouring holds. Audit rows keep the guest ID only.
- Workflow runs are deleted after 90 days. Boards have no automatic expiry.

The last three need the branches of T037, T040, T044, T045, T048 and T050 and are not built here.

### Addendum (2026-12-17, T052): external shared channels, the one exception

**The rule stands: guests join scheduled meetings only (T002.02).** This pilot is the single, narrow exception, approved by the product owner on 2026-12-16 to be built **off by default behind a tenant flag**. It grants nothing to meeting guests and changes no other rule on this page.

- **Off by default.** The flag `external_channels` belongs to one company and only its leadership switches it, audited. The server refuses to switch it on until its operator has approved the pilot (`CONNECT_EXTERNAL_CHANNELS_APPROVED`, off by default; [runbook](../runbooks/EXTERNAL_CHANNELS.md)). The operator approves it only after the security review, and after everyone uses an app version that shows the external labels: an older version shows an external author as "Company member". With the flag off, every surface answers as if it did not exist. Switching it off ends every external guest's access in that commit, for good; switching it on again revives nobody.
- **What is granted.** One company admin, who is a member of the channel, gives one named person access to one open channel (never a DM or group) for 1 to 90 days (30 by default). The admin sets the name and organization, so a guest cannot present itself as someone else. The server sends nothing: the admin hands over a single-use link, valid for 7 days. A channel has at most 20 external guests.
- **History.** By default the guest reads only what is posted after it accepts. The admin may choose the full history, except in a channel whose own new members do not see it.
- **Consent.** Opening the link grants nothing. The guest is told who invites it, what it can see, that it is labelled, that its posts stay with the company and when access ends, and must accept. The accepted notice version is stored and audited. It can decline, and leave at any time.
- **Labels.** The channel is marked "Shared externally" from the first open invitation until the last guest is gone, including above the composer of everyone who posts in it. Every message by an external author carries the label and the organization, also after access ended. Every member of the channel can see who from outside reads it.
- **Content from elsewhere.** Forwarding a message into a shared channel needs the sender's explicit confirmation, which the server enforces. A scheduled message written before the channel was shared is not sent; its author is told why.
- **What a guest can do.** Read and post plain-text messages and files in that channel, and see authors' display names. A guest is not a user or a member.
- **Explicit denies:** directory, other rooms, DMs, spaces, search, tasks, projects, records, finance, reports, presence, typing, read receipts, mentions (either way), link previews, reactions, calls, meetings, recordings, recaps, notifications, exports, and forward sources. A guest is not told that such things happen in the channel. Every route that is not on the named allow-list refuses an external credential, including routes added later.
- **Limits.** Each guest has its own budget for requests, messages, uploads, live connections and downloads.
- **Ending access.** An admin can end one guest's access without affecting another. Access also ends when it expires, the channel is archived, the flag goes off, or the inviting admin is suspended, leaves the company or the channel, or is no longer an admin. Requests are refused from that commit on; an open socket or running download ends within about one second. An ending is final.
- **A guest's uploads** (confirmed by the product owner, 2026-12-17). Files it posted are company records: they stay in the channel, labelled, under the channel's retention, and the guest can no longer open them. Files it uploaded but did not post are deleted when access ends.
