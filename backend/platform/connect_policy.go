package platform

import (
	"encoding/json"
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T051.01: the company's Connect policy and the optional per-room override.
//
// Other features READ the policy only through the helpers below and never
// cache it:
//
//	companyPolicy(tx, companyID)              the company row, or its defaults
//	policy.guestLinkDeadline(created, end)    when a guest link stops working
//	s.roomRetention(tx, companyID, roomID)    effective days per class
//	s.messageRetentionDays(tx, cid, roomID)   the messages class alone
//	retentionHeld(tx, cid, room, kind, item)  an active hold covers the item
//	canEditPolicy(role, editor)               role governance
//
// No row means "nobody has set anything": every helper then answers with the
// deployment defaults, which is the behaviour from before T051.

const (
	maxRetentionDays       = 3650
	policyRecordingMaxDays = 90 // T002.03: for less, never for longer
	// keepForeverDays means "never deleted by age" (owner, 27 December 2026):
	// messages and files stay unless an administrator chooses a time. It is a
	// real number of days on purpose, a hundred years: whoever counts with it
	// keeps the content, and no caller can take it for "delete at once".
	keepForeverDays           = 36500
	minGuestLinkMinutes       = 5
	maxGuestLinkPolicyMinutes = 30 * 24 * 60
	maxGuestLinkPolicyUses    = maxGuestLinkUses
)

// ConnectCompanyPolicy is one company's policy (migration 99). A nil
// retention is the deployment default. Boolean and role columns carry no
// GORM default on purpose: GORM would replace an explicit false with it.
type ConnectCompanyPolicy struct {
	CompanyID              string `gorm:"primaryKey;size:80"`
	MessageRetentionDays   *int   `gorm:"type:integer"`
	FileRetentionDays      *int   `gorm:"type:integer"`
	RecordingRetentionDays *int   `gorm:"type:integer"`
	// FilesManaged: a file retention was chosen at least once, so files
	// follow the policy by age. Until then they expire only by the
	// expires_at stamped when they were sent.
	FilesManaged        bool      `gorm:"not null"`
	GuestsAllowed       bool      `gorm:"not null"`
	GuestLinkMaxMinutes *int      `gorm:"type:integer"`
	GuestLinkMaxUses    *int      `gorm:"type:integer"`
	RetentionEditor     string    `gorm:"size:16;not null"`
	GuestEditor         string    `gorm:"size:16;not null"`
	HoldEditor          string    `gorm:"size:16;not null"`
	ExportEditor        string    `gorm:"size:16;not null"`
	Version             int64     `gorm:"not null"`
	UpdatedBy           string    `gorm:"size:80;not null"`
	UpdatedAt           time.Time `gorm:"not null"`
}

func (ConnectCompanyPolicy) TableName() string { return "connect_company_policies" }

// ConnectRoomPolicy is the optional override of one room.
type ConnectRoomPolicy struct {
	CompanyID              string    `gorm:"primaryKey;size:80"`
	ConversationID         string    `gorm:"primaryKey;size:80;index:connect_room_policies_conversation"`
	MessageRetentionDays   *int      `gorm:"type:integer"`
	FileRetentionDays      *int      `gorm:"type:integer"`
	RecordingRetentionDays *int      `gorm:"type:integer"`
	FilesManaged           bool      `gorm:"not null"`
	Version                int64     `gorm:"not null"`
	UpdatedBy              string    `gorm:"size:80;not null"`
	UpdatedAt              time.Time `gorm:"not null"`
}

func (ConnectRoomPolicy) TableName() string { return "connect_room_policies" }

// ConnectRetentionHold pauses automatic deletion. Empty ConversationID is
// the whole company, empty Kind every content type, empty ItemID every item.
// A hold never grants anyone access to what it keeps.
type ConnectRetentionHold struct {
	ID             string     `gorm:"primaryKey;size:80"`
	CompanyID      string     `gorm:"size:80;not null;index:connect_retention_holds_active,priority:1,where:released_at IS NULL"`
	ConversationID string     `gorm:"size:80;not null;index:connect_retention_holds_active,priority:2"`
	Kind           string     `gorm:"size:40;not null"`
	ItemID         string     `gorm:"size:80;not null"`
	Reason         string     `gorm:"size:500;not null"`
	PlacedBy       string     `gorm:"size:80;not null"`
	PlacedAt       time.Time  `gorm:"not null"`
	ReleasedBy     string     `gorm:"size:80;not null"`
	ReleasedAt     *time.Time `gorm:""`
}

func (ConnectRetentionHold) TableName() string { return "connect_retention_holds" }

// ConnectRetentionLedger counts what the retention job deleted.
type ConnectRetentionLedger struct {
	CompanyID      string    `gorm:"primaryKey;size:80;index:connect_retention_ledger_day,priority:1"`
	ConversationID string    `gorm:"primaryKey;size:80"`
	Kind           string    `gorm:"primaryKey;size:40"`
	Day            string    `gorm:"primaryKey;size:10;index:connect_retention_ledger_day,priority:2"`
	Purged         int64     `gorm:"not null"`
	UpdatedAt      time.Time `gorm:"not null"`
}

func (ConnectRetentionLedger) TableName() string { return "connect_retention_ledger" }

// ConnectRetentionCursor is the resumable position and lease of a sweep.
type ConnectRetentionCursor struct {
	ID         string     `gorm:"primaryKey;size:40"`
	Position   string     `gorm:"size:80;not null"`
	LeaseToken string     `gorm:"size:80;not null"`
	LeaseUntil *time.Time `gorm:""`
	SweptAt    *time.Time `gorm:""`
	UpdatedAt  time.Time  `gorm:"not null"`
}

func (ConnectRetentionCursor) TableName() string { return "connect_retention_cursors" }

func connectPolicyModels() []any {
	return []any{&ConnectCompanyPolicy{}, &ConnectRoomPolicy{}, &ConnectRetentionHold{}, &ConnectRetentionLedger{}, &ConnectRetentionCursor{}, &ConnectAuditExport{}}
}

// companyPolicy reads the company's policy; without a row it is the default
// policy (version 0): guests as before, no override, admins may edit.
func companyPolicy(tx *gorm.DB, companyID string) (ConnectCompanyPolicy, error) {
	var rows []ConnectCompanyPolicy
	if e := tx.Where("company_id=?", companyID).Limit(1).Find(&rows).Error; e != nil {
		return ConnectCompanyPolicy{}, e
	}
	if len(rows) == 1 {
		return rows[0], nil
	}
	return defaultCompanyPolicy(companyID), nil
}

func defaultCompanyPolicy(companyID string) ConnectCompanyPolicy {
	return ConnectCompanyPolicy{CompanyID: companyID, GuestsAllowed: true, RetentionEditor: "admin", GuestEditor: "admin", HoldEditor: "admin", ExportEditor: "admin", UpdatedAt: time.Now().UTC()}
}

// lockCompanyPolicy reads the policy for a change, creating the default row
// first so that two first changes serialize on it. The row disappears again
// when the change is refused and rolls back.
func lockCompanyPolicy(tx *gorm.DB, companyID string) (ConnectCompanyPolicy, error) {
	row := defaultCompanyPolicy(companyID)
	if e := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; e != nil {
		return row, e
	}
	row = ConnectCompanyPolicy{}
	return row, lockCommunicationRow(tx, "UPDATE").First(&row, "company_id=?", companyID).Error
}

// shareCompanyPolicy share-locks the policy row, so a decision made under the
// room lock also waits for, or is seen by, a change of the company policy or
// a company-wide hold (both take the row for update). Order: room, then
// policy. A company without a policy gets its default row first (version 0,
// the same meaning as no row): a lock on no row would fence nothing, and the
// insert itself waits for another session creating the row.
func shareCompanyPolicy(tx *gorm.DB, companyID string) error {
	for range 2 {
		var rows []ConnectCompanyPolicy
		if e := lockCommunicationRow(tx, "SHARE").Where("company_id=?", companyID).Limit(1).Find(&rows).Error; e != nil || len(rows) == 1 {
			return e
		}
		row := defaultCompanyPolicy(companyID)
		if e := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; e != nil {
			return e
		}
	}
	return errors.New("company policy row could not be locked")
}

func roomPolicy(tx *gorm.DB, companyID, conversationID string) (ConnectRoomPolicy, error) {
	var rows []ConnectRoomPolicy
	if e := tx.Where("company_id=? AND conversation_id=?", companyID, conversationID).Limit(1).Find(&rows).Error; e != nil {
		return ConnectRoomPolicy{}, e
	}
	if len(rows) == 1 {
		return rows[0], nil
	}
	return ConnectRoomPolicy{CompanyID: companyID, ConversationID: conversationID}, nil
}

// canEditPolicy: company leadership at or above the policy's editor role.
func canEditPolicy(role, editor string) bool {
	return leadership(role) && in(editor, "admin", "ceo", "founder") && rank(role) >= rank(editor)
}

// guestLinkDeadline is when a guest link issued at createdAt, for a meeting
// ending at end, stops working under the company's policy. It is computed on
// every read, so a stricter policy also ends links issued before it. The
// zero time (always past) means guests are switched off.
func (p ConnectCompanyPolicy) guestLinkDeadline(createdAt, end time.Time) time.Time {
	if !p.GuestsAllowed {
		return time.Time{}
	}
	if p.GuestLinkMaxMinutes != nil {
		if limit := createdAt.Add(time.Duration(*p.GuestLinkMaxMinutes) * time.Minute); limit.Before(end) {
			return limit
		}
	}
	return end
}

// retentionClass groups content types that share one retention setting.
type retentionClass string

const (
	retainMessages    retentionClass = "messages"
	retainFiles       retentionClass = "files"
	retainRecordings  retentionClass = "recordings"
	retainTranscripts retentionClass = "transcripts"
)

// Where an effective retention comes from.
const (
	retentionFromRoom       = "room"
	retentionFromCompany    = "company"
	retentionFromDeployment = "deployment"
)

type retentionRule struct {
	Days   int    `json:"days"`
	Source string `json:"source"`
}

// effectiveRetention is what applies to one room now.
type effectiveRetention struct {
	Messages   retentionRule `json:"messages"`
	Files      retentionRule `json:"files"`
	Recordings retentionRule `json:"recordings"`
	// Transcripts of captions: the recording time that an administrator chose,
	// otherwise the time the people of the call were told (90 days).
	Transcripts retentionRule `json:"-"`
	// filesManaged: see ConnectCompanyPolicy.FilesManaged.
	filesManaged bool
}

func (r effectiveRetention) days(class retentionClass) int {
	switch class {
	case retainFiles:
		return r.Files.Days
	case retainRecordings:
		return r.Recordings.Days
	case retainTranscripts:
		return r.Transcripts.Days
	}
	return r.Messages.Days
}

// recordingRetentionDefault is the deployment's recording retention:
// RECORDING_RETENTION_DAYS (T044) when it is within 1..90, otherwise 10 days
// (owner, 27 December 2026).
func (s *Server) recordingRetentionDefault() int {
	if days := s.opts.RecordingRetentionDays; days >= 1 && days <= policyRecordingMaxDays {
		return days
	}
	return defaultRecordingRetentionDays
}

// recordingRetentionLimit is the longest time an administrator can choose:
// what the deployment names, otherwise 90 days.
func (s *Server) recordingRetentionLimit() int {
	if days := s.opts.RecordingRetentionDays; days >= 1 && days <= policyRecordingMaxDays {
		return days
	}
	return policyRecordingMaxDays
}

func pickRetention(room, company *int, deployment int) retentionRule {
	switch {
	case room != nil:
		return retentionRule{*room, retentionFromRoom}
	case company != nil:
		return retentionRule{*company, retentionFromCompany}
	}
	return retentionRule{deployment, retentionFromDeployment}
}

// resolveRetention folds room override, company value and deployment default.
func (s *Server) resolveRetention(company ConnectCompanyPolicy, room ConnectRoomPolicy) effectiveRetention {
	out := effectiveRetention{
		Messages:     pickRetention(room.MessageRetentionDays, company.MessageRetentionDays, s.opts.MessageRetentionDays),
		Files:        pickRetention(room.FileRetentionDays, company.FileRetentionDays, s.opts.MediaRetentionDays),
		Recordings:   pickRetention(room.RecordingRetentionDays, company.RecordingRetentionDays, s.recordingRetentionDefault()),
		Transcripts:  pickRetention(room.RecordingRetentionDays, company.RecordingRetentionDays, s.captionRetentionDays()),
		filesManaged: company.FilesManaged || room.FilesManaged,
	}
	if limit := s.recordingRetentionLimit(); out.Recordings.Days > limit {
		out.Recordings = retentionRule{limit, retentionFromDeployment}
	}
	if limit := s.captionRetentionDays(); out.Transcripts.Days > limit {
		out.Transcripts = retentionRule{limit, retentionFromDeployment}
	}
	return out
}

// roomRetention is the effective retention of one room. A read error is
// returned, never replaced by a default: a caller that deletes must stop.
func (s *Server) roomRetention(tx *gorm.DB, companyID, conversationID string) (effectiveRetention, error) {
	company, e := companyPolicy(tx, companyID)
	if e != nil {
		return effectiveRetention{}, e
	}
	room, e := roomPolicy(tx, companyID, conversationID)
	if e != nil {
		return effectiveRetention{}, e
	}
	return s.resolveRetention(company, room), nil
}

// messageRetentionDays is how long the room keeps messages, and everything
// that follows them (meeting chat, T002 decision of 2026-12-16).
func (s *Server) messageRetentionDays(tx *gorm.DB, companyID, conversationID string) (int, error) {
	r, e := s.roomRetention(tx, companyID, conversationID)
	return r.Messages.Days, e
}

// fileExpiry is the expires_at stamp of a file shared now in the room.
func (s *Server) fileExpiry(tx *gorm.DB, companyID, conversationID string, now time.Time) (string, error) {
	r, e := s.roomRetention(tx, companyID, conversationID)
	if e != nil {
		return "", e
	}
	return now.UTC().AddDate(0, 0, r.Files.Days).Format(time.RFC3339Nano), nil
}

// activeHoldSQL matches rows an active hold covers. room, item and kind are
// SQL expressions of the outer query; except leaves one hold out ("" none).
// A hold on any of the kinds counts.
func activeHoldSQL(company, room, item, except string, kinds ...string) (string, []any) {
	sql := "EXISTS (SELECT 1 FROM connect_retention_holds h WHERE h.company_id=" + company + " AND h.released_at IS NULL AND h.id<>? AND (h.conversation_id='' OR h.conversation_id=" + room + ") AND (h.kind='' OR h.kind IN ?) AND (h.item_id='' OR h.item_id=" + item + "))"
	return sql, []any{except, kinds}
}

// retentionHeld reports whether an active hold covers one item.
func retentionHeld(tx *gorm.DB, companyID, conversationID, kind, itemID string) (bool, error) {
	var n int64
	e := tx.Model(&ConnectRetentionHold{}).Where("company_id=? AND released_at IS NULL AND (conversation_id='' OR conversation_id=?) AND (kind='' OR kind=?) AND (item_id='' OR item_id=?)", companyID, conversationID, kind, itemID).Count(&n).Error
	return n > 0, e
}

// refuseHeldDelete stops a person deleting an item an active hold covers
// (any of kinds): a hold keeps content from its people too, not only from
// retention (reviews of T051 and T054). The policy lock serializes with a
// hold being placed.
func refuseHeldDelete(tx *gorm.DB, companyID, conversationID, itemID, what string, kinds ...string) error {
	if e := shareCompanyPolicy(tx, companyID); e != nil {
		return e
	}
	for _, kind := range kinds {
		if held, e := retentionHeld(tx, companyID, conversationID, kind, itemID); e != nil {
			return e
		} else if held {
			return &apiError{409, "on_hold", "This " + what + " is on hold and cannot be deleted.", nil}
		}
	}
	return nil
}

// optionalInt distinguishes an absent JSON field from an explicit null
// ("use the default").
type optionalInt struct {
	Set   bool
	Value *int
}

func (o *optionalInt) UnmarshalJSON(b []byte) error {
	o.Set = true
	return json.Unmarshal(b, &o.Value)
}

// apply writes the value over target when the field was sent.
func (o optionalInt) apply(target **int, low, high int, message string) error {
	if !o.Set {
		return nil
	}
	if o.Value != nil && (*o.Value < low || *o.Value > high) {
		return invalid(message)
	}
	*target = o.Value
	return nil
}
