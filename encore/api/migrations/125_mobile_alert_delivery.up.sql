-- What this build of the app can do with an alert. '' is a build from before (or
-- a browser): it gets the finished alert. 'preview_v1' asks this server for the
-- names and words itself.
ALTER TABLE communication_devices ADD COLUMN alert_delivery varchar(40) NOT NULL DEFAULT '';
-- The phone asks for the words of an alert about work with the id of the alert.
CREATE INDEX attention_push_event ON attention_pushes(event_id);
