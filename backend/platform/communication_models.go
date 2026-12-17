package platform

// Communication records never enter taskless company Activity/Notification rows.
type Conversation struct {
	ID             string `json:"id" gorm:"primaryKey;size:80;uniqueIndex:conversation_company_id"`
	CompanyID      string `json:"companyId" gorm:"index;uniqueIndex:conversation_company_id"`
	Title          string `json:"title"`
	Kind           string `json:"kind"`
	Public         bool   `json:"public"`
	PairKey        string `json:"-"`
	PeerID         string `json:"peerId,omitempty" gorm:"-"`
	PeerName       string `json:"peerName,omitempty" gorm:"-"`
	PostingBlocked bool   `json:"postingBlocked,omitempty" gorm:"-"`
	BlockedByYou   bool   `json:"blockedByYou,omitempty" gorm:"-"`
	// ExternalShared: someone outside the company can read this channel now,
	// or holds an open invitation to it (T052).
	ExternalShared bool   `json:"externalShared,omitempty" gorm:"-"`
	Forwarding     string `json:"forwarding"`
	Version        int64  `json:"version"`
	NextSequence   int64  `json:"-"`
	NextEvent      int64  `json:"-"`
	Archived       bool   `json:"archived"`
	CreatedBy      string `json:"createdBy"`
	CreatedAt      string `json:"createdAt"`
	// T019: placement and channel metadata. A nil space is a company room
	// (the default group); categories exist only inside a space. None of these
	// fields grants access. PostingPolicy "announcement" limits posting to the
	// room's owner and moderators.
	SpaceID       *string `json:"spaceId,omitempty" gorm:"size:80"`
	CategoryID    *string `json:"categoryId,omitempty" gorm:"size:80"`
	Topic         string  `json:"topic" gorm:"not null;default:''"`
	Description   string  `json:"description" gorm:"not null;default:''"`
	Icon          string  `json:"icon" gorm:"size:32;not null;default:''"`
	Position      int64   `json:"position" gorm:"not null;default:0"`
	PostingPolicy string  `json:"postingPolicy" gorm:"size:20;not null;default:open"`
	// T020 (T002.01): history a public channel member reads, "full" or
	// "from_join". Every other room keeps "full"; its floor comes from
	// membership (see joinHistoryFloor).
	HistoryVisibility string `json:"historyVisibility" gorm:"size:20;not null;default:full"`
	// T022 (migration 78): "chat" or "forum" (channels only; top-level
	// messages are topics) and the tags a forum offers its topics. Both are
	// omitted while unset so older builds see the same JSON.
	Layout    string     `json:"layout,omitempty" gorm:"size:20;not null;default:chat"`
	ForumTags stringList `json:"forumTags,omitempty" gorm:"type:jsonb;not null;default:'[]'"`
}
type ConversationMember struct {
	DisplayName         string `json:"displayName,omitempty" gorm:"-"`
	CompanyID           string `json:"-" gorm:"primaryKey;size:80"`
	ConversationID      string `json:"conversationId" gorm:"primaryKey;size:80"`
	UserID              string `json:"userId" gorm:"primaryKey;size:80"`
	Role                string `json:"role"`
	Active              bool   `json:"active"`
	HistoryFromSequence int64  `json:"historyFromSequence"`
	ReadSequence        int64  `json:"readSequence"`
	Epoch               int64  `json:"epoch"`
	// T020: set when the member left or was removed (an explicit unfollow);
	// cleared on rejoin. An inactive row without it only holds a public
	// reader's read position.
	LeftAt string `json:"-" gorm:"not null;default:''"`
}
type ConversationInterval struct {
	ID              string `json:"id" gorm:"primaryKey;size:80"`
	CompanyID       string `json:"-" gorm:"index"`
	ConversationID  string `json:"conversationId" gorm:"index"`
	UserID          string `json:"userId" gorm:"index"`
	FromSequence    int64  `json:"fromSequence"`
	ThroughSequence *int64 `json:"throughSequence"`
	JoinedAt        string `json:"joinedAt"`
	LeftAt          string `json:"leftAt"`
}
