-- T033: reconnect and device handoff on the T028 answer reservation.
-- device_epoch is the active-device fence of a person's reservation: it moves
-- on every new reservation, takeover and explicit handoff, and every grant
-- records the epoch it was issued under. The transport gateway admits a grant
-- only while both match, so a fenced device cannot rejoin with an old grant.
-- Both columns are added with a constant default and no CHECK: a metadata-only
-- change on PostgreSQL 11+, nothing to validate online.
ALTER TABLE communication_call_participants ADD COLUMN device_epoch bigint NOT NULL DEFAULT 0;
ALTER TABLE communication_call_grants ADD COLUMN device_epoch bigint NOT NULL DEFAULT 0;
-- One row per grant renewal (same reservation, same device, after the
-- provider session dropped) or explicit handoff (a new device of the same
-- person takes the reservation). It measures how long media took to resume,
-- the provider room generation before and after, and the last packet loss
-- the client saw before the drop. Fixed classes only; no address or payload.
-- Rows are deleted after 30 days by the call transition retention job.
CREATE TABLE communication_call_transitions (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 call_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 kind varchar(10) NOT NULL CHECK (kind IN ('renewal','handoff')),
 cause varchar(20) NOT NULL CHECK (cause IN ('network_change','signal_lost','media_lost','relay_expired','removed','unknown','explicit')),
 from_device_id varchar(80) NOT NULL DEFAULT '',
 to_device_id varchar(80) NOT NULL,
 from_reservation_id varchar(80) NOT NULL DEFAULT '',
 reservation_id varchar(80) NOT NULL,
 device_epoch bigint NOT NULL CHECK (device_epoch >= 0),
 from_state varchar(20) NOT NULL DEFAULT '',
 generation_before bigint NOT NULL DEFAULT 0 CHECK (generation_before >= 0),
 generation_after bigint CHECK (generation_after >= 0),
 loss_permille bigint CHECK (loss_permille BETWEEN 0 AND 1000),
 started_at timestamptz NOT NULL,
 resumed_at timestamptz,
 resume_ms bigint CHECK (resume_ms BETWEEN 0 AND 86400000),
 FOREIGN KEY (company_id, call_id) REFERENCES communication_calls(company_id, id) ON DELETE CASCADE
);
CREATE INDEX communication_call_transitions_person ON communication_call_transitions(call_id, user_id, started_at);
CREATE INDEX communication_call_transitions_started ON communication_call_transitions(started_at);
