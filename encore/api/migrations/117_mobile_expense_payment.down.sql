DELETE FROM attention_pushes WHERE item_id IN (SELECT id FROM attention_items WHERE kind='expense_payment');
DELETE FROM attention_deliveries WHERE item_id IN (SELECT id FROM attention_items WHERE kind='expense_payment');
DELETE FROM attention_reminders WHERE item_id IN (SELECT id FROM attention_items WHERE kind='expense_payment');
DELETE FROM attention_items WHERE kind='expense_payment';
ALTER TABLE attention_items
 DROP CONSTRAINT attention_items_kind_check,
 ADD CONSTRAINT attention_items_kind_check CHECK(kind IN ('task_review','expense_review','decision','intake_triage','deadline','saved_reminder','blocker','update','report_ready','receipt_review','duplicate_review','reconciliation_review'));
