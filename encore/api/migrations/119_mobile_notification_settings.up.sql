-- Which alerts one phone gets. The columns say what is off, so a phone without
-- a row, an old row and a row of the server from before all mean: everything on.
ALTER TABLE communication_preferences
 ADD COLUMN calls_off boolean NOT NULL DEFAULT false,
 ADD COLUMN mentions_off boolean NOT NULL DEFAULT false,
 ADD COLUMN meetings_off boolean NOT NULL DEFAULT false,
 ADD COLUMN work_off boolean NOT NULL DEFAULT false,
 ADD COLUMN sound_off boolean NOT NULL DEFAULT false,
 ADD COLUMN show_details boolean NOT NULL DEFAULT false;
-- An alert can now also be about an update of the Inbox (notifications). Then
-- item_id is the id of that update, so it no longer always names an item.
ALTER TABLE attention_pushes
 ADD COLUMN notice boolean NOT NULL DEFAULT false,
 DROP CONSTRAINT attention_pushes_item_id_fkey;
