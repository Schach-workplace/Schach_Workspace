DELETE FROM attention_pushes WHERE item_id NOT IN (SELECT id FROM attention_items);
ALTER TABLE attention_pushes
 DROP COLUMN notice,
 ADD CONSTRAINT attention_pushes_item_id_fkey FOREIGN KEY(item_id) REFERENCES attention_items(id);
ALTER TABLE communication_preferences
 DROP COLUMN calls_off,
 DROP COLUMN mentions_off,
 DROP COLUMN meetings_off,
 DROP COLUMN work_off,
 DROP COLUMN sound_off,
 DROP COLUMN show_details;
