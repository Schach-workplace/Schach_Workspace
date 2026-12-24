-- A new kind of Inbox item: an approved expense waits for its payment. The
-- list only gets longer, so every existing row fits and the server from before
-- keeps working.
ALTER TABLE attention_items
 DROP CONSTRAINT attention_items_kind_check,
 ADD CONSTRAINT attention_items_kind_check CHECK(kind IN ('task_review','expense_review','decision','intake_triage','deadline','saved_reminder','blocker','update','report_ready','receipt_review','duplicate_review','reconciliation_review','expense_payment'));
