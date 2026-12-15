-- T014: independent bounded workers. The event actor lets push exclude the
-- sender. Each queue gets a dead-letter state and a fixed error class (never
-- error text). Email gets a claim lease. Jobs that scan business rows (missed
-- calls, call occupancy, media cleanup) record per-item backoff and dead
-- letters in communication_job_failures.
ALTER TABLE communication_events ADD COLUMN actor_id varchar(80) NOT NULL DEFAULT '';
ALTER TABLE communication_outboxes ADD COLUMN dead_lettered_at timestamptz;
ALTER TABLE communication_outboxes ADD COLUMN last_error varchar(40) NOT NULL DEFAULT '';
ALTER TABLE communication_pushes ADD COLUMN dead_lettered_at timestamptz;
ALTER TABLE communication_pushes ADD COLUMN last_error varchar(40) NOT NULL DEFAULT '';
ALTER TABLE communication_call_jobs ADD COLUMN dead_lettered_at timestamptz;
ALTER TABLE communication_call_jobs ADD COLUMN last_error varchar(40) NOT NULL DEFAULT '';
ALTER TABLE email_outbox ADD COLUMN lease_token varchar(80) NOT NULL DEFAULT '';
ALTER TABLE email_outbox ADD COLUMN dead_lettered_at timestamptz;
UPDATE email_outbox SET dead_lettered_at = next_attempt_at WHERE sent_at IS NULL AND attempts >= 8 AND length(body) > 0;
CREATE TABLE communication_job_failures (
 job varchar(40) NOT NULL CHECK(job IN ('missed_calls','call_occupancy','media_cleanup')),
 item_id varchar(80) NOT NULL CHECK(item_id <> ''),
 company_id varchar(80) NOT NULL DEFAULT '',
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts >= 0),
 retry_at timestamptz NOT NULL,
 dead_lettered_at timestamptz,
 last_error varchar(40) NOT NULL DEFAULT '',
 PRIMARY KEY (job, item_id)
);
CREATE INDEX communication_outbox_dead_letters ON communication_outboxes(dead_lettered_at) WHERE dead_lettered_at IS NOT NULL;
CREATE INDEX communication_push_dead_letters ON communication_pushes(dead_lettered_at) WHERE dead_lettered_at IS NOT NULL;
CREATE INDEX communication_call_job_dead_letters ON communication_call_jobs(dead_lettered_at) WHERE dead_lettered_at IS NOT NULL;
CREATE INDEX email_outbox_dead_letters ON email_outbox(dead_lettered_at) WHERE dead_lettered_at IS NOT NULL;
CREATE INDEX communication_job_failures_dead_letters ON communication_job_failures(dead_lettered_at) WHERE dead_lettered_at IS NOT NULL;
