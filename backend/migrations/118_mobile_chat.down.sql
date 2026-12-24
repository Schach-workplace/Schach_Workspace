ALTER TABLE communication_media DROP COLUMN duration_ms;
DELETE FROM communication_reactions WHERE emoji NOT IN ('👍','👎','❤️','🎉','✅','👀','❓');
ALTER TABLE communication_reactions
 DROP CONSTRAINT communication_reactions_emoji_check,
 ADD CONSTRAINT communication_reactions_emoji_check CHECK(emoji IN ('👍','👎','❤️','🎉','✅','👀','❓'));
