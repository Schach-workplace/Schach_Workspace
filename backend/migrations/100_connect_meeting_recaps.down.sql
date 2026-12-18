-- Tasks created from approved items stay: they are work records, and
-- communication_action_item_tasks (migration 87) still links them to the call.
DROP TABLE connect_meeting_recap_recipients;
DROP TABLE connect_meeting_recap_items;
DROP TABLE connect_meeting_recap_sources;
DROP TABLE connect_meeting_recaps;
DELETE FROM intelligence_publications WHERE job_id IN (SELECT id FROM intelligence_jobs WHERE operation = 'meeting_recap');
DELETE FROM intelligence_jobs WHERE operation = 'meeting_recap';
ALTER TABLE intelligence_jobs DROP CONSTRAINT intelligence_jobs_operation_check;
ALTER TABLE intelligence_jobs ADD CONSTRAINT intelligence_jobs_operation_check CHECK (operation IN ('transcript','summary','action_draft','report_explanation'));
