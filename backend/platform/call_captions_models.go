package platform

import "time"

// T045 models (migration 98).

const (
	captionActive  = "active"
	captionEnded   = "ended"
	captionExpired = "expired"
	captionDeleted = "deleted"
)

// ConnectCaptionSession is one captions run of a call and, once ended, its
// transcript.
type ConnectCaptionSession struct {
	ID              string `gorm:"primaryKey;size:80"`
	CompanyID       string `gorm:"size:80;not null;uniqueIndex:connect_caption_sessions_retry,priority:1;index:connect_caption_sessions_room,priority:1"`
	ConversationID  string `gorm:"size:80;not null;index:connect_caption_sessions_room,priority:2"`
	CallID          string `gorm:"size:80;not null;index:connect_caption_sessions_call,priority:1"`
	OccurrenceID    string `gorm:"size:80;not null;default:''"`
	RequestedBy     string `gorm:"size:80;not null;uniqueIndex:connect_caption_sessions_retry,priority:2"`
	RetryKey        string `gorm:"size:100;not null;uniqueIndex:connect_caption_sessions_retry,priority:3"`
	State           string `gorm:"size:20;not null"`
	Reason          string `gorm:"size:40;not null;default:''"`
	Version         int64  `gorm:"not null;default:1"`
	Revision        int64  `gorm:"not null;default:0"`
	Language        string `gorm:"size:16;not null;default:''"`
	Engine          string `gorm:"size:200;not null;default:''"`
	HistorySequence int64  `gorm:"not null;default:0"`
	NoticeMessageID string `gorm:"size:80;not null;default:''"`
	LastSequence    int64  `gorm:"not null;default:0"`
	Gaps            int64  `gorm:"not null;default:0"`
	RetentionDays   int    `gorm:"not null"`
	LeaseToken      string `gorm:"size:80;not null;default:''"`
	LeaseUntil      *time.Time
	StartedAt       time.Time `gorm:"not null;index:connect_caption_sessions_room,priority:3;index:connect_caption_sessions_call,priority:2"`
	EndedAt         *time.Time
	ExpiresAt       *time.Time
	UpdatedAt       time.Time `gorm:"not null"`
}

func (ConnectCaptionSession) TableName() string { return "connect_caption_sessions" }

type ConnectCaptionConsent struct {
	SessionID string    `gorm:"primaryKey;size:80"`
	UserID    string    `gorm:"primaryKey;size:80"`
	CompanyID string    `gorm:"size:80;not null"`
	Decision  string    `gorm:"size:16;not null"`
	Source    string    `gorm:"size:16;not null"`
	Version   int64     `gorm:"not null;default:1"`
	DecidedAt time.Time `gorm:"not null"`
	// WithdrawnAt is when the person last declined (kept after they agree
	// again): the capture-time cut of everything said under an earlier grant.
	WithdrawnAt *time.Time
	// CapturedAt is when the person first became a capture target while
	// captions ran (T044's captured_at meaning); readers need it.
	CapturedAt *time.Time
}

func (ConnectCaptionConsent) TableName() string { return "connect_caption_consents" }

type ConnectCaptionSegment struct {
	ID             string    `gorm:"primaryKey;size:80"`
	CompanyID      string    `gorm:"size:80;not null"`
	SessionID      string    `gorm:"size:80;not null;uniqueIndex:connect_caption_segments_order,priority:1"`
	Sequence       int64     `gorm:"not null;uniqueIndex:connect_caption_segments_order,priority:2"`
	SpeakerID      string    `gorm:"size:80;not null"`
	ConsentVersion int64     `gorm:"not null"`
	ConsentState   string    `gorm:"size:16;not null"`
	StartMS        int64     `gorm:"column:start_ms;not null"`
	EndMS          int64     `gorm:"column:end_ms;not null"`
	Language       string    `gorm:"size:16;not null;default:''"`
	Revision       int64     `gorm:"not null;default:1"`
	Text           string    `gorm:"not null"`
	TextHash       string    `gorm:"size:64;not null"`
	CreatedAt      time.Time `gorm:"not null"`
	UpdatedAt      time.Time `gorm:"not null"`
}

func (ConnectCaptionSegment) TableName() string { return "connect_caption_segments" }

// ConnectCaptionRevision keeps every text a segment has had (T045.03).
type ConnectCaptionRevision struct {
	SegmentID string    `gorm:"primaryKey;size:80"`
	Revision  int64     `gorm:"primaryKey;autoIncrement:false"`
	CompanyID string    `gorm:"size:80;not null"`
	Source    string    `gorm:"size:16;not null"`
	EditorID  string    `gorm:"size:80;not null;default:''"`
	Text      string    `gorm:"not null"`
	TextHash  string    `gorm:"size:64;not null"`
	CreatedAt time.Time `gorm:"not null"`
}

func (ConnectCaptionRevision) TableName() string { return "connect_caption_revisions" }

type ConnectCaptionSettings struct {
	CompanyID string    `gorm:"primaryKey;size:80"`
	Enabled   bool      `gorm:"not null"`
	Version   int64     `gorm:"not null;default:1"`
	UpdatedBy string    `gorm:"size:80;not null"`
	UpdatedAt time.Time `gorm:"not null"`
}

func (ConnectCaptionSettings) TableName() string { return "connect_caption_settings" }
