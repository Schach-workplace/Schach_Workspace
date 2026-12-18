UPDATE communication_devices SET push_provider='', push_token='' WHERE push_provider='webpush';
ALTER TABLE communication_devices DROP CONSTRAINT communication_devices_push_provider_check;
ALTER TABLE communication_devices ADD CONSTRAINT communication_devices_push_provider_check CHECK (push_provider IN ('','fcm','apns'));
ALTER TABLE communication_pushes DROP COLUMN opened_at;
ALTER TABLE communication_pushes DROP COLUMN displayed_at;
ALTER TABLE communication_pushes DROP COLUMN accepted_at;
ALTER TABLE communication_pushes DROP COLUMN outcome;
DROP TABLE communication_notification_settings;
DROP TABLE communication_notification_rules;
