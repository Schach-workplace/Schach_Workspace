-- T020: join/leave, invitations and public bans. Additive only.
--
-- conversations.history_visibility is the T002.01 per-channel history rule
-- for public channels: 'full' (a member reads everything already posted, the
-- default and the behaviour of every existing room) or 'from_join' (a member
-- reads from the join point; every rejoin starts a new floor). Other rooms
-- keep 'full': their floor is set by membership (first join of a private
-- room reads its full history, a rejoin starts a new floor).
--
-- conversation_members.left_at marks a member who left or was removed (an
-- explicit unfollow). For a public channel the row keeps the read position
-- and stops delivery; reading stays governed by the channel's visibility.
-- An inactive row with an empty left_at is a public reader's read position
-- only, never a membership.
--
-- connect_room_bans is the explicit public-channel ban (02_ARCHITECTURE:
-- "explicit bans for public channels require separate policy, not deleting an
-- explicit row"). A ban denies read, post, join and delivery until lifted.
--
-- connect_room_invitations are targeted, single-use, expiring invitations to
-- a private room. Only the SHA-256 of the token is stored.
ALTER TABLE conversations ADD COLUMN history_visibility varchar(20) NOT NULL DEFAULT 'full';
ALTER TABLE conversations ADD CONSTRAINT conversation_history_visibility CHECK (history_visibility IN ('full','from_join') AND (history_visibility = 'full' OR (kind = 'channel' AND public)));
ALTER TABLE conversation_members ADD COLUMN left_at text NOT NULL DEFAULT '';
CREATE TABLE connect_room_bans (
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 banned_by varchar(80) NOT NULL,
 reason text NOT NULL DEFAULT '' CHECK (length(reason) <= 500),
 created_at text NOT NULL,
 PRIMARY KEY (company_id,conversation_id,user_id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY (company_id,user_id) REFERENCES memberships(company_id,user_id),
 FOREIGN KEY (company_id,banned_by) REFERENCES memberships(company_id,user_id)
);
CREATE INDEX connect_room_bans_user ON connect_room_bans(company_id,user_id);
CREATE TABLE connect_room_invitations (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 invitee_id varchar(80) NOT NULL,
 invited_by varchar(80) NOT NULL,
 token_hash varchar(64) NOT NULL UNIQUE,
 status varchar(20) NOT NULL CHECK (status IN ('pending','accepted','declined','revoked')),
 created_at text NOT NULL,
 expires_at text NOT NULL,
 responded_at text NOT NULL DEFAULT '',
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY (company_id,invitee_id) REFERENCES memberships(company_id,user_id),
 FOREIGN KEY (company_id,invited_by) REFERENCES memberships(company_id,user_id)
);
CREATE UNIQUE INDEX connect_room_invitation_pending ON connect_room_invitations(company_id,conversation_id,invitee_id) WHERE status = 'pending';
CREATE INDEX connect_room_invitations_invitee ON connect_room_invitations(company_id,invitee_id,status);
