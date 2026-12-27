UPDATE connect_company_policies SET guest_link_max_uses = 50 WHERE guest_link_max_uses > 50;
ALTER TABLE connect_company_policies DROP CONSTRAINT connect_company_policies_guest_link_max_uses_check;
ALTER TABLE connect_company_policies ADD CONSTRAINT connect_company_policies_guest_link_max_uses_check CHECK (guest_link_max_uses BETWEEN 1 AND 50);
-- A link that let in more than 50 guests keeps its true numbers: only new rows are checked.
ALTER TABLE connect_meeting_guest_links DROP CONSTRAINT connect_meeting_guest_links_max_uses_check;
ALTER TABLE connect_meeting_guest_links ADD CONSTRAINT connect_meeting_guest_links_max_uses_check CHECK (max_uses BETWEEN 1 AND 50) NOT VALID;
UPDATE connect_meeting_lobbies SET capacity = 150 WHERE capacity > 150;
ALTER TABLE connect_meeting_lobbies ALTER COLUMN capacity SET DEFAULT 100;
ALTER TABLE connect_meeting_lobbies DROP CONSTRAINT connect_meeting_lobbies_capacity_check;
ALTER TABLE connect_meeting_lobbies ADD CONSTRAINT connect_meeting_lobbies_capacity_check CHECK (capacity BETWEEN 2 AND 150);
ALTER TABLE connect_meeting_participants DROP COLUMN listener;
