-- Meetings with up to 500 people (owner, 26 December 2026). A server can set
-- MEETING_FREE_SPEAKERS: whoever comes in after that number is a listener
-- until a host lets them speak. Without it everybody may speak. The new checks
-- only allow more, so existing rows need no check (NOT VALID), and the server
-- from before still works.
ALTER TABLE connect_meeting_participants ADD COLUMN listener boolean NOT NULL DEFAULT false;
ALTER TABLE connect_meeting_lobbies DROP CONSTRAINT connect_meeting_lobbies_capacity_check;
ALTER TABLE connect_meeting_lobbies ADD CONSTRAINT connect_meeting_lobbies_capacity_check CHECK (capacity BETWEEN 2 AND 500) NOT VALID;
ALTER TABLE connect_meeting_lobbies ALTER COLUMN capacity SET DEFAULT 500;
ALTER TABLE connect_meeting_guest_links DROP CONSTRAINT connect_meeting_guest_links_max_uses_check;
ALTER TABLE connect_meeting_guest_links ADD CONSTRAINT connect_meeting_guest_links_max_uses_check CHECK (max_uses BETWEEN 1 AND 500) NOT VALID;
ALTER TABLE connect_company_policies DROP CONSTRAINT connect_company_policies_guest_link_max_uses_check;
ALTER TABLE connect_company_policies ADD CONSTRAINT connect_company_policies_guest_link_max_uses_check CHECK (guest_link_max_uses BETWEEN 1 AND 500) NOT VALID;
