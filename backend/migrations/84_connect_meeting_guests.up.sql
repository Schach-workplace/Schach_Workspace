-- T037: meeting links and guest isolation. Additive only.
--
-- connect_meeting_guest_links is an opaque invite to ONE meeting occurrence.
-- Only a domain-separated SHA-256 of the token is stored (token_hash); the
-- token itself is returned once, to the organizer who issued it. A link is
-- redeemable while it is not revoked, before expires_at (never later than the
-- occurrence end) and while use_count < max_uses.
--
-- connect_meeting_guests is the limited guest principal a redeemed link
-- creates. It is not a user and has no membership: it authenticates with its
-- own credential (session_hash, the hash of the guest cookie) on the
-- /api/meeting-guest surfaces only. state: waiting (lobby), admitted,
-- removed (by the host, or its link was revoked) or left. Access also ends
-- whenever the meeting or occurrence is cancelled, the occurrence is over, or
-- the organizer can no longer host calls in the meeting's room; those are
-- checked on every request.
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
 expires_at timestamptz NOT NULL,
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
 FOREIGN KEY (company_id,meeting_id) REFERENCES connect_meetings(company_id,id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
CREATE UNIQUE INDEX connect_meeting_guests_session_hash_key ON connect_meeting_guests(session_hash);
CREATE INDEX connect_meeting_guests_occurrence ON connect_meeting_guests(company_id,occurrence_id);
CREATE INDEX connect_meeting_guests_link ON connect_meeting_guests(link_id);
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
 -- Guest-alone eviction (T037 fix 1): when the provider room was last
 -- checked for a member, and since when the guest has been without one.
 presence_checked_at timestamptz,
 alone_since timestamptz,
 created_at timestamptz NOT NULL
);
CREATE INDEX connect_meeting_guest_grants_guest ON connect_meeting_guest_grants(guest_id);
CREATE INDEX connect_meeting_guest_grants_call ON connect_meeting_guest_grants(call_id,identity);
CREATE INDEX connect_meeting_guest_grants_active ON connect_meeting_guest_grants(checked_at) WHERE active;
