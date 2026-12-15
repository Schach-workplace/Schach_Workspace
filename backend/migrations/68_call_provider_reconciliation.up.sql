ALTER TABLE communication_calls ADD COLUMN provider_room_sid varchar(80) NOT NULL DEFAULT '';
ALTER TABLE communication_calls ADD COLUMN provider_room_created_ms bigint NOT NULL DEFAULT 0;
ALTER TABLE communication_calls ADD COLUMN provider_generation bigint NOT NULL DEFAULT 0 CHECK(provider_generation >= 0);
ALTER TABLE communication_calls ADD COLUMN empty_since timestamptz;
ALTER TABLE communication_calls ADD COLUMN occupancy_checked_at timestamptz;
CREATE UNIQUE INDEX communication_calls_provider_room_sid ON communication_calls(provider_room_sid) WHERE provider_room_sid <> '';
CREATE INDEX communication_calls_occupancy_idx ON communication_calls(occupancy_checked_at) WHERE state = 'active';

CREATE TABLE communication_provider_events (
 provider varchar(40) NOT NULL CHECK(provider IN ('livekit')),
 event_id varchar(120) NOT NULL CHECK(event_id <> ''),
 kind varchar(60) NOT NULL,
 room varchar(120) NOT NULL DEFAULT '',
 room_sid varchar(80) NOT NULL DEFAULT '',
 call_id varchar(80) NOT NULL DEFAULT '',
 body_sha256 varchar(64) NOT NULL,
 outcome varchar(40) NOT NULL DEFAULT '',
 received_at timestamptz NOT NULL,
 processed_at timestamptz,
 PRIMARY KEY (provider, event_id)
);
