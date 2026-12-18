ALTER TABLE communication_media DROP CONSTRAINT communication_media_state_check;
ALTER TABLE communication_media ADD CONSTRAINT communication_media_state_check CHECK(state IN ('reserved','uploaded','clean','rejected','purged','unavailable'));
