CREATE TABLE connect_meeting_occurrence_calls (
 occurrence_id varchar(80) NOT NULL REFERENCES connect_meeting_occurrences(id) ON DELETE CASCADE,
 call_id varchar(80) NOT NULL,
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 bound_at timestamptz NOT NULL,
 PRIMARY KEY (occurrence_id,call_id),
 FOREIGN KEY (company_id,call_id) REFERENCES communication_calls(company_id,id) ON DELETE CASCADE,
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
CREATE INDEX connect_meeting_occurrence_calls_order ON connect_meeting_occurrence_calls(company_id,occurrence_id,bound_at);
CREATE INDEX connect_meeting_occurrence_calls_call ON connect_meeting_occurrence_calls(company_id,call_id);

-- Preserve only known, room-scoped historical associations. Previously
-- overwritten call IDs cannot be reliably reconstructed.
INSERT INTO connect_meeting_occurrence_calls (occurrence_id,call_id,company_id,conversation_id,bound_at)
SELECT o.id, o.call_id, o.company_id, o.conversation_id, COALESCE(l.bound_at,o.start_at)
 FROM connect_meeting_occurrences o
 JOIN communication_calls c ON c.company_id=o.company_id AND c.conversation_id=o.conversation_id AND c.id=o.call_id
 LEFT JOIN connect_meeting_lobbies l ON l.company_id=o.company_id AND l.occurrence_id=o.id
 WHERE o.call_id<>'' AND c.mode='';
