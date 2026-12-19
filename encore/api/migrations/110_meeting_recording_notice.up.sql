-- Persist the recording policy so an existing consent-based recording keeps
-- its original access and withdrawal rules after an upgrade.
ALTER TABLE connect_call_recordings ADD COLUMN notice_only boolean NOT NULL DEFAULT false;

CREATE TABLE connect_call_recording_participants (
 recording_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 company_id varchar(80) NOT NULL,
 captured_at timestamptz NOT NULL,
 PRIMARY KEY (recording_id,user_id),
 FOREIGN KEY (company_id,recording_id) REFERENCES connect_call_recordings(company_id,id) ON DELETE CASCADE,
 FOREIGN KEY (company_id,user_id) REFERENCES memberships(company_id,user_id)
);
