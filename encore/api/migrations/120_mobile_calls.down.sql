ALTER TABLE communication_calls
 DROP COLUMN kind_changed_at,
 DROP COLUMN presenter_reservation,
 DROP COLUMN presenter_id;
DROP TABLE communication_call_people;
