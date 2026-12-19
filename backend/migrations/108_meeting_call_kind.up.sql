ALTER TABLE connect_meetings ADD COLUMN call_kind varchar(16) NOT NULL DEFAULT 'video' CHECK (call_kind IN ('audio', 'video'));

-- Existing instant meetings were created with an explicit room type. Their
-- bound call is authoritative for that choice. Scheduled meetings default to video.
UPDATE connect_meetings m SET call_kind = 'audio'
WHERE m.kind = 'instant' AND EXISTS (
    SELECT 1 FROM connect_meeting_occurrences o
    JOIN communication_calls c ON c.company_id = o.company_id AND c.id = o.call_id
    WHERE o.meeting_id = m.id AND o.company_id = m.company_id AND c.kind = 'audio'
);
