-- T031: iOS PushKit VoIP registrations and VoIP call pushes.
-- communication_voip_tokens holds one PushKit VoIP token per iOS device
-- registration, separate from the regular APNs alert token on
-- communication_devices. It is bound to the session the device registration
-- belongs to; revoking that session (sign-out, role change, departure,
-- device revocation) deletes it. A token belongs to one registration: a
-- rotated or reinstalled token retires every other row holding it.
-- status: 'active' rings through CallKit and supersedes the device's ordinary
-- call alert; 'suspect' after one APNs BadDeviceToken (still rung, ordinary
-- alert kept); 'retired' after APNs Unregistered/410 or a second consecutive
-- BadDeviceToken (never rung; registering the same token again answers 410).
-- communication_call_voip_pushes records one ring per call and device and the
-- optional cancel that stops it (answered or declined on another device,
-- caller cancelled, access lost). Fixed outcome classes only; no content.
-- Only new tables: no existing table is rewritten or locked for long.
CREATE TABLE communication_voip_tokens (
 device_id varchar(80) PRIMARY KEY REFERENCES communication_devices(id) ON DELETE CASCADE,
 user_id varchar(80) NOT NULL,
 session_hash varchar(64) NOT NULL,
 token varchar(64) NOT NULL CHECK (token ~ '^[0-9a-f]{64}$'),
 environment varchar(12) NOT NULL CHECK (environment IN ('sandbox','production')),
 status varchar(12) NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspect','retired')),
 bad_token_count integer NOT NULL DEFAULT 0 CHECK (bad_token_count BETWEEN 0 AND 10),
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX communication_voip_tokens_token ON communication_voip_tokens(token);
CREATE INDEX communication_voip_tokens_user ON communication_voip_tokens(user_id, session_hash);
CREATE TABLE communication_call_voip_pushes (
 call_id varchar(80) NOT NULL,
 device_id varchar(80) NOT NULL,
 company_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 expires_at timestamptz NOT NULL,
 ring_outcome varchar(24) NOT NULL DEFAULT '' CHECK (ring_outcome IN ('','accepted','denied','suppressed_dnd','suppressed_policy','quiet','expired','gone','failed','unavailable')),
 ring_attempts integer NOT NULL DEFAULT 0 CHECK (ring_attempts BETWEEN 0 AND 10),
 rung_at timestamptz,
 cancel_reason varchar(24) NOT NULL DEFAULT '' CHECK (cancel_reason IN ('','answered_elsewhere','declined_elsewhere','ended')),
 cancel_outcome varchar(24) NOT NULL DEFAULT '' CHECK (cancel_outcome IN ('','accepted','skipped','expired','gone','failed')),
 cancel_attempts integer NOT NULL DEFAULT 0 CHECK (cancel_attempts BETWEEN 0 AND 10),
 cancelled_at timestamptz,
 lease_until timestamptz,
 lease_token varchar(80) NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL,
 PRIMARY KEY (call_id, device_id),
 FOREIGN KEY (company_id, call_id) REFERENCES communication_calls(company_id, id) ON DELETE CASCADE
);
CREATE INDEX communication_call_voip_pushes_pending ON communication_call_voip_pushes(ring_outcome, cancel_outcome, expires_at);
