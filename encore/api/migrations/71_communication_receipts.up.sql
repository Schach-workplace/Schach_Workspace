-- T017: delivery receipts and read sync. device_room_receipts holds the
-- monotonic device applied watermark per company, room, user, device and room
-- epoch (delivered, never read). communication_receipt_settings holds a
-- user's choice to share read receipts (no row shares). communication_read_syncs
-- holds per-user revisions the realtime gateway compares to tell a user's
-- devices that read state or visible receipts changed. Read state itself
-- stays in conversation_members.read_sequence; inbox acknowledgement stays in
-- communication_inboxes.read.
CREATE TABLE device_room_receipts (
 company_id text NOT NULL,
 conversation_id text NOT NULL,
 user_id text NOT NULL,
 device_id text NOT NULL,
 epoch bigint NOT NULL DEFAULT 0,
 applied_sequence bigint NOT NULL DEFAULT 0 CHECK(applied_sequence >= 0),
 updated_at text NOT NULL,
 PRIMARY KEY (company_id, conversation_id, user_id, device_id)
);
CREATE TABLE communication_receipt_settings (
 company_id text NOT NULL,
 user_id text NOT NULL,
 share_receipts boolean NOT NULL DEFAULT true,
 updated_at text NOT NULL,
 PRIMARY KEY (company_id, user_id)
);
CREATE TABLE communication_read_syncs (
 company_id text NOT NULL,
 user_id text NOT NULL,
 read_revision bigint NOT NULL DEFAULT 0 CHECK(read_revision >= 0),
 receipt_revision bigint NOT NULL DEFAULT 0 CHECK(receipt_revision >= 0),
 PRIMARY KEY (company_id, user_id)
);
