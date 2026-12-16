-- T029.04: join timing and bounded WebRTC statistics per call participant.
-- communication_call_media is the summary of a person's current reservation:
-- decoded first audio/video (as opposed to T028's subscription-level
-- first_audio_at/first_video_at), client-measured join durations and the
-- latest selected ICE route class. communication_call_stats holds rate-limited
-- samples of a closed field set: no address, port, candidate id, SSRC or SDP.
-- Samples are deleted after 30 days by the call stats retention job.
CREATE TABLE communication_call_media (
 call_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 company_id varchar(80) NOT NULL,
 reservation_id varchar(80) NOT NULL DEFAULT '',
 first_audio_decoded_at timestamptz,
 first_video_decoded_at timestamptz,
 signaling_ms bigint CHECK (signaling_ms BETWEEN 0 AND 600000),
 media_active_ms bigint CHECK (media_active_ms BETWEEN 0 AND 600000),
 first_audio_ms bigint CHECK (first_audio_ms BETWEEN 0 AND 600000),
 first_video_ms bigint CHECK (first_video_ms BETWEEN 0 AND 600000),
 candidate_type varchar(10) NOT NULL DEFAULT '' CHECK (candidate_type IN ('','host','srflx','prflx','relay')),
 protocol varchar(10) NOT NULL DEFAULT '' CHECK (protocol IN ('','udp','tcp')),
 relay_protocol varchar(10) NOT NULL DEFAULT '' CHECK (relay_protocol IN ('','udp','tcp','tls')),
 stats_at timestamptz,
 stats_count bigint NOT NULL DEFAULT 0 CHECK (stats_count >= 0),
 updated_at timestamptz NOT NULL,
 PRIMARY KEY (call_id, user_id),
 FOREIGN KEY (company_id, call_id) REFERENCES communication_calls(company_id, id) ON DELETE CASCADE
);
CREATE TABLE communication_call_stats (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 call_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 reservation_id varchar(80) NOT NULL DEFAULT '',
 kind varchar(10) NOT NULL CHECK (kind IN ('join','interval','final')),
 candidate_type varchar(10) NOT NULL DEFAULT '' CHECK (candidate_type IN ('','host','srflx','prflx','relay')),
 protocol varchar(10) NOT NULL DEFAULT '' CHECK (protocol IN ('','udp','tcp')),
 relay_protocol varchar(10) NOT NULL DEFAULT '' CHECK (relay_protocol IN ('','udp','tcp','tls')),
 quality varchar(10) NOT NULL DEFAULT '' CHECK (quality IN ('','excellent','good','poor','lost','unknown')),
 rtt_ms bigint CHECK (rtt_ms BETWEEN 0 AND 60000),
 jitter_ms bigint CHECK (jitter_ms BETWEEN 0 AND 60000),
 loss_permille bigint CHECK (loss_permille BETWEEN 0 AND 1000),
 in_kbps bigint CHECK (in_kbps BETWEEN 0 AND 100000),
 out_kbps bigint CHECK (out_kbps BETWEEN 0 AND 100000),
 frame_rate bigint CHECK (frame_rate BETWEEN 0 AND 240),
 frame_height bigint CHECK (frame_height BETWEEN 0 AND 4320),
 concealed_permille bigint CHECK (concealed_permille BETWEEN 0 AND 1000),
 signaling_ms bigint CHECK (signaling_ms BETWEEN 0 AND 600000),
 media_active_ms bigint CHECK (media_active_ms BETWEEN 0 AND 600000),
 first_audio_ms bigint CHECK (first_audio_ms BETWEEN 0 AND 600000),
 first_video_ms bigint CHECK (first_video_ms BETWEEN 0 AND 600000),
 created_at timestamptz NOT NULL,
 FOREIGN KEY (company_id, call_id) REFERENCES communication_calls(company_id, id) ON DELETE CASCADE
);
CREATE INDEX communication_call_stats_call ON communication_call_stats(call_id, created_at);
CREATE INDEX communication_call_stats_created ON communication_call_stats(created_at);
