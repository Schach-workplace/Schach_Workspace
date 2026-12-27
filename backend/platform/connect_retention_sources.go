package platform

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
)

// T051.02: the content types under retention today.

// messageRetentionSource purges a message in place: the row stays as a
// tombstone (order, retry key), everything anyone wrote goes, with its
// revisions, search words, pins, saved messages, reactions, in-conversation
// records and actions. Work published from it (a task, an expense, an intake
// request) is an independent copy and is not touched (T051.04).
func messageRetentionSource() retentionSource {
	return retentionSource{Kind: "messages", Label: "Messages", Class: retainMessages, Table: "messages", Age: "substr(messages.created_at,1,19)", TextAge: true,
		Live: func(db *gorm.DB) *gorm.DB {
			return db.Model(&Message{}).Where("NOT messages.content_purged")
		},
		Purge: purgeMessageContent}
}

func purgeMessageContent(tx *gorm.DB, item retentionItem, c Conversation) error {
	var m Message
	if e := tx.First(&m, "company_id=? AND id=?", item.CompanyID, item.ID).Error; e != nil {
		return e
	}
	if e := tx.Model(&Message{}).Where("id=?", m.ID).Updates(map[string]any{"body": "", "format": "", "search_text": "", "removed": true, "content_purged": true, "reply_to_id": "", "mention_ids": "[]", "mention_all": false, "media_ids": "[]",
		"forward_conversation_id": "", "forward_message_id": "", "forward_sequence": 0, "forward_sender_id": "", "forward_created_at": "", "forward_omitted_media": 0}).Error; e != nil {
		return e
	}
	if !m.Removed {
		// T022: a purged message leaves its thread's count, newest reply and
		// participation (recomputed from live messages).
		if e := refreshThreadOf(tx, m.CompanyID, m.ConversationID, m.ID, m.ReplyToID); e != nil {
			return e
		}
	}
	if e := tx.Model(&MessageRevision{}).Where("message_id=?", m.ID).Updates(map[string]any{"body": "", "format": "", "removed": true}).Error; e != nil {
		return e
	}
	if e := tx.Model(&CommunicationBundleAction{}).Where("company_id=? AND anchor_message_id=?", m.CompanyID, m.ID).Update("title", "Expired action").Error; e != nil {
		return e
	}
	var records []CommunicationRecord
	if e := tx.Where("company_id=? AND anchor_message_id=?", m.CompanyID, m.ID).Find(&records).Error; e != nil {
		return e
	}
	for _, record := range records {
		if e := tx.Model(&record).Updates(map[string]any{"body": "", "title": "Expired communication record", "state": "closed", "options": "[]"}).Error; e != nil {
			return e
		}
		if e := tx.Model(&CommunicationRecordRevision{}).Where("record_id=?", record.ID).Updates(map[string]any{"body": "", "title": "Expired communication record", "options": "[]", "reason": ""}).Error; e != nil {
			return e
		}
		if e := tx.Model(&CommunicationRecipient{}).Where("record_id=?", record.ID).Update("response", "").Error; e != nil {
			return e
		}
	}
	for _, model := range []any{&CommunicationBookmark{}, &CommunicationPin{}, &CommunicationReaction{}} {
		if e := tx.Where("company_id=? AND message_id=?", m.CompanyID, m.ID).Delete(model).Error; e != nil {
			return e
		}
	}
	// The message's files end with it: access at once, bytes at the next
	// media cleanup (unless a hold on files keeps the bytes).
	if e := tx.Model(&CommunicationMedia{}).Where("company_id=? AND message_id=? AND state<>?", m.CompanyID, m.ID, "purged").Update("expires_at", nowString()).Error; e != nil {
		return e
	}
	return appendCommunicationEvent(tx, &conversationScope{CompanyID: m.CompanyID, Conversation: c}, eventContentExpired, m.ID, m.Sequence)
}

// fileRetentionSource purges files shared in messages once a file retention
// was chosen, by the age of their message. Without one, files keep expiring
// by their stamp alone (RunMediaCleanup), as before T051.
func (s *Server) fileRetentionSource() retentionSource {
	return retentionSource{Kind: "files", Label: "Files", Class: retainFiles, Table: "communication_media", Age: "substr(rm.created_at,1,19)", TextAge: true,
		Live: func(db *gorm.DB) *gorm.DB {
			return db.Model(&CommunicationMedia{}).Joins("JOIN messages rm ON rm.id=communication_media.message_id AND rm.company_id=communication_media.company_id").Where("communication_media.state<>?", "purged")
		},
		Applies: func(r effectiveRetention) bool { return r.filesManaged },
		Unexpired: func(now time.Time) (string, []any) {
			return "communication_media.expires_at>=?", []any{now.UTC().Format(time.RFC3339Nano)}
		},
		Purge: func(tx *gorm.DB, item retentionItem, _ Conversation) error {
			var m CommunicationMedia
			if e := tx.First(&m, "company_id=? AND id=?", item.CompanyID, item.ID).Error; e != nil {
				return e
			}
			if e := tx.Model(&m).Update("state", "purged").Error; e != nil {
				return e
			}
			// A transcript or summary derived from the file goes with it.
			return invalidateIntelligenceConversation(tx, item.CompanyID, item.ConversationID, m.MessageID, true)
		},
		After: func(ctx context.Context, item retentionItem) error {
			return s.deletePurgedMedia(ctx, CommunicationMedia{ID: item.ID, CompanyID: item.CompanyID})
		}}
}

// deletePurgedMedia removes the stored bytes of a purged file and, for an
// expired resumable upload (T047), its session and parts.
func (s *Server) deletePurgedMedia(ctx context.Context, row CommunicationMedia) error {
	if s.opts.MediaStore == nil {
		return nil
	}
	deleted := s.opts.MediaStore.Delete(withMediaCompany(ctx, row.CompanyID), row.ID)
	return errors.Join(deleted, s.abortPurgedUpload(ctx, row))
}

// keepsFilesLonger: the stamp of a file does not end it. A file retention was
// chosen, or files are kept forever, also those that were shared before with a
// stamp of 90 days.
func (r effectiveRetention) keepsFilesLonger() bool {
	return r.filesManaged || r.Files.Days >= keepForeverDays
}

// keepManagedFile reports whether a file past its stamp must stay: an active
// hold covers it, or a file retention chosen later keeps its live message's
// files for longer (the stamp is then moved).
func (s *Server) keepManagedFile(tx *gorm.DB, m CommunicationMedia, now time.Time) (bool, error) {
	if m.MessageID == "" {
		return s.keepBoardExportFile(tx, m, now)
	}
	if e := shareCompanyPolicy(tx, m.CompanyID); e != nil {
		return false, e
	}
	if held, e := retentionHeld(tx, m.CompanyID, m.ConversationID, "files", m.ID); e != nil || held {
		return held, e
	}
	r, e := s.roomRetention(tx, m.CompanyID, m.ConversationID)
	if e != nil || !r.keepsFilesLonger() {
		return false, e
	}
	var parents []Message
	if e := tx.Select("id", "removed", "content_purged", "created_at").Where("company_id=? AND id=?", m.CompanyID, m.MessageID).Limit(1).Find(&parents).Error; e != nil || len(parents) == 0 {
		return false, e
	}
	created, parsed := time.Parse(time.RFC3339Nano, parents[0].CreatedAt)
	if parsed != nil || parents[0].Removed || parents[0].ContentPurged {
		return false, nil
	}
	until := created.UTC().AddDate(0, 0, r.Files.Days)
	if !until.After(now) {
		return false, nil
	}
	return true, tx.Model(&CommunicationMedia{}).Where("id=?", m.ID).Update("expires_at", until.Format(time.RFC3339Nano)).Error
}

// keepBoardExportFile is keepManagedFile for a file without a message: a
// board export (T048) stays while a hold on board exports or files covers
// its export row, or while a file retention chosen later keeps it (the stamp
// is then moved). Any other file without a message is not kept.
func (s *Server) keepBoardExportFile(tx *gorm.DB, m CommunicationMedia, now time.Time) (bool, error) {
	var exports []ConnectBoardExport
	if e := tx.Where("company_id=? AND media_id=?", m.CompanyID, m.ID).Limit(1).Find(&exports).Error; e != nil || len(exports) == 0 {
		return false, e
	}
	x := exports[0]
	if e := shareCompanyPolicy(tx, m.CompanyID); e != nil {
		return false, e
	}
	for _, kind := range []string{"board_exports", "files"} {
		if held, e := retentionHeld(tx, x.CompanyID, x.ConversationID, kind, x.ID); e != nil || held {
			return held, e
		}
	}
	r, e := s.roomRetention(tx, x.CompanyID, x.ConversationID)
	if e != nil || !r.keepsFilesLonger() {
		return false, e
	}
	created, parsed := time.Parse(time.RFC3339Nano, x.CreatedAt)
	if parsed != nil {
		return false, nil
	}
	until := created.UTC().AddDate(0, 0, r.Files.Days)
	if !until.After(now) {
		return false, nil
	}
	return true, tx.Model(&CommunicationMedia{}).Where("id=?", m.ID).Update("expires_at", until.Format(time.RFC3339Nano)).Error
}

// scheduledRetentionSource deletes finished scheduled sends with their text
// once a message of that age would be gone (T027 keeps them 30 days).
func scheduledRetentionSource() retentionSource {
	return retentionSource{Kind: "scheduled_messages", Label: "Finished scheduled messages", Class: retainMessages, Table: "connect_scheduled_messages", Age: "connect_scheduled_messages.finished_at",
		Live: func(db *gorm.DB) *gorm.DB {
			return db.Model(&ConnectScheduledMessage{}).Where("connect_scheduled_messages.status<>? AND connect_scheduled_messages.finished_at IS NOT NULL", scheduleScheduled)
		},
		Purge: func(tx *gorm.DB, item retentionItem, _ Conversation) error {
			return tx.Where("company_id=? AND id=?", item.CompanyID, item.ID).Delete(&ConnectScheduledMessage{}).Error
		}}
}

// exportPurposeRetentionSource clears the free text of old export audits.
func exportPurposeRetentionSource() retentionSource {
	const expired = "Expired export purpose"
	return retentionSource{Kind: "export_purposes", Label: "Export purposes", Class: retainMessages, Table: "communication_export_audits", Age: "substr(communication_export_audits.created_at,1,19)", TextAge: true, Quiet: true,
		Live: func(db *gorm.DB) *gorm.DB {
			return db.Model(&CommunicationExportAudit{}).Where("communication_export_audits.purpose<>?", expired)
		},
		Purge: func(tx *gorm.DB, item retentionItem, _ Conversation) error {
			return tx.Model(&CommunicationExportAudit{}).Where("company_id=? AND id=?", item.CompanyID, item.ID).Update("purpose", expired).Error
		}}
}
