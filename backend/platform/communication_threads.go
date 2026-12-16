package platform

import (
	"database/sql/driver"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"unicode/utf8"

	"gorm.io/gorm"
)

// Connect 2.0 T022: threads, forum and follow.
//
// A thread is a root message and its direct replies (reply_to_id). Every
// read here goes through withCommunicationRead/withCommunicationTransaction
// and the T020 window (scopedMessage applies the history floor). A reply is
// always newer than its root, so a reader who can see a root can see every
// reply: reply counts, last-reply metadata, participants and unread counts
// are reported only for roots inside the reader's window and never cross a
// floor.
//
// Thread follow is per thread and separate from following a public channel
// (T020 join/leave). The single follow predicate is isThreadFollower; the
// set form is threadFollowers. T026 (notification center) calls them.

const (
	// Room layouts (conversations.layout). A forum is a channel whose
	// top-level messages are topics.
	layoutChat  = "chat"
	layoutForum = "forum"
	// Explicit thread follow choices (communication_thread_follows.state).
	threadFollowing  = "following"
	threadUnfollowed = "unfollowed"
	// Forum limits.
	maxForumTags      = 20
	maxForumTagLength = 24
	maxTopicTags      = 5
	// Thread list page and unread bounds.
	threadListPageSize = 50
	threadUnreadCap    = 999
	threadUnreadScan   = 5000
	threadParticipants = 5
)

// stringList is a JSON array column that is never stored as JSON null.
type stringList []string

func (l stringList) Value() (driver.Value, error) {
	if l == nil {
		return "[]", nil
	}
	b, e := json.Marshal([]string(l))
	return string(b), e
}

func (l *stringList) Scan(value any) error {
	var raw []byte
	switch v := value.(type) {
	case nil:
		*l = nil
		return nil
	case []byte:
		raw = v
	case string:
		raw = []byte(v)
	default:
		return fmt.Errorf("unsupported string list value %T", value)
	}
	var out []string
	if e := json.Unmarshal(raw, &out); e != nil {
		return e
	}
	*l = out
	return nil
}

// CommunicationThread is the summary of one thread root (migration 78).
type CommunicationThread struct {
	CompanyID         string `gorm:"primaryKey;size:80;index:communication_threads_activity,priority:1"`
	ConversationID    string `gorm:"size:80;not null;index:communication_threads_activity,priority:2"`
	RootID            string `gorm:"primaryKey;size:80"`
	RootSequence      int64  `gorm:"not null"`
	ReplyCount        int64  `gorm:"not null;default:0"`
	LastReplySequence int64  `gorm:"not null;default:0"`
	LastReplyAt       string `gorm:"not null;default:''"`
	ActivitySequence  int64  `gorm:"not null;index:communication_threads_activity,priority:3"`
	Resolved          bool   `gorm:"not null;default:false"`
	ResolvedBy        string `gorm:"size:80;not null;default:''"`
	ResolvedAt        string `gorm:"not null;default:''"`
	Revision          int64  `gorm:"not null;default:1"`
	UpdatedAt         string `gorm:"not null"`
}

// CommunicationThreadTag is one tag of a forum topic.
type CommunicationThreadTag struct {
	CompanyID      string `gorm:"primaryKey;size:80;index:communication_thread_tags_room,priority:1"`
	ConversationID string `gorm:"size:80;not null;index:communication_thread_tags_room,priority:2"`
	RootID         string `gorm:"primaryKey;size:80"`
	Tag            string `gorm:"primaryKey;size:24;index:communication_thread_tags_room,priority:3"`
}

// CommunicationThreadFollow is one person's relationship with one thread.
type CommunicationThreadFollow struct {
	CompanyID      string `gorm:"primaryKey;size:80;index:communication_thread_follows_user,priority:1"`
	ConversationID string `gorm:"size:80;not null;index:communication_thread_follows_user,priority:3"`
	RootID         string `gorm:"primaryKey;size:80"`
	UserID         string `gorm:"primaryKey;size:80;index:communication_thread_follows_user,priority:2"`
	State          string `gorm:"size:20;not null;default:''"`
	Participated   bool   `gorm:"not null;default:false"`
	Mentioned      bool   `gorm:"not null;default:false"`
	ReadSequence   int64  `gorm:"not null;default:0"`
	UpdatedAt      string `gorm:"not null"`
}

// follows is the follow predicate on one row: an explicit choice wins;
// without one, authoring the root, replying or being mentioned follows.
func (f CommunicationThreadFollow) follows() bool {
	switch f.State {
	case threadFollowing:
		return true
	case threadUnfollowed:
		return false
	}
	return f.Participated || f.Mentioned
}

// followState names the row for clients: "following" (explicit),
// "participating" (implicit), "unfollowed" (explicit) or "none".
func (f CommunicationThreadFollow) followState() string {
	switch {
	case f.State != "":
		return f.State
	case f.Participated || f.Mentioned:
		return "participating"
	}
	return "none"
}

func migrateCommunicationThreads(db *gorm.DB) error {
	fresh := !db.Migrator().HasTable(&CommunicationThread{})
	if e := db.AutoMigrate(&CommunicationThread{}, &CommunicationThreadTag{}, &CommunicationThreadFollow{}); e != nil {
		return e
	}
	if !fresh {
		return nil
	}
	// A database created before migration 78 (the PostgreSQL file carries
	// its own backfill) gets the summaries of threads that already exist.
	var replies []Message
	if e := db.Select("id", "company_id", "conversation_id", "sender_id", "reply_to_id", "sequence", "removed", "created_at", "mention_ids").Where("reply_to_id <> ''").Order("sequence").Find(&replies).Error; e != nil {
		return e
	}
	for _, r := range replies {
		e := db.Transaction(func(tx *gorm.DB) error {
			var parent Message
			if e := tx.Where("company_id = ? AND conversation_id = ? AND id = ?", r.CompanyID, r.ConversationID, r.ReplyToID).First(&parent).Error; e != nil {
				if e == gorm.ErrRecordNotFound {
					return nil
				}
				return e
			}
			return recordThreadReply(tx, r.CompanyID, r, parent)
		})
		if e != nil {
			return e
		}
	}
	return nil
}

// loadThread returns the summary row of a root, or a zero row (Revision 0)
// when the root has no thread yet.
func loadThread(tx *gorm.DB, cid, rootID string) (CommunicationThread, error) {
	var t CommunicationThread
	e := tx.Where("company_id = ? AND root_id = ?", cid, rootID).First(&t).Error
	if e == gorm.ErrRecordNotFound {
		return CommunicationThread{}, nil
	}
	return t, e
}

// ensureThread returns the summary row of root, creating it when missing.
func ensureThread(tx *gorm.DB, cid string, root Message) (CommunicationThread, bool, error) {
	t, e := loadThread(tx, cid, root.ID)
	if e != nil || t.Revision > 0 {
		return t, false, e
	}
	t = CommunicationThread{CompanyID: cid, ConversationID: root.ConversationID, RootID: root.ID, RootSequence: root.Sequence, ActivitySequence: root.Sequence, Revision: 1, UpdatedAt: nowString()}
	return t, true, tx.Create(&t).Error
}

// touchThreadFollow loads (or starts) a person's row for a thread, applies
// change and stores it. Callers hold the room row lock (every send and
// follow change is serialized per room).
func touchThreadFollow(tx *gorm.DB, cid, conversationID, rootID, uid string, change func(*CommunicationThreadFollow)) error {
	if uid == "" {
		return nil
	}
	var row CommunicationThreadFollow
	e := tx.Where("company_id = ? AND root_id = ? AND user_id = ?", cid, rootID, uid).First(&row).Error
	if e != nil && e != gorm.ErrRecordNotFound {
		return e
	}
	found := e == nil
	if !found {
		row = CommunicationThreadFollow{CompanyID: cid, ConversationID: conversationID, RootID: rootID, UserID: uid}
	}
	change(&row)
	row.UpdatedAt = nowString()
	if !found {
		return tx.Create(&row).Error
	}
	return tx.Model(&CommunicationThreadFollow{}).Where("company_id = ? AND root_id = ? AND user_id = ?", cid, rootID, uid).
		Updates(map[string]any{"state": row.State, "participated": row.Participated, "mentioned": row.Mentioned, "read_sequence": row.ReadSequence, "updated_at": row.UpdatedAt}).Error
}

func markMentioned(f *CommunicationThreadFollow) { f.Mentioned = true }

// recordThreadReply updates the thread of parent for a new reply in the send
// transaction: counts, activity and participation. Replying again ends an
// explicit unfollow; a mention never overrides one.
func recordThreadReply(tx *gorm.DB, cid string, reply, parent Message) error {
	t, created, e := ensureThread(tx, cid, parent)
	if e != nil {
		return e
	}
	count := t.ReplyCount
	if !reply.Removed {
		count++
	}
	if e := tx.Model(&CommunicationThread{}).Where("company_id = ? AND root_id = ?", cid, parent.ID).Updates(map[string]any{
		"reply_count": count, "last_reply_sequence": reply.Sequence, "last_reply_at": reply.CreatedAt,
		"activity_sequence": reply.Sequence, "updated_at": nowString(),
	}).Error; e != nil {
		return e
	}
	if created {
		if e := touchThreadFollow(tx, cid, parent.ConversationID, parent.ID, parent.SenderID, func(f *CommunicationThreadFollow) {
			f.Participated = true
			if f.ReadSequence < parent.Sequence {
				f.ReadSequence = parent.Sequence
			}
		}); e != nil {
			return e
		}
		if !parent.Removed {
			for _, uid := range parent.MentionIDs {
				if e := touchThreadFollow(tx, cid, parent.ConversationID, parent.ID, uid, markMentioned); e != nil {
					return e
				}
			}
		}
	}
	if e := touchThreadFollow(tx, cid, parent.ConversationID, parent.ID, reply.SenderID, func(f *CommunicationThreadFollow) {
		f.Participated = true
		if f.State == threadUnfollowed {
			f.State = ""
		}
		if f.ReadSequence < reply.Sequence {
			f.ReadSequence = reply.Sequence
		}
	}); e != nil {
		return e
	}
	for _, uid := range reply.MentionIDs {
		if uid == reply.SenderID {
			continue
		}
		if e := touchThreadFollow(tx, cid, parent.ConversationID, parent.ID, uid, markMentioned); e != nil {
			return e
		}
	}
	return nil
}

// recordThreadMessage is the send-path hook: a reply updates its parent's
// thread; a top-level message of a forum channel starts a topic.
func recordThreadMessage(tx *gorm.DB, a *conversationScope, m Message, parent *Message) error {
	if parent != nil {
		return recordThreadReply(tx, a.CompanyID, m, *parent)
	}
	if a.Conversation.Layout != layoutForum {
		return nil
	}
	if _, _, e := ensureThread(tx, a.CompanyID, m); e != nil {
		return e
	}
	if e := touchThreadFollow(tx, a.CompanyID, m.ConversationID, m.ID, m.SenderID, func(f *CommunicationThreadFollow) {
		f.Participated = true
		f.ReadSequence = m.Sequence
	}); e != nil {
		return e
	}
	for _, uid := range m.MentionIDs {
		if uid != m.SenderID {
			if e := touchThreadFollow(tx, a.CompanyID, m.ConversationID, m.ID, uid, markMentioned); e != nil {
				return e
			}
		}
	}
	return nil
}

// recordThreadRemoval keeps a thread's reply count when a reply is removed
// (by its author, a moderator or retention).
func recordThreadRemoval(tx *gorm.DB, cid string, m Message) error {
	if m.ReplyToID == "" {
		return nil
	}
	return tx.Model(&CommunicationThread{}).Where("company_id = ? AND root_id = ? AND reply_count > 0", cid, m.ReplyToID).
		Updates(map[string]any{"reply_count": gorm.Expr("reply_count - 1"), "updated_at": nowString()}).Error
}

// delivers reports whether room events reach this reader (the T020 window's
// Deliver): a member, or a reader of a full public channel who never left.
// Following a thread is a delivery choice, so it needs the same.
func (a *conversationScope) delivers() bool {
	if a.Joined {
		return true
	}
	return a.Conversation.Public && !a.previewOnly() && !a.LeftRoom
}

// threadReaderAllowed reports whether uid can read rootSequence in room c and
// receives the room's delivery right now: active company membership, an
// unsuspended account and the T020 window (bans included).
func threadReaderAllowed(tx *gorm.DB, c Conversation, uid string, rootSequence int64) (bool, error) {
	var m Membership
	if e := tx.Where("company_id = ? AND user_id = ? AND active = ?", c.CompanyID, uid, true).First(&m).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return false, nil
		}
		return false, e
	}
	var u User
	if e := tx.Where("id = ?", uid).First(&u).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return false, nil
		}
		return false, e
	}
	if u.Suspended {
		return false, nil
	}
	var row *ConversationMember
	var cm ConversationMember
	e := tx.Where("company_id = ? AND conversation_id = ? AND user_id = ?", c.CompanyID, c.ID, uid).First(&cm).Error
	if e != nil && e != gorm.ErrRecordNotFound {
		return false, e
	}
	if e == nil {
		row = &cm
	}
	banned := false
	if c.Public {
		if banned, e = roomBanned(tx, c.CompanyID, c.ID, uid); e != nil {
			return false, e
		}
	}
	w := resolveRoomWindow(c, row, banned)
	return w.Allowed && w.Deliver && rootSequence >= w.From, nil
}

// threadRootFor loads a live (not removed) root and its room for the
// follow predicate; ok is false when there is nothing to follow.
func threadRootFor(tx *gorm.DB, companyID, conversationID, rootID string) (Message, Conversation, bool, error) {
	var root Message
	var c Conversation
	if e := tx.Where("company_id = ? AND conversation_id = ? AND id = ?", companyID, conversationID, rootID).First(&root).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return root, c, false, nil
		}
		return root, c, false, e
	}
	if root.Removed {
		return root, c, false, nil
	}
	if e := tx.Where("company_id = ? AND id = ?", companyID, conversationID).First(&c).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return root, c, false, nil
		}
		return root, c, false, e
	}
	return root, c, true, nil
}

// isThreadFollower is THE thread follow predicate (T022.02; T026 calls it):
// userID follows the thread of rootID when the root is live, the user can
// read it and receives the room's delivery now (T020 window, bans, company
// membership, account state), and the user's thread row follows: an explicit
// follow, or no explicit choice and the user authored the root, replied or
// was mentioned in the root or a reply. An explicit unfollow wins until the
// user replies again. Errors fail closed (false).
func isThreadFollower(tx *gorm.DB, companyID, conversationID, rootID, userID string) (bool, error) {
	root, c, ok, e := threadRootFor(tx, companyID, conversationID, rootID)
	if e != nil || !ok {
		return false, e
	}
	var row CommunicationThreadFollow
	if e := tx.Where("company_id = ? AND conversation_id = ? AND root_id = ? AND user_id = ?", companyID, conversationID, rootID, userID).First(&row).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return false, nil
		}
		return false, e
	}
	if !row.follows() {
		return false, nil
	}
	return threadReaderAllowed(tx, c, userID, root.Sequence)
}

// threadFollowers is the set form of isThreadFollower: every user for whom
// the predicate holds, sorted. Each candidate is authorized like
// isThreadFollower (one window check per candidate).
func threadFollowers(tx *gorm.DB, companyID, conversationID, rootID string) ([]string, error) {
	out := []string{}
	root, c, ok, e := threadRootFor(tx, companyID, conversationID, rootID)
	if e != nil || !ok {
		return out, e
	}
	var rows []CommunicationThreadFollow
	if e := tx.Where("company_id = ? AND conversation_id = ? AND root_id = ?", companyID, conversationID, rootID).Order("user_id").Find(&rows).Error; e != nil {
		return out, e
	}
	for _, row := range rows {
		if !row.follows() {
			continue
		}
		allowed, e := threadReaderAllowed(tx, c, row.UserID, root.Sequence)
		if e != nil {
			return []string{}, e
		}
		if allowed {
			out = append(out, row.UserID)
		}
	}
	return out, nil
}

// followedThreadRoots is the batched follow-row form of isThreadFollower for
// callers that already apply the room window themselves (T026's inbox scope:
// current epochs, T020 delivery, history floor). For each live root in
// roots it says whether userID's thread row follows (explicit follow, or no
// explicit choice and authored, replied or mentioned). It does not re-check
// the window; callers without their own scope must use isThreadFollower.
// T026's followedThreads is meant to delegate here when T022 is merged.
func followedThreadRoots(tx *gorm.DB, companyID, conversationID, userID string, roots []string) (map[string]bool, error) {
	out := map[string]bool{}
	if len(roots) == 0 {
		return out, nil
	}
	var rows []CommunicationThreadFollow
	if e := tx.Table("communication_thread_follows AS f").
		Select("f.*").
		Joins("JOIN messages m ON m.company_id = f.company_id AND m.id = f.root_id AND m.conversation_id = f.conversation_id").
		Where("f.company_id = ? AND f.conversation_id = ? AND f.user_id = ? AND f.root_id IN ? AND m.removed = ?", companyID, conversationID, userID, roots, false).
		Find(&rows).Error; e != nil {
		return map[string]bool{}, e
	}
	for _, row := range rows {
		if row.follows() {
			out[row.RootID] = true
		}
	}
	return out, nil
}

// ThreadSummary is a thread as one reader may see it.
type ThreadSummary struct {
	RootID            string   `json:"rootId"`
	Root              *Message `json:"root,omitempty"`
	ReplyCount        int64    `json:"replyCount"`
	LastReplySequence int64    `json:"lastReplySequence"`
	LastReplyAt       string   `json:"lastReplyAt,omitempty"`
	ParticipantIDs    []string `json:"participantIds"`
	Following         bool     `json:"following"`
	// FollowState: "following", "participating", "unfollowed" or "none".
	FollowState string `json:"followState"`
	// Unread: replies by others after the reader's thread and room read
	// positions, only while the reader follows the thread.
	Unread       int64    `json:"unread"`
	ReadSequence int64    `json:"readSequence"`
	Tags         []string `json:"tags"`
	Resolved     bool     `json:"resolved"`
	ResolvedAt   string   `json:"resolvedAt,omitempty"`
	ResolvedBy   string   `json:"resolvedBy,omitempty"`
	Revision     int64    `json:"revision"`
	Forum        bool     `json:"forum"`
	CanFollow    bool     `json:"canFollow"`
	CanEdit      bool     `json:"canEdit"`
}

// canEditForumTopic: tags and resolved status of a forum topic, by its author
// (who may post) or a room owner or moderator. Viewers, archived rooms and
// blocked rooms never.
func canEditForumTopic(a *conversationScope, root Message) bool {
	if a.Conversation.Layout != layoutForum || root.Removed || !a.canParticipate() {
		return false
	}
	return a.canManage() || (root.SenderID == a.UserID && a.canPost())
}

// summarizeThreads builds the reader's summaries of roots (all inside the
// reader's window, not removed) in a constant number of queries.
func summarizeThreads(tx *gorm.DB, a *conversationScope, roots []Message) ([]ThreadSummary, error) {
	out := make([]ThreadSummary, 0, len(roots))
	if len(roots) == 0 {
		return out, nil
	}
	ids := make([]string, 0, len(roots))
	for _, r := range roots {
		ids = append(ids, r.ID)
	}
	threads := map[string]CommunicationThread{}
	var rows []CommunicationThread
	if e := tx.Where("company_id = ? AND conversation_id = ? AND root_id IN ?", a.CompanyID, a.Conversation.ID, ids).Find(&rows).Error; e != nil {
		return nil, e
	}
	for _, t := range rows {
		threads[t.RootID] = t
	}
	tags := map[string][]string{}
	var tagRows []CommunicationThreadTag
	if e := tx.Where("company_id = ? AND conversation_id = ? AND root_id IN ?", a.CompanyID, a.Conversation.ID, ids).Order("tag").Find(&tagRows).Error; e != nil {
		return nil, e
	}
	for _, g := range tagRows {
		tags[g.RootID] = append(tags[g.RootID], g.Tag)
	}
	var followRows []CommunicationThreadFollow
	if e := tx.Where("company_id = ? AND conversation_id = ? AND root_id IN ? AND (user_id = ? OR participated = ?)", a.CompanyID, a.Conversation.ID, ids, a.UserID, true).Order("updated_at DESC, user_id").Find(&followRows).Error; e != nil {
		return nil, e
	}
	mine := map[string]CommunicationThreadFollow{}
	participants := map[string][]string{}
	for _, f := range followRows {
		if f.UserID == a.UserID {
			mine[f.RootID] = f
		}
		if f.Participated && len(participants[f.RootID]) < threadParticipants {
			participants[f.RootID] = append(participants[f.RootID], f.UserID)
		}
	}
	var member ConversationMember
	if e := tx.Where("company_id = ? AND conversation_id = ? AND user_id = ?", a.CompanyID, a.Conversation.ID, a.UserID).First(&member).Error; e != nil && e != gorm.ErrRecordNotFound {
		return nil, e
	}
	delivers := a.delivers()
	// Unread: one bounded scan of the room tail after the lowest position.
	positions := map[string]int64{}
	low := int64(-1)
	for _, r := range roots {
		f, ok := mine[r.ID]
		if !delivers || !ok || !f.follows() || threads[r.ID].LastReplySequence == 0 {
			continue
		}
		p := max(f.ReadSequence, member.ReadSequence, a.HistoryFromSequence-1)
		positions[r.ID] = p
		if low < 0 || p < low {
			low = p
		}
	}
	unread := map[string]int64{}
	if low >= 0 {
		var tail []struct {
			ReplyToID string
			Sequence  int64
		}
		followed := make([]string, 0, len(positions))
		for id := range positions {
			followed = append(followed, id)
		}
		if e := tx.Model(&Message{}).Select("reply_to_id", "sequence").Where("company_id = ? AND conversation_id = ? AND sequence > ? AND sequence >= ? AND reply_to_id IN ? AND sender_id <> ? AND removed = ?", a.CompanyID, a.Conversation.ID, low, a.HistoryFromSequence, followed, a.UserID, false).Order("sequence").Limit(threadUnreadScan).Find(&tail).Error; e != nil {
			return nil, e
		}
		for _, row := range tail {
			if row.Sequence > positions[row.ReplyToID] && unread[row.ReplyToID] < threadUnreadCap {
				unread[row.ReplyToID]++
			}
		}
	}
	for _, r := range roots {
		t := threads[r.ID]
		f := mine[r.ID]
		following := delivers && f.follows()
		s := ThreadSummary{
			RootID: r.ID, ReplyCount: t.ReplyCount, LastReplySequence: t.LastReplySequence, LastReplyAt: t.LastReplyAt,
			ParticipantIDs: participants[r.ID], Following: following, FollowState: f.followState(), Unread: unread[r.ID],
			ReadSequence: max(f.ReadSequence, member.ReadSequence), Tags: tags[r.ID], Resolved: t.Resolved, Revision: t.Revision,
			Forum: a.Conversation.Layout == layoutForum, CanFollow: delivers, CanEdit: canEditForumTopic(a, r),
		}
		if !delivers {
			// A reader without delivery follows nothing (T020 unfollow).
			s.FollowState = "none"
		}
		if s.ParticipantIDs == nil {
			s.ParticipantIDs = []string{}
		}
		if s.Tags == nil {
			s.Tags = []string{}
		}
		if t.Resolved {
			s.ResolvedAt, s.ResolvedBy = t.ResolvedAt, t.ResolvedBy
		}
		if s.Revision == 0 {
			s.Revision = 1
		}
		out = append(out, s)
	}
	return out, nil
}

// threadRoot resolves the {mid} root of a thread request for the reader: a
// live message inside the reader's window. Anything else is not_found.
func threadRoot(tx *gorm.DB, a *conversationScope, id string) (Message, error) {
	m, e := scopedMessage(tx, a, id)
	if e != nil {
		return m, e
	}
	if m.Removed {
		return m, missing()
	}
	return m, nil
}

func threadSummaryFor(tx *gorm.DB, a *conversationScope, root Message) (ThreadSummary, error) {
	rows, e := summarizeThreads(tx, a, []Message{root})
	if e != nil {
		return ThreadSummary{}, e
	}
	return rows[0], nil
}

// followThread (POST .../messages/{mid}/thread/follow {"following":bool}) sets
// the reader's explicit choice. Anyone who can read the root and receives the
// room's delivery may follow, viewers and announcement readers included.
func (s *Server) followThread(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Following *bool `json:"following"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.Following == nil {
		return invalid("Choose whether to follow this thread.")
	}
	var summary ThreadSummary
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		root, e := threadRoot(tx, a, r.PathValue("mid"))
		if e != nil {
			return e
		}
		if !a.delivers() {
			return &apiError{403, "forbidden", "Join this channel to follow its threads.", nil}
		}
		if _, _, e := ensureThread(tx, a.CompanyID, root); e != nil {
			return e
		}
		var latest int64
		if e := tx.Model(&CommunicationThread{}).Select("last_reply_sequence").Where("company_id = ? AND root_id = ?", a.CompanyID, root.ID).Scan(&latest).Error; e != nil {
			return e
		}
		if e := touchThreadFollow(tx, a.CompanyID, a.Conversation.ID, root.ID, a.UserID, func(f *CommunicationThreadFollow) {
			if *input.Following {
				f.State = threadFollowing
				// Following starts from now: earlier replies are not unread.
				f.ReadSequence = max(f.ReadSequence, latest, root.Sequence)
			} else {
				f.State = threadUnfollowed
			}
		}); e != nil {
			return e
		}
		summary, e = threadSummaryFor(tx, a, root)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"thread": summary})
}

// readThread (POST .../messages/{mid}/thread/read {"sequence":n}) advances
// the reader's thread read position. It only moves forward and never past
// the thread's newest reply; the reader's other devices are told (T017.04).
func (s *Server) readThread(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Sequence int64 `json:"sequence"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.Sequence < 1 {
		return invalid("Send the sequence of the newest reply you have seen.")
	}
	var summary ThreadSummary
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		root, e := threadRoot(tx, a, r.PathValue("mid"))
		if e != nil {
			return e
		}
		t, e := loadThread(tx, a.CompanyID, root.ID)
		if e != nil {
			return e
		}
		position := min(input.Sequence, max(t.LastReplySequence, root.Sequence))
		if t.Revision > 0 {
			var current CommunicationThreadFollow
			e := tx.Where("company_id = ? AND root_id = ? AND user_id = ?", a.CompanyID, root.ID, a.UserID).First(&current).Error
			if e != nil && e != gorm.ErrRecordNotFound {
				return e
			}
			if position > current.ReadSequence {
				if e := touchThreadFollow(tx, a.CompanyID, a.Conversation.ID, root.ID, a.UserID, func(f *CommunicationThreadFollow) { f.ReadSequence = position }); e != nil {
					return e
				}
				if e := bumpReadSync(tx, a.CompanyID, []string{a.UserID}, "read_revision"); e != nil {
					return e
				}
			}
		}
		summary, e = threadSummaryFor(tx, a, root)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"thread": summary})
}

// normalizeTags trims and checks a tag list: unique (case-insensitively),
// 1–24 characters each, at most limit.
func normalizeTags(tags []string, limit int) ([]string, error) {
	if len(tags) > limit {
		return nil, invalid(fmt.Sprintf("Use at most %d tags.", limit))
	}
	out := make([]string, 0, len(tags))
	seen := map[string]bool{}
	for _, raw := range tags {
		tag := strings.TrimSpace(raw)
		n := utf8.RuneCountInString(tag)
		if !utf8.ValidString(tag) || n < 1 || len(tag) > maxForumTagLength || strings.ContainsAny(tag, "\r\n\t") {
			return nil, invalid(fmt.Sprintf("Tags need 1–%d characters.", maxForumTagLength))
		}
		key := strings.ToLower(tag)
		if seen[key] {
			return nil, invalid("Tags must be unique.")
		}
		seen[key] = true
		out = append(out, tag)
	}
	return out, nil
}

// updateThread (PATCH .../messages/{mid}/thread) sets a forum topic's tags
// (from the channel's tag set) and resolved status. Audited.
func (s *Server) updateThread(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedRevision int64     `json:"expectedRevision"`
		Tags             *[]string `json:"tags"`
		Resolved         *bool     `json:"resolved"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.Tags == nil && input.Resolved == nil {
		return invalid("Change the topic's tags or resolved status.")
	}
	var tags []string
	if input.Tags != nil {
		var e error
		if tags, e = normalizeTags(*input.Tags, maxTopicTags); e != nil {
			return e
		}
	}
	var summary ThreadSummary
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		root, e := threadRoot(tx, a, r.PathValue("mid"))
		if e != nil {
			return e
		}
		if a.Conversation.Layout != layoutForum {
			return invalid("Tags and resolved status belong to forum topics.")
		}
		if !canEditForumTopic(a, root) {
			return denied()
		}
		t, _, e := ensureThread(tx, a.CompanyID, root)
		if e != nil {
			return e
		}
		if input.ExpectedRevision != t.Revision {
			return conflict()
		}
		var before []string
		if e := tx.Model(&CommunicationThreadTag{}).Where("company_id = ? AND root_id = ?", a.CompanyID, root.ID).Order("tag").Pluck("tag", &before).Error; e != nil {
			return e
		}
		after := append([]string{}, before...)
		updates := map[string]any{"revision": t.Revision + 1, "updated_at": nowString()}
		if input.Tags != nil {
			offered := map[string]bool{}
			for _, tag := range a.Conversation.ForumTags {
				offered[tag] = true
			}
			for _, tag := range tags {
				if !offered[tag] {
					return invalid("Choose tags this forum offers.")
				}
			}
			if e := tx.Where("company_id = ? AND root_id = ?", a.CompanyID, root.ID).Delete(&CommunicationThreadTag{}).Error; e != nil {
				return e
			}
			for _, tag := range tags {
				if e := tx.Create(&CommunicationThreadTag{CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, RootID: root.ID, Tag: tag}).Error; e != nil {
					return e
				}
			}
			after = append([]string{}, tags...)
			sort.Strings(after)
		}
		resolved := t.Resolved
		if input.Resolved != nil {
			resolved = *input.Resolved
			updates["resolved"] = resolved
			if resolved && !t.Resolved {
				updates["resolved_by"], updates["resolved_at"] = a.UserID, nowString()
			} else if !resolved {
				updates["resolved_by"], updates["resolved_at"] = "", ""
			}
		}
		if e := tx.Model(&CommunicationThread{}).Where("company_id = ? AND root_id = ?", a.CompanyID, root.ID).Updates(updates).Error; e != nil {
			return e
		}
		// Audited like other room moderation (connectAudit); IDs and tags only.
		if e := connectAudit(tx, a.CompanyID, a.UserID, "thread:"+root.ID, "connect_thread_updated",
			map[string]any{"conversationId": a.Conversation.ID, "tags": before, "resolved": t.Resolved},
			map[string]any{"conversationId": a.Conversation.ID, "tags": after, "resolved": resolved, "moderator": root.SenderID != a.UserID}); e != nil {
			return e
		}
		summary, e = threadSummaryFor(tx, a, root)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"thread": summary})
}

// listThreads (GET .../conversations/{id}/threads) lists the room's threads
// newest activity first: roots inside the reader's window that are not
// removed, with at least one reply (every topic in a forum). filter=following
// keeps the threads the reader follows; tag and resolved filter forum topics.
func (s *Server) listThreads(w http.ResponseWriter, r *http.Request) error {
	query := r.URL.Query()
	filter, tag, resolved := query.Get("filter"), strings.TrimSpace(query.Get("tag")), query.Get("resolved")
	if !in(filter, "", "all", "following") || !in(resolved, "", "true", "false") || len(tag) > maxForumTagLength {
		return invalid("Filter threads by all or following, a tag and resolved true or false.")
	}
	out := []ThreadSummary{}
	cursor, hasMore := "", false
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		before, e := s.parseCommunicationCursor(a, query.Get("cursor"), "threads")
		if e != nil {
			return e
		}
		if filter == "following" && !a.delivers() {
			return nil
		}
		q := tx.Table("communication_threads t").Select("t.*").
			Joins("JOIN messages m ON m.company_id = t.company_id AND m.conversation_id = t.conversation_id AND m.id = t.root_id").
			Where("t.company_id = ? AND t.conversation_id = ? AND t.root_sequence >= ? AND m.sequence >= ? AND m.removed = ?", a.CompanyID, a.Conversation.ID, a.HistoryFromSequence, a.HistoryFromSequence, false)
		if filter == "following" {
			q = q.Joins("JOIN communication_thread_follows f ON f.company_id = t.company_id AND f.root_id = t.root_id AND f.user_id = ?", a.UserID).
				Where("(f.state = ? OR (f.state = ? AND (f.participated = ? OR f.mentioned = ?)))", threadFollowing, "", true, true)
		} else if a.Conversation.Layout != layoutForum {
			q = q.Where("t.reply_count > ?", 0)
		}
		if tag != "" {
			q = q.Where("EXISTS (SELECT 1 FROM communication_thread_tags g WHERE g.company_id = t.company_id AND g.root_id = t.root_id AND g.tag = ?)", tag)
		}
		if resolved != "" {
			q = q.Where("t.resolved = ?", resolved == "true")
		}
		if before > 0 {
			q = q.Where("t.activity_sequence < ?", before)
		}
		var threads []CommunicationThread
		if e := q.Order("t.activity_sequence DESC").Limit(threadListPageSize + 1).Find(&threads).Error; e != nil {
			return e
		}
		if hasMore = len(threads) > threadListPageSize; hasMore {
			threads = threads[:threadListPageSize]
		}
		if len(threads) == 0 {
			return nil
		}
		ids := make([]string, 0, len(threads))
		for _, t := range threads {
			ids = append(ids, t.RootID)
		}
		var roots []Message
		if e := tx.Where("company_id = ? AND conversation_id = ? AND id IN ? AND sequence >= ? AND removed = ?", a.CompanyID, a.Conversation.ID, ids, a.HistoryFromSequence, false).Find(&roots).Error; e != nil {
			return e
		}
		byID := map[string]Message{}
		for _, m := range projectMessages(tx, a, roots) {
			byID[m.ID] = m
		}
		ordered := make([]Message, 0, len(threads))
		for _, t := range threads {
			if m, ok := byID[t.RootID]; ok {
				ordered = append(ordered, m)
			}
		}
		summaries, e := summarizeThreads(tx, a, ordered)
		if e != nil {
			return e
		}
		for i := range summaries {
			root := byID[summaries[i].RootID]
			summaries[i].Root = &root
		}
		out = summaries
		cursor = s.makeCommunicationCursor(a, threads[len(threads)-1].ActivitySequence, "threads")
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"threads": out, "cursor": cursor, "hasMore": hasMore})
}

// messageAnchor (GET .../messages/{mid}/anchor) re-authorizes a jump target
// (T022.04): the message's sequence, whether it is removed and the visible
// parent it replies to. Outside the reader's window it is not_found, exactly
// like an ID that never existed.
func (s *Server) messageAnchor(w http.ResponseWriter, r *http.Request) error {
	var anchor map[string]any
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		m, e := scopedMessage(tx, a, r.PathValue("mid"))
		if e != nil {
			return e
		}
		m = projectMessage(tx, a, m)
		anchor = map[string]any{"messageId": m.ID, "conversationId": a.Conversation.ID, "sequence": m.Sequence, "removed": m.Removed, "replyToId": m.ReplyToID}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"anchor": anchor})
}

// validateForumSettings checks a requested layout and tag set.
func validateForumSettings(kind string, layout *string, tags *[]string) error {
	if layout != nil && !in(*layout, layoutChat, layoutForum) {
		return invalid("Choose a chat or forum layout.")
	}
	if layout != nil && *layout == layoutForum && kind != "channel" {
		return invalid("Only channels can be forums.")
	}
	if tags != nil {
		normalized, e := normalizeTags(*tags, maxForumTags)
		if e != nil {
			return e
		}
		*tags = normalized
	}
	return nil
}

func (s *Server) threadRoutes() {
	s.route("GET /api/companies/{cid}/conversations/{id}/threads", s.listThreads)
	s.route("PATCH /api/companies/{cid}/conversations/{id}/messages/{mid}/thread", s.updateThread)
	s.route("POST /api/companies/{cid}/conversations/{id}/messages/{mid}/thread/follow", s.followThread)
	s.route("POST /api/companies/{cid}/conversations/{id}/messages/{mid}/thread/read", s.readThread)
	s.route("GET /api/companies/{cid}/conversations/{id}/messages/{mid}/anchor", s.messageAnchor)
}
