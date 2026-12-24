-- Any single emoji may be a reaction. The server checks that it is one emoji;
-- the database keeps out text, spaces and long values. Every existing row fits
-- and the server from before keeps working.
ALTER TABLE communication_reactions
 DROP CONSTRAINT communication_reactions_emoji_check,
 ADD CONSTRAINT communication_reactions_emoji_check CHECK(octet_length(emoji) <= 64 AND octet_length(emoji) > char_length(emoji) AND emoji !~ '[A-Za-z[:space:]]');
-- The length of a voice note or video in milliseconds, as the sender's device
-- measured it. 0: not known.
ALTER TABLE communication_media
 ADD COLUMN duration_ms bigint NOT NULL DEFAULT 0 CHECK(duration_ms BETWEEN 0 AND 86400000);
