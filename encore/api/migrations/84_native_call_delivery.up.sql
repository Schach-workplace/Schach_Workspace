-- T030: Android native call delivery.
-- communication_devices.call_delivery is the native call capability a build
-- declared when it registered ('' for every older build, a browser and iOS).
-- Only an Android build with the native Telecom bridge registers
-- 'android_telecom_v1'; its incoming-call pushes are then FCM data messages
-- (high priority, ids only) instead of notification messages.
-- The check is added NOT VALID (as in migrations 72, 77 and 80): it is
-- enforced for new and updated rows without scanning the table under the
-- ACCESS EXCLUSIVE lock of the ALTER. Every existing row gets the default ''.
ALTER TABLE communication_devices ADD COLUMN call_delivery varchar(40) NOT NULL DEFAULT '';
ALTER TABLE communication_devices ADD CONSTRAINT communication_devices_call_delivery_check CHECK (call_delivery IN ('','android_telecom_v1')) NOT VALID;
-- One ring-stop (call_cancel) push per incoming-call push accepted for a
-- native device, once the person's invitation stopped ringing (answered on
-- another device, cancelled, declined, missed, ended or access withdrawn).
-- reason and outcome are fixed classes; no provider text is stored.
CREATE TABLE communication_call_push_cancels (
 event_id text NOT NULL REFERENCES communication_events(id) ON DELETE CASCADE,
 device_id text NOT NULL REFERENCES communication_devices(id) ON DELETE CASCADE,
 company_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 call_id varchar(80) NOT NULL,
 reason varchar(24) NOT NULL CHECK (reason IN ('answered_elsewhere','answered_here','cancelled','declined','missed','ended','unavailable')),
 outcome varchar(24) NOT NULL DEFAULT '' CHECK (outcome IN ('','accepted','skipped','denied','gone','dead_letter')),
 attempts bigint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
 done boolean NOT NULL DEFAULT false,
 lease_until timestamptz,
 lease_token varchar(80) NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL,
 sent_at timestamptz,
 PRIMARY KEY (event_id, device_id)
);
CREATE INDEX communication_call_push_cancels_pending ON communication_call_push_cancels (done, lease_until);
