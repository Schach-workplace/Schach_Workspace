ALTER TABLE communication_events ADD COLUMN call_id varchar(80) NOT NULL DEFAULT '';
CREATE INDEX communication_events_call_id_idx ON communication_events(call_id) WHERE call_id <> '';

CREATE TABLE communication_call_declines (
 call_id varchar(80) NOT NULL REFERENCES communication_calls(id) ON DELETE CASCADE,
 user_id varchar(80) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 PRIMARY KEY (call_id, user_id)
);
CREATE INDEX communication_calls_incoming_idx ON communication_calls(company_id, created_at DESC) WHERE state = 'active';
