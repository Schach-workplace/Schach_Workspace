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

## T002.02 — Guests and external sharing

- Guests (people outside the company) may join **scheduled meetings only**, through an opaque invite link and a **host-approved lobby**.
- Guests get a bounded meeting principal for that meeting occurrence only; it expires when the occurrence ends or the invite is revoked.
- **Explicit denies:** guests cannot access chat channels, DMs, files, people directory, work items, recordings, recaps or other meetings; invite URLs never contain RTC/session tokens; guests cannot start recording or captions; no external channel sharing in v2.

## T002.03 — Recording and caption consent and retention

- Recording and captions are **off by default**. Only the meeting host or a company admin can start them.
- Every participant sees a persistent banner and must acknowledge before their media is captured; late joiners acknowledge on entry. Declining leaves the participant connected without being recorded only where the provider supports it; otherwise they may leave.
- Recordings and caption transcripts are **retained for 90 days**, then deleted automatically, unless a company admin places an audited retention hold.
- Access: meeting participants from the company and admins; never guests.
- **Explicit denies:** no recording without consent events; no silent start; consent change stops recording fail-closed; no access after deletion or after the viewer loses company access.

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
