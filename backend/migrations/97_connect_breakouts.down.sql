DROP TABLE connect_breakout_announcements;
DROP TABLE connect_breakout_grants;
DROP TABLE connect_breakout_assignments;
DROP TABLE connect_breakout_rooms;
DROP TABLE connect_breakout_sets;
ALTER TABLE connect_meeting_guest_grants DROP COLUMN breakouts;
ALTER TABLE communication_call_grants DROP COLUMN breakouts;
