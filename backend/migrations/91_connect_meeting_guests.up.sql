-- T037: meeting links and guest isolation. Additive only.
--
-- connect_meeting_guest_links is an opaque invite to ONE meeting occurrence.
-- Only a domain-separated SHA-256 of the token is stored (token_hash); the
-- token itself is returned once, to the organizer who issued it. A link is
-- redeemable while it is not revoked, before its expiry and while
-- use_count < max_uses. expires_at is the organizer's explicit expiry (NULL:
-- until the occurrence ends); the link never outlives the occurrence's
-- CURRENT end, so a reschedule moves it. Removing or cancelling the
-- occurrence (or the meeting) revokes its links for good.
--
-- connect_meeting_guests is the limited guest principal a redeemed link
-- creates. It is not a user and has no membership: it authenticates with its
-- own credential (session_hash, the hash of the guest cookie) on the
-- /api/meeting-guest surfaces only. state: waiting (lobby), admitted,
-- removed (by the host, its link was revoked, or its access ended for good)
-- or left. Access ends whenever the meeting or occurrence is removed or
-- cancelled, the occurrence is over (its current end plus a 15-minute grace),
-- or the organizer can no longer host calls in the meeting's room. Every
-- request checks that; the first check that finds it (a request or the
-- revocation job) persists it as state removed with the reason in
-- end_reason, so a revived occurrence or a re-added host never brings an old
-- guest back. checked_at orders the job's sweep of live guests.
--
-- connect_meeting_guest_grants are the guests' call grants (separate from
-- communication_call_grants, so no member grant path can ever accept one).
--
-- Constraint and index names are spelled out so the GORM models (SQLite
-- tests, -migrate) declare exactly the same CHECKs and indexes; the token
-- and session hashes are unique INDEXES (not UNIQUE constraints), which is
-- what a GORM uniqueIndex is, so -migrate never tries to change them.
CREATE TABLE connect_meeting_guest_links (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 meeting_id varchar(80) NOT NULL,
 occurrence_id varchar(80) NOT NULL REFERENCES connect_meeting_occurrences(id),
 conversation_id varchar(80) NOT NULL,
 token_hash varchar(64) NOT NULL,
 created_by varchar(80) NOT NULL,
 label varchar(80) NOT NULL DEFAULT '',
 max_uses integer NOT NULL CONSTRAINT connect_meeting_guest_links_max_uses_check CHECK (max_uses BETWEEN 1 AND 50),
 use_count integer NOT NULL DEFAULT 0 CONSTRAINT connect_meeting_guest_links_use_count_check CHECK (use_count >= 0 AND use_count <= max_uses),
 expires_at timestamptz,
 revoked_at timestamptz,
 revoked_by varchar(80) NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL,
 FOREIGN KEY (company_id,meeting_id) REFERENCES connect_meetings(company_id,id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
CREATE UNIQUE INDEX connect_meeting_guest_links_token_hash_key ON connect_meeting_guest_links(token_hash);
CREATE INDEX connect_meeting_guest_links_occurrence ON connect_meeting_guest_links(company_id,occurrence_id);
CREATE TABLE connect_meeting_guests (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 meeting_id varchar(80) NOT NULL,
 occurrence_id varchar(80) NOT NULL REFERENCES connect_meeting_occurrences(id),
 conversation_id varchar(80) NOT NULL,
 link_id varchar(80) NOT NULL REFERENCES connect_meeting_guest_links(id),
 display_name varchar(60) NOT NULL,
 session_hash varchar(64) NOT NULL,
 state varchar(16) NOT NULL CONSTRAINT connect_meeting_guests_state_check CHECK (state IN ('waiting','admitted','removed','left')),
 version bigint NOT NULL,
 end_reason varchar(32) NOT NULL DEFAULT '',
 admitted_by varchar(80) NOT NULL DEFAULT '',
 ended_by varchar(80) NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL,
 admitted_at timestamptz,
 ended_at timestamptz,
 checked_at timestamptz NOT NULL,
 FOREIGN KEY (company_id,meeting_id) REFERENCES connect_meetings(company_id,id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
CREATE UNIQUE INDEX connect_meeting_guests_session_hash_key ON connect_meeting_guests(session_hash);
CREATE INDEX connect_meeting_guests_occurrence ON connect_meeting_guests(company_id,occurrence_id);
CREATE INDEX connect_meeting_guests_link ON connect_meeting_guests(link_id);
CREATE INDEX connect_meeting_guests_live ON connect_meeting_guests(state,checked_at);
CREATE TABLE connect_meeting_guest_grants (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 guest_id varchar(80) NOT NULL REFERENCES connect_meeting_guests(id),
 occurrence_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 call_id varchar(80) NOT NULL REFERENCES communication_calls(id),
 identity varchar(200) NOT NULL,
 active boolean NOT NULL,
 expires_at timestamptz NOT NULL,
 joined_at timestamptz,
 checked_at timestamptz NOT NULL,
 -- Guest-alone eviction (T037 fixes 1 and 2): when the provider room was
 -- last checked for a member, since when the guest has been without one,
 -- and how many checks in a row the provider left unanswered.
 presence_checked_at timestamptz,
 alone_since timestamptz,
 presence_failures integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL
);
CREATE INDEX connect_meeting_guest_grants_guest ON connect_meeting_guest_grants(guest_id);
CREATE INDEX connect_meeting_guest_grants_call ON connect_meeting_guest_grants(call_id,identity);
CREATE INDEX connect_meeting_guest_grants_active ON connect_meeting_guest_grants(checked_at) WHERE active;
