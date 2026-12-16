package platform

import (
	"context"
	"database/sql/driver"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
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
	RootID            string `gorm:"primaryKey;size:80;index:communication_threads_activity,priority:4"`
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

// threadFollowsSQL is follows() over a communication_thread_follows row
// aliased f, for list queries. TestThreadFollowRuleSQLMatchesGo checks that
// the two agree on every row shape; change them together.
const threadFollowsSQL = "(f.state = 'following' OR (f.state = '' AND (f.participated OR f.mentioned)))"

// CommunicationThreadBackfill (one row, id 1) records that every thread
// written before migration 78 has its summary and follow rows
// (RunThreadBackfill). Until then the thread list says it is incomplete and
// the follow rule derives unfilled threads from their messages.
type CommunicationThreadBackfill struct {
	ID          int    `gorm:"primaryKey;autoIncrement:false"`
	CompletedAt string `gorm:"not null"`
}

func (CommunicationThreadBackfill) TableName() string { return "communication_thread_backfill" }

func migrateCommunicationThreads(db *gorm.DB) error {
	if e := db.AutoMigrate(&CommunicationThread{}, &CommunicationThreadTag{}, &CommunicationThreadFollow{}, &CommunicationThreadBackfill{}); e != nil {
		return e
	}
	// SQLite: run the same batched backfill the worker runs, to completion,
	// once. On PostgreSQL the worker (or cmd/migrate -thread-backfill) runs it
	// after the online index exists.
	if db.Dialector.Name() == "postgres" {
		return nil
	}
	_, e := BackfillThreads(context.Background(), db, nil)
	return e
}

// threadFacts is what the live messages of one thread say: the single source
// of truth for summaries and implicit follow. Removed messages do not count
// (the same rule T026 applied): a removed reply leaves the count and the
// newest-reply data, and authoring or being mentioned in it no longer
// follows the thread. A removed root does not make its author take part.
type threadFacts struct {
	root              Message
	replyCount        int64
	lastReplySequence int64
	lastReplyAt       string
	participated      map[string]bool
	mentioned         map[string]bool
	// own is the newest sequence of each participant's own live message.
	own map[string]int64
}

func (f *threadFacts) add(sender string, sequence int64, mentions []string) {
	// T052: an external author follows no thread (no unread state, no push).
	if sender != "" && !isExternalGuestID(sender) {
		f.participated[sender] = true
		f.own[sender] = max(f.own[sender], sequence)
	}
	for _, uid := range mentions {
		if uid != "" && uid != sender {
			f.mentioned[uid] = true
		}
	}
}

// summary is the thread row the facts describe (without resolved state).
func (f *threadFacts) summary(cid string) CommunicationThread {
	return CommunicationThread{CompanyID: cid, ConversationID: f.root.ConversationID, RootID: f.root.ID, RootSequence: f.root.Sequence,
		ReplyCount: f.replyCount, LastReplySequence: f.lastReplySequence, LastReplyAt: f.lastReplyAt,
		ActivitySequence: max(f.root.Sequence, f.lastReplySequence), Revision: 1}
}

// followRows are the follow rows the facts give a thread that has none: one
// per person taking part or mentioned, no explicit choice, read up to the
// person's own newest message.
func (f *threadFacts) followRows(cid, now string) []CommunicationThreadFollow {
	out := []CommunicationThreadFollow{}
	for _, uid := range f.users() {
		out = append(out, CommunicationThreadFollow{CompanyID: cid, ConversationID: f.root.ConversationID, RootID: f.root.ID, UserID: uid,
			Participated: f.participated[uid], Mentioned: f.mentioned[uid], ReadSequence: f.own[uid], UpdatedAt: now})
	}
	return out
}

// users lists everyone the facts make take part or mentioned, sorted.
func (f *threadFacts) users() []string {
	seen := map[string]bool{}
	out := []string{}
	for _, set := range []map[string]bool{f.participated, f.mentioned} {
		for uid := range set {
			if !seen[uid] {
				seen[uid] = true
				out = append(out, uid)
			}
		}
	}
	sort.Strings(out)
	return out
}

// loadThreadFacts reads the live replies of roots (messages of one room) in
// one query.
func loadThreadFacts(tx *gorm.DB, cid, conversationID string, roots []Message) (map[string]*threadFacts, error) {
	out := map[string]*threadFacts{}
	ids := make([]string, 0, len(roots))
	for _, r := range roots {
		f := &threadFacts{root: r, participated: map[string]bool{}, mentioned: map[string]bool{}, own: map[string]int64{}}
		if !r.Removed {
			f.add(r.SenderID, r.Sequence, r.MentionIDs)
		}
		out[r.ID] = f
		ids = append(ids, r.ID)
	}
	if len(ids) == 0 {
		return out, nil
	}
	var replies []Message
	if e := tx.Select("id", "reply_to_id", "sender_id", "mention_ids", "sequence", "created_at").
		Where("company_id = ? AND conversation_id = ? AND reply_to_id <> '' AND reply_to_id IN ? AND removed = ?", cid, conversationID, ids, false).
		Order("sequence").Find(&replies).Error; e != nil {
		return nil, e
	}
	for _, m := range replies {
		f := out[m.ReplyToID]
		if f == nil {
			continue
		}
		f.replyCount++
		f.lastReplySequence, f.lastReplyAt = m.Sequence, m.CreatedAt
		f.add(m.SenderID, m.Sequence, m.MentionIDs)
	}
	return out, nil
}

// loadThread returns the summary row of a root, or a zero row (Revision 0)
// when the root has no row yet.
func loadThread(tx *gorm.DB, cid, rootID string) (CommunicationThread, error) {
	var t CommunicationThread
	e := tx.Where("company_id = ? AND root_id = ?", cid, rootID).First(&t).Error
	if e == gorm.ErrRecordNotFound {
		return CommunicationThread{}, nil
	}
	return t, e
}

// rebuildThread stores what the root's live messages say (threadFacts): the
// summary row (created when missing; resolved state and revision kept) and
// every person's participation and mention flags. Explicit follow choices
// and read positions are kept; a new row starts read at the person's own
// newest message. Callers hold the room row lock (sends, edits, retention
// and the backfill all take it), so a thread is never rebuilt concurrently.
func rebuildThread(tx *gorm.DB, cid string, root Message) (CommunicationThread, error) {
	all, e := loadThreadFacts(tx, cid, root.ConversationID, []Message{root})
	if e != nil {
		return CommunicationThread{}, e
	}
	return storeThreadFacts(tx, cid, all[root.ID])
}

// storeThreadFacts is rebuildThread with the facts already loaded (the
// backfill loads a room's roots at once). A thread row it creates has no
// follow rows yet, so their rows are inserted in one statement.
func storeThreadFacts(tx *gorm.DB, cid string, f *threadFacts) (CommunicationThread, error) {
	root := f.root
	now := nowString()
	fresh := f.summary(cid)
	t, e := loadThread(tx, cid, root.ID)
	if e != nil {
		return t, e
	}
	created := false
	if t.Revision == 0 {
		fresh.UpdatedAt = now
		res := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&fresh)
		if res.Error != nil {
			return t, res.Error
		}
		if res.RowsAffected == 1 {
			t, created = fresh, true
		} else if t, e = loadThread(tx, cid, root.ID); e != nil {
			return t, e
		}
	}
	if t.ReplyCount != fresh.ReplyCount || t.LastReplySequence != fresh.LastReplySequence || t.LastReplyAt != fresh.LastReplyAt || t.ActivitySequence != fresh.ActivitySequence {
		if e := tx.Model(&CommunicationThread{}).Where("company_id = ? AND root_id = ?", cid, root.ID).Updates(map[string]any{
			"reply_count": fresh.ReplyCount, "last_reply_sequence": fresh.LastReplySequence, "last_reply_at": fresh.LastReplyAt,
			"activity_sequence": fresh.ActivitySequence, "updated_at": now,
		}).Error; e != nil {
			return t, e
		}
		t.ReplyCount, t.LastReplySequence, t.LastReplyAt, t.ActivitySequence = fresh.ReplyCount, fresh.LastReplySequence, fresh.LastReplyAt, fresh.ActivitySequence
	}
	have := map[string]bool{}
	if !created {
		var rows []CommunicationThreadFollow
		if e := tx.Where("company_id = ? AND root_id = ?", cid, root.ID).Find(&rows).Error; e != nil {
			return t, e
		}
		for _, row := range rows {
			have[row.UserID] = true
			p, m := f.participated[row.UserID], f.mentioned[row.UserID]
			if row.Participated != p || row.Mentioned != m {
				if e := tx.Model(&CommunicationThreadFollow{}).Where("company_id = ? AND root_id = ? AND user_id = ?", cid, root.ID, row.UserID).
					Updates(map[string]any{"participated": p, "mentioned": m, "updated_at": now}).Error; e != nil {
					return t, e
				}
			}
		}
	}
	missing := []CommunicationThreadFollow{}
	for _, row := range f.followRows(cid, now) {
		if !have[row.UserID] {
			missing = append(missing, row)
		}
	}
	if len(missing) > 0 {
		if e := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&missing).Error; e != nil {
			return t, e
		}
	}
	return t, nil
}

// ensureThread returns the summary row of root, building it from the root's
// messages when missing (a thread from before migration 78 is then filled
// at its first follow, read or topic change).
func ensureThread(tx *gorm.DB, cid string, root Message) (CommunicationThread, error) {
	t, e := loadThread(tx, cid, root.ID)
	if e != nil || t.Revision > 0 {
		return t, e
	}
	return rebuildThread(tx, cid, root)
}

// touchThreadFollow loads (or starts) a person's row for a thread, applies
// change and stores it. Callers hold the room row lock.
func touchThreadFollow(tx *gorm.DB, cid, conversationID, rootID, uid string, change func(*CommunicationThreadFollow)) error {
	if uid == "" || isExternalGuestID(uid) {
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

// recordThreadReply updates the thread of parent for a new reply (already
// written) in the send transaction. A thread without a row (the first reply,
// or a thread from before migration 78 the backfill has not reached) is
// built from its messages; otherwise counts and flags move incrementally.
// Replying again ends an explicit unfollow; a mention never overrides one.
func recordThreadReply(tx *gorm.DB, cid string, reply, parent Message) error {
	t, e := loadThread(tx, cid, parent.ID)
	if e != nil {
		return e
	}
	if t.Revision == 0 {
		if _, e := rebuildThread(tx, cid, parent); e != nil {
			return e
		}
	} else {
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
		for _, uid := range reply.MentionIDs {
			if uid == "" || uid == reply.SenderID {
				continue
			}
			if e := touchThreadFollow(tx, cid, parent.ConversationID, parent.ID, uid, markMentioned); e != nil {
				return e
			}
		}
	}
	return touchThreadFollow(tx, cid, parent.ConversationID, parent.ID, reply.SenderID, func(f *CommunicationThreadFollow) {
		f.Participated = true
		if f.State == threadUnfollowed {
			f.State = ""
		}
		if f.ReadSequence < reply.Sequence {
			f.ReadSequence = reply.Sequence
		}
	})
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
	_, e := rebuildThread(tx, a.CompanyID, m)
	return e
}

// refreshThreadOf recomputes, from the live messages, the thread a message
// belongs to after it was edited (mentions), removed or purged: called after
// the message row is written. parentID is the message's reply_to_id before
// the change. A root is refreshed only when it already has a row.
func refreshThreadOf(tx *gorm.DB, cid, conversationID, messageID, parentID string) error {
	rootID := parentID
	if rootID == "" {
		t, e := loadThread(tx, cid, messageID)
		if e != nil || t.Revision == 0 {
			return e
		}
		rootID = messageID
	}
	var root Message
	if e := tx.Where("company_id = ? AND conversation_id = ? AND id = ?", cid, conversationID, rootID).First(&root).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return nil
		}
		return e
	}
	_, e := rebuildThread(tx, cid, root)
	return e
}

// threadState is one thread as the follow rule and summaries see it.
type threadState struct {
	thread CommunicationThread
	// stored: thread and follows come from the tables; otherwise they are
	// derived from facts (a thread the backfill has not reached yet).
	stored  bool
	facts   *threadFacts
	follows map[string]CommunicationThreadFollow
}

// loadThreadStates is the one place that reads thread follow state, for
// roots (messages of one room). Roots with a summary row use the stored
// rows; roots without one (written before migration 78 and not yet
// backfilled) are derived from their live messages by the rule rebuildThread
// stores, so every answer is the same before and after the backfill.
// userID limits follow rows to one person ("" for everyone).
func loadThreadStates(tx *gorm.DB, cid, conversationID string, roots []Message, userID string) (map[string]*threadState, error) {
	out := map[string]*threadState{}
	if len(roots) == 0 {
		return out, nil
	}
	ids := make([]string, 0, len(roots))
	for _, r := range roots {
		ids = append(ids, r.ID)
	}
	var rows []CommunicationThread
	if e := tx.Where("company_id = ? AND conversation_id = ? AND root_id IN ?", cid, conversationID, ids).Find(&rows).Error; e != nil {
		return nil, e
	}
	stored := []string{}
	for _, t := range rows {
		out[t.RootID] = &threadState{thread: t, stored: true, follows: map[string]CommunicationThreadFollow{}}
		stored = append(stored, t.RootID)
	}
	if len(stored) > 0 {
		q := tx.Where("company_id = ? AND conversation_id = ? AND root_id IN ?", cid, conversationID, stored)
		if userID != "" {
			q = q.Where("user_id = ?", userID)
		}
		var follows []CommunicationThreadFollow
		if e := q.Find(&follows).Error; e != nil {
			return nil, e
		}
		for _, f := range follows {
			out[f.RootID].follows[f.UserID] = f
		}
	}
	missing := []Message{}
	for _, r := range roots {
		if out[r.ID] == nil {
			missing = append(missing, r)
		}
	}
	facts, e := loadThreadFacts(tx, cid, conversationID, missing)
	if e != nil {
		return nil, e
	}
	for _, r := range missing {
		f := facts[r.ID]
		st := &threadState{thread: f.summary(cid), facts: f, follows: map[string]CommunicationThreadFollow{}}
		if f.replyCount == 0 {
			// No live reply: not a thread yet (the backfill writes no row
			// for it either), so nobody follows it.
			out[r.ID] = st
			continue
		}
		// Exactly the rows the backfill (and rebuildThread) would write, read
		// position included, so unread is the same before and after it.
		for _, row := range f.followRows(cid, "") {
			if userID == "" || row.UserID == userID {
				st.follows[row.UserID] = row
			}
		}
		out[r.ID] = st
	}
	return out, nil
}

// threadReaderAllowed reports whether uid can read rootSequence in room c and
// receives the room's delivery right now: active company membership, an
// unsuspended account and the T020 window (bans included).
func threadReaderAllowed(tx *gorm.DB, c Conversation, uid string, rootSequence int64) (bool, error) {
	w, e := threadReaderWindow(tx, c, uid)
	if e != nil {
		return false, e
	}
	return w.Allowed && w.Deliver && rootSequence >= w.From, nil
}

// threadReaderWindow is uid's current T020 window in room c (bans
// included), or the zero window (nothing allowed) without an active company
// membership or with a suspended account.
func threadReaderWindow(tx *gorm.DB, c Conversation, uid string) (roomWindow, error) {
	var m Membership
	if e := tx.Where("company_id = ? AND user_id = ? AND active = ?", c.CompanyID, uid, true).First(&m).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return roomWindow{}, nil
		}
		return roomWindow{}, e
	}
	var u User
	if e := tx.Where("id = ?", uid).First(&u).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return roomWindow{}, nil
		}
		return roomWindow{}, e
	}
	if u.Suspended {
		return roomWindow{}, nil
	}
	var row *ConversationMember
	var cm ConversationMember
	e := tx.Where("company_id = ? AND conversation_id = ? AND user_id = ?", c.CompanyID, c.ID, uid).First(&cm).Error
	if e != nil && e != gorm.ErrRecordNotFound {
		return roomWindow{}, e
	}
	if e == nil {
		row = &cm
	}
	banned := false
	if c.Public {
		if banned, e = roomBanned(tx, c.CompanyID, c.ID, uid); e != nil {
			return roomWindow{}, e
		}
	}
	return resolveRoomWindow(c, row, banned), nil
}

// threadRootFor loads a live (not removed) top-level root and its room for
// the follow predicate; ok is false when there is nothing to follow.
func threadRootFor(tx *gorm.DB, companyID, conversationID, rootID string) (Message, Conversation, bool, error) {
	var root Message
	var c Conversation
	if e := tx.Where("company_id = ? AND conversation_id = ? AND id = ?", companyID, conversationID, rootID).First(&root).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return root, c, false, nil
		}
		return root, c, false, e
	}
	if root.Removed || root.ReplyToID != "" {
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

// isThreadFollower is THE thread follow predicate (T022.02): userID follows
// the thread of rootID when the root is live and top-level, the user can read
// it and receives the room's delivery now (T020 window, bans, company
// membership, account state), and the follow rule holds (follows(): an
// explicit follow, or no explicit choice and the user authored the root,
// replied or was mentioned in a live root or reply). An explicit unfollow
// wins until the user replies again. Errors fail closed (false).
func isThreadFollower(tx *gorm.DB, companyID, conversationID, rootID, userID string) (bool, error) {
	root, c, ok, e := threadRootFor(tx, companyID, conversationID, rootID)
	if e != nil || !ok {
		return false, e
	}
	states, e := loadThreadStates(tx, companyID, conversationID, []Message{root}, userID)
	if e != nil {
		return false, e
	}
	if !states[root.ID].follows[userID].follows() {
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
	states, e := loadThreadStates(tx, companyID, conversationID, []Message{root}, "")
	if e != nil {
		return out, e
	}
	users := []string{}
	for uid, row := range states[root.ID].follows {
		if row.follows() {
			users = append(users, uid)
		}
	}
	sort.Strings(users)
	for _, uid := range users {
		allowed, e := threadReaderAllowed(tx, c, uid, root.Sequence)
		if e != nil {
			return []string{}, e
		}
		if allowed {
			out = append(out, uid)
		}
	}
	return out, nil
}

// followedThreadPositions is the batched form of isThreadFollower: for each
// root in roots that userID follows right now it gives the user's thread
// read position (replies after it are new to them). Like isThreadFollower it
// applies the user's current window itself: active company membership, an
// unsuspended account, T020 delivery and the history floor of the ROOT (a
// root from before a removal and re-add, or before a from_join rejoin, is
// not followed even though its follow row survives). The reply that asks
// must still be checked against the window by the caller (T026's inbox
// scope and scopedMessage do). Fails closed.
func followedThreadPositions(tx *gorm.DB, companyID, conversationID, userID string, roots []string) (map[string]int64, error) {
	out := map[string]int64{}
	if len(roots) == 0 || userID == "" {
		return out, nil
	}
	var c Conversation
	if e := tx.Where("company_id = ? AND id = ?", companyID, conversationID).First(&c).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return out, nil
		}
		return map[string]int64{}, e
	}
	w, e := threadReaderWindow(tx, c, userID)
	if e != nil {
		return map[string]int64{}, e
	}
	if !w.Allowed || !w.Deliver {
		return out, nil
	}
	var live []Message
	if e := tx.Where("company_id = ? AND conversation_id = ? AND id IN ? AND removed = ? AND reply_to_id = '' AND sequence >= ?", companyID, conversationID, roots, false, w.From).Find(&live).Error; e != nil {
		return map[string]int64{}, e
	}
	states, e := loadThreadStates(tx, companyID, conversationID, live, userID)
	if e != nil {
		return map[string]int64{}, e
	}
	for id, st := range states {
		if row := st.follows[userID]; row.follows() {
			out[id] = row.ReadSequence
		}
	}
	return out, nil
}

// followedThreadRoots is followedThreadPositions as a set.
func followedThreadRoots(tx *gorm.DB, companyID, conversationID, userID string, roots []string) (map[string]bool, error) {
	positions, e := followedThreadPositions(tx, companyID, conversationID, userID, roots)
	out := map[string]bool{}
	for id := range positions {
		out[id] = true
	}
	return out, e
}

// followedReply reports whether a reply at sequence in the thread of root is
// a new reply in a thread its reader follows (positions from
// followedThreadPositions): following starts from the follow row's read
// position, so it matches the thread's unread count.
func followedReply(positions map[string]int64, root string, sequence int64) bool {
	position, ok := positions[root]
	return ok && root != "" && sequence > position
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
	states, e := loadThreadStates(tx, a.CompanyID, a.Conversation.ID, roots, a.UserID)
	if e != nil {
		return nil, e
	}
	ids := make([]string, 0, len(roots))
	stored := []string{}
	for _, r := range roots {
		ids = append(ids, r.ID)
		if states[r.ID].stored {
			stored = append(stored, r.ID)
		}
	}
	tags := map[string][]string{}
	var tagRows []CommunicationThreadTag
	if e := tx.Where("company_id = ? AND conversation_id = ? AND root_id IN ?", a.CompanyID, a.Conversation.ID, ids).Order("tag").Find(&tagRows).Error; e != nil {
		return nil, e
	}
	for _, g := range tagRows {
		tags[g.RootID] = append(tags[g.RootID], g.Tag)
	}
	// Participants, most recent first: stored rows, or the facts of a
	// thread the backfill has not reached.
	participants := map[string][]string{}
	if len(stored) > 0 {
		var rows []CommunicationThreadFollow
		if e := tx.Where("company_id = ? AND conversation_id = ? AND root_id IN ? AND participated = ?", a.CompanyID, a.Conversation.ID, stored, true).Order("updated_at DESC, user_id").Find(&rows).Error; e != nil {
			return nil, e
		}
		for _, f := range rows {
			if len(participants[f.RootID]) < threadParticipants {
				participants[f.RootID] = append(participants[f.RootID], f.UserID)
			}
		}
	}
	for _, r := range roots {
		if st := states[r.ID]; !st.stored {
			users := make([]string, 0, len(st.facts.participated))
			for uid := range st.facts.participated {
				users = append(users, uid)
			}
			sort.Slice(users, func(i, j int) bool { return st.facts.own[users[i]] > st.facts.own[users[j]] })
			participants[r.ID] = users[:min(len(users), threadParticipants)]
		}
	}
	var member ConversationMember
	if e := tx.Where("company_id = ? AND conversation_id = ? AND user_id = ?", a.CompanyID, a.Conversation.ID, a.UserID).First(&member).Error; e != nil && e != gorm.ErrRecordNotFound {
		return nil, e
	}
	// Unread: replies by others after the reader's position, per followed root.
	positions := map[string]int64{}
	for _, r := range roots {
		st := states[r.ID]
		f := st.follows[a.UserID]
		if !a.Deliver || !f.follows() || st.thread.LastReplySequence == 0 {
			continue
		}
		positions[r.ID] = max(f.ReadSequence, member.ReadSequence, a.HistoryFromSequence-1)
	}
	unread, e := countThreadUnread(tx, a, positions)
	if e != nil {
		return nil, e
	}
	for _, r := range roots {
		st := states[r.ID]
		t, f := st.thread, st.follows[a.UserID]
		s := ThreadSummary{
			RootID: r.ID, ReplyCount: t.ReplyCount, LastReplySequence: t.LastReplySequence, LastReplyAt: t.LastReplyAt,
			ParticipantIDs: participants[r.ID], Following: a.Deliver && f.follows(), FollowState: f.followState(), Unread: unread[r.ID],
			ReadSequence: max(f.ReadSequence, member.ReadSequence), Tags: tags[r.ID], Resolved: t.Resolved, Revision: t.Revision,
			Forum: a.Conversation.Layout == layoutForum, CanFollow: a.Deliver, CanEdit: canEditForumTopic(a, r),
		}
		if !a.Deliver {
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

// countThreadUnread counts, per root, the live replies by others after that
// root's position (and inside the reader's window), in one grouped query,
// capped at threadUnreadCap each.
func countThreadUnread(tx *gorm.DB, a *conversationScope, positions map[string]int64) (map[string]int64, error) {
	out := map[string]int64{}
	if len(positions) == 0 {
		return out, nil
	}
	roots := make([]string, 0, len(positions))
	for id := range positions {
		roots = append(roots, id)
	}
	sort.Strings(roots)
	parts := make([]string, 0, len(roots))
	args := make([]any, 0, 2*len(roots)+5)
	for _, id := range roots {
		parts = append(parts, "SELECT CAST(? AS VARCHAR(80)) AS root_id, CAST(? AS BIGINT) AS position")
		args = append(args, id, positions[id])
	}
	args = append(args, a.CompanyID, a.Conversation.ID, a.HistoryFromSequence, a.UserID, false)
	var rows []struct {
		RootID string
		Unread int64
	}
	if e := tx.Raw("SELECT m.reply_to_id AS root_id, COUNT(*) AS unread FROM messages m JOIN ("+strings.Join(parts, " UNION ALL ")+") p ON m.reply_to_id = p.root_id"+
		" WHERE m.company_id = ? AND m.conversation_id = ? AND m.reply_to_id <> '' AND m.sequence > p.position AND m.sequence >= ? AND m.sender_id <> ? AND m.removed = ?"+
		" GROUP BY m.reply_to_id", args...).Scan(&rows).Error; e != nil {
		return nil, e
	}
	for _, row := range rows {
		out[row.RootID] = min(row.Unread, threadUnreadCap)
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

// topicRoot is threadRoot for follow, read and topic changes: only a
// top-level message has a thread (a reply never becomes a topic).
func topicRoot(tx *gorm.DB, a *conversationScope, id string) (Message, error) {
	m, e := threadRoot(tx, a, id)
	if e == nil && m.ReplyToID != "" {
		return m, missing()
	}
	return m, e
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
		root, e := topicRoot(tx, a, r.PathValue("mid"))
		if e != nil {
			return e
		}
		if !a.Deliver {
			return &apiError{403, "forbidden", "Join this channel to follow its threads.", nil}
		}
		t, e := ensureThread(tx, a.CompanyID, root)
		if e != nil {
			return e
		}
		latest := t.LastReplySequence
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
		root, e := topicRoot(tx, a, r.PathValue("mid"))
		if e != nil {
			return e
		}
		// A thread from before migration 78 is filled at its first read.
		t, e := ensureThread(tx, a.CompanyID, root)
		if e != nil {
			return e
		}
		position := min(input.Sequence, max(t.LastReplySequence, root.Sequence))
		{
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
		root, e := topicRoot(tx, a, r.PathValue("mid"))
		if e != nil {
			return e
		}
		if a.Conversation.Layout != layoutForum {
			return invalid("Tags and resolved status belong to forum topics.")
		}
		if !canEditForumTopic(a, root) {
			return denied()
		}
		t, e := ensureThread(tx, a.CompanyID, root)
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
		before, beforeRoot, e := s.parseCommunicationCursorKey(a, query.Get("cursor"), "threads")
		if e != nil {
			return e
		}
		if filter == "following" && !a.Deliver {
			return nil
		}
		q := tx.Table("communication_threads t").Select("t.*").
			Joins("JOIN messages m ON m.company_id = t.company_id AND m.conversation_id = t.conversation_id AND m.id = t.root_id").
			Where("t.company_id = ? AND t.conversation_id = ? AND t.root_sequence >= ? AND m.sequence >= ? AND m.removed = ? AND m.reply_to_id = ''", a.CompanyID, a.Conversation.ID, a.HistoryFromSequence, a.HistoryFromSequence, false)
		if filter == "following" {
			q = q.Joins("JOIN communication_thread_follows f ON f.company_id = t.company_id AND f.root_id = t.root_id AND f.user_id = ?", a.UserID).
				Where(threadFollowsSQL)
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
			// Activity, then root id: a strict keyset that never skips a tie.
			q = q.Where("(t.activity_sequence < ? OR (t.activity_sequence = ? AND t.root_id < ?))", before, before, beforeRoot)
		}
		var threads []CommunicationThread
		if e := q.Order("t.activity_sequence DESC, t.root_id DESC").Limit(threadListPageSize + 1).Find(&threads).Error; e != nil {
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
		last := threads[len(threads)-1]
		cursor = s.makeCommunicationCursorKey(a, last.ActivitySequence, last.RootID, "threads")
		return nil
	})
	if e != nil {
		return e
	}
	// complete is false while threads written before migration 78 are still
	// being backfilled: some of them may be missing from the list meanwhile.
	return respond(w, 200, map[string]any{"threads": out, "cursor": cursor, "hasMore": hasMore, "complete": s.threadsBackfilled(r.Context())})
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
