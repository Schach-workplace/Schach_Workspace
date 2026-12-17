package platform

import (
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T052 integration: room notices the server posts as ordinary messages
// (T034 huddle and voice room threads, T044 recording notices and outcomes,
// T045 caption notices) tell members about calls, recordings and captions.
// An external guest has no part in any of that, so they are hidden from it.
//
// The marker is a row the server writes in the commit that posts the notice.
// It is never derived from the message's clientMessageId: a client chooses
// that one, so it could both hide its own message and fake nothing else.

const (
	noticeHuddle           = "huddle"
	noticeVoiceRoom        = "voice_room"
	noticeRecording        = "recording"
	noticeRecordingOutcome = "recording_outcome"
	noticeCaptions         = "captions"
)

// ConnectMessageNotice marks one server-posted notice message (migration 101).
type ConnectMessageNotice struct {
	MessageID string    `gorm:"primaryKey;size:80"`
	CompanyID string    `gorm:"size:80;not null"`
	Kind      string    `gorm:"size:24;not null"`
	CreatedAt time.Time `gorm:"not null"`
}

func (ConnectMessageNotice) TableName() string { return "connect_message_notices" }

// markNotice records that message is a server notice of kind. Idempotent.
func markNotice(tx *gorm.DB, companyID, messageID, kind string) error {
	return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&ConnectMessageNotice{MessageID: messageID, CompanyID: companyID, Kind: kind, CreatedAt: time.Now().UTC()}).Error
}

// noNoticeSQL filters a query on messages to everything but server notices.
const noNoticeSQL = "NOT EXISTS (SELECT 1 FROM connect_message_notices n WHERE n.message_id=messages.id)"

// noticeIDs returns which of ids are server notices.
func noticeIDs(tx *gorm.DB, ids []string) (map[string]bool, error) {
	out := map[string]bool{}
	if len(ids) == 0 {
		return out, nil
	}
	var rows []string
	if e := tx.Model(&ConnectMessageNotice{}).Where("message_id IN ?", ids).Pluck("message_id", &rows).Error; e != nil {
		return nil, e
	}
	for _, id := range rows {
		out[id] = true
	}
	return out, nil
}
