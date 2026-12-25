package platform

import (
	"database/sql"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"net/http"
	"sort"
	"time"
)

type conversationScope struct {
	Blocked             bool
	BlockedByViewer     bool
	CompanyID           string
	UserID              string
	Role                string
	HistoryFromSequence int64
	Version             int64
	Epoch               int64
	CompanyRole         string
	// AccessEpoch is the company membership access epoch the scope was
	// authorized with (T015: the gateway fences subscriptions on it).
	AccessEpoch        int64
	Conversation       Conversation
	activeCompanyUsers map[string]bool
	// appended is set when an event was appended through this scope.
	appended bool
	// postedMessage is set when the scope's user posted a message (T025:
	// their typing indicator in the room ends after the commit).
	postedMessage bool
	companyUsers  map[string]User
	// sessionHash is the authenticated session's token hash; replay cursors
	// are bound to it (T016) and it is never serialized.
	sessionHash string
	// Joined: the actor holds an active membership row (T020). A public
	// channel is also readable without one, per its history visibility.
	Joined bool
	// LeftRoom: the actor left or was removed from this room and has not
	// rejoined (an explicit unfollow).
	LeftRoom bool
	// Deliver is the T020 window's Deliver for the actor: room events reach
	// their inbox, push and unread state (T022: they may follow threads).
	Deliver bool
}

func conversationAccess(tx *gorm.DB, userID, companyID, conversationID string) (*conversationScope, error) {
	var m Membership
	if e := tx.Where("company_id = ? AND user_id = ? AND active = ?", companyID, userID, true).First(&m).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return nil, missing()
		}
		return nil, e
	}
	var c Conversation
	if e := tx.Where("company_id = ? AND id = ?", companyID, conversationID).First(&c).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return nil, missing()
		}
		return nil, e
	}
	cm := ConversationMember{}
	e := tx.Where("company_id = ? AND conversation_id = ? AND user_id = ?", companyID, conversationID, userID).First(&cm).Error
	if e != nil && e != gorm.ErrRecordNotFound {
		return nil, e
	}
	var row *ConversationMember
	if e == nil {
		row = &cm
	}
	banned := false
	if c.Public {
		if banned, e = roomBanned(tx, companyID, conversationID, userID); e != nil {
			return nil, e
		}
	}
	window := resolveRoomWindow(c, row, banned)
	if !window.Allowed {
		if banned {
			// A public channel's existence is company-visible; the banned
			// person is told why (T020.04).
			return nil, bannedError()
		}
		return nil, missing()
	}
	role, from, epoch := "member", window.From, window.Epoch
	if window.Joined {
		role = cm.Role
	}
	if m.Role == "viewer" {
		role = "viewer"
	}
	var blocks []CommunicationBlock
	if c.Kind == "dm" {
		if e := tx.Where("company_id=? AND user_id IN (SELECT user_id FROM conversation_members WHERE company_id=? AND conversation_id=?) AND blocked_user_id IN (SELECT user_id FROM conversation_members WHERE company_id=? AND conversation_id=?)", companyID, companyID, c.ID, companyID, c.ID).Find(&blocks).Error; e != nil {
			return nil, e
		}
	}
	scope := &conversationScope{Blocked: len(blocks) > 0, CompanyID: companyID, UserID: userID, Role: role, HistoryFromSequence: from, Version: c.Version, Epoch: epoch, CompanyRole: m.Role, AccessEpoch: m.AccessEpoch, Conversation: c, Joined: window.Joined, LeftRoom: row != nil && !row.Active && row.LeftAt != "", Deliver: window.Deliver}
	for _, block := range blocks {
		if block.UserID == userID {
			scope.BlockedByViewer = true
			break
		}
	}
	return scope, nil
}

// lockCommunicationRow adds a PostgreSQL row lock; an empty strength reads
// without one (used by read-only checks).
func lockCommunicationRow(tx *gorm.DB, strength string) *gorm.DB {
	if strength != "" && tx.Dialector.Name() == "postgres" {
		return tx.Clauses(clause.Locking{Strength: strength})
	}
	return tx
}

// Lock order: company -> session -> sorted company memberships -> users ->
// conversation -> dependent records.
//
// Business writes take the company row FOR UPDATE (lockCompany) and then every
// membership. A communication write takes it KEY SHARE (lockCompanyReference),
// first of all: its audit row and many of its records name the company in a
// foreign key, and that check needs the company row. Taken only at the insert,
// after the membership and room locks, it deadlocks with a business write that
// holds the company and waits for one of those rows. A transaction that holds
// KEY SHARE must never call lockCompany: two of them would wait for each other.
//
// Plain chat (withChatTransaction) inserts no row that names the company, so
// it takes no company lock and never waits for a business write that holds
// only the company row.

// lockCompanyReference takes, up front, the company lock that the foreign keys
// of the transaction's later inserts take. Call it before any other row lock.
// Holders do not exclude each other; only lockCompany waits for them and they
// for it. Other databases have no row locks, so there it does nothing.
func lockCompanyReference(tx *gorm.DB, cid string) error {
	if tx.Dialector.Name() != "postgres" {
		return nil
	}
	return lockAutomationCompany(tx, cid)
}

// withCommunicationTransaction is the write boundary. It takes the company
// reference, share-locks only the session and the membership/user rows of the
// actor and the named participants (not the whole company directory), then
// takes the room row lock, which fences sequence/event allocation and
// membership changes until commit. Callers must not perform socket writes or
// provider/storage IO inside fn: collect what to send and do it after this
// returns (T013.04).
func (s *Server) withCommunicationTransaction(r *http.Request, extraUsers []string, fn func(*gorm.DB, *conversationScope) error) error {
	return s.communicationTransaction(r, extraUsers, false, fn)
}

// withChatTransaction is the write boundary of everyday chat (messages,
// reactions, receipts, pins, uploads), without the company lock. fn must not
// insert a row with a foreign key to companies: no audit or connectAudit, no
// notification, conversation, task or board row. Such a write belongs in
// withCommunicationTransaction.
func (s *Server) withChatTransaction(r *http.Request, extraUsers []string, fn func(*gorm.DB, *conversationScope) error) error {
	return s.chatTransactionLocked(r, extraUsers, "UPDATE", fn)
}

// chatTransactionLocked is withChatTransaction with the room row lock strength.
func (s *Server) chatTransactionLocked(r *http.Request, extraUsers []string, roomLock string, fn func(*gorm.DB, *conversationScope) error) error {
	return s.communicationTransactionFenced(r, extraUsers, false, roomLock, nil, fn)
}

// withCommunicationRead runs the same fail-closed session, company, user and
// conversation checks as the write boundary, without row locks, in one
// read-only snapshot (REPEATABLE READ on PostgreSQL), so authorization and the
// rows read agree with each other. Reads therefore never queue behind a room
// writer or block one. fn must not write.
func (s *Server) withCommunicationRead(r *http.Request, fn func(*gorm.DB, *conversationScope) error) error {
	return s.communicationTransaction(r, nil, true, fn)
}

func (s *Server) communicationTransaction(r *http.Request, extraUsers []string, readOnly bool, fn func(*gorm.DB, *conversationScope) error) error {
	return s.communicationTransactionLocked(r, extraUsers, readOnly, "UPDATE", fn)
}

// communicationTransactionLocked is communicationTransaction with the room
// row lock strength of a write ("UPDATE" for allocation and membership
// changes, "SHARE" for writers that do not exclude each other, T017). A write
// takes the company reference first, also for an external guest.
func (s *Server) communicationTransactionLocked(r *http.Request, extraUsers []string, readOnly bool, roomLock string, fn func(*gorm.DB, *conversationScope) error) error {
	if readOnly {
		return s.communicationTransactionFenced(r, extraUsers, true, roomLock, nil, fn)
	}
	if externalRequest(r) {
		return s.externalTransaction(r, false, roomLock, lockCompanyReference, fn)
	}
	return s.communicationTransactionFenced(r, extraUsers, false, roomLock, lockCompanyReference, fn)
}

// communicationTransactionFenced also takes fence, when given, before every
// other lock: the company lock of the lock order (T050).
func (s *Server) communicationTransactionFenced(r *http.Request, extraUsers []string, readOnly bool, roomLock string, fence func(*gorm.DB, string) error, fn func(*gorm.DB, *conversationScope) error) error {
	if externalRequest(r) {
		// T052: an external guest surface. Its grant is the authority, never
		// a member session the same browser may also hold. No fenced (T050
		// business) route is an external route; fail closed if one ever is.
		if fence != nil {
			return missing()
		}
		return s.externalTransaction(r, readOnly, roomLock, nil, fn)
	}
	u, hash, e := s.authenticate(r)
	if e != nil {
		return e
	}
	lock := func(tx *gorm.DB, strength string) *gorm.DB {
		if readOnly {
			return tx
		}
		return lockCommunicationRow(tx, strength)
	}
	var options []*sql.TxOptions
	if readOnly && s.db.Dialector.Name() == "postgres" {
		options = append(options, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	}
	cid := r.PathValue("cid")
	var written *conversationScope
	e = s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		if fence != nil {
			if e := fence(tx, cid); e != nil {
				return e
			}
		}
		var session SessionRecord
		if e := lock(tx, "SHARE").Where("token_hash = ? AND user_id = ? AND expires_at > ?", hash, u.ID, time.Now().UTC()).First(&session).Error; e != nil {
			return sessionLookupFailure(e)
		}
		ids := append([]string{u.ID}, extraUsers...)
		sort.Strings(ids)
		var members []Membership
		if e := lock(tx, "SHARE").Where("company_id = ? AND user_id IN ?", cid, ids).Order("user_id").Find(&members).Error; e != nil {
			return e
		}
		active := map[string]bool{}
		var m Membership
		for _, member := range members {
			active[member.UserID] = member.Active
			if member.UserID == u.ID {
				m = member
			}
		}
		if !active[u.ID] {
			return missing()
		}
		// T021: a problem with the extra participants (mentions, recipients,
		// new members) is reported only after the caller's own room access
		// is resolved, so a caller outside the room gets the room's
		// not_found, never a participant verdict.
		var participants error
		for _, id := range ids {
			if !active[id] {
				participants = invalid("Participants must be active company members.")
			}
		}
		var users []User
		if e := lock(tx, "SHARE").Where("id IN ?", ids).Order("id").Find(&users).Error; e != nil {
			return e
		}
		current := map[string]User{}
		for _, user := range users {
			current[user.ID] = user
		}
		if !validCurrentSession(session, current[u.ID]) {
			return unauthenticated()
		}
		for _, id := range ids {
			if current[id].ID == "" || current[id].Suspended {
				participants = invalid("Participants must be active company members.")
			}
		}
		id := r.PathValue("id")
		if id == "" {
			if participants != nil {
				return participants
			}
			return fn(tx, &conversationScope{CompanyID: cid, UserID: u.ID, CompanyRole: m.Role, Role: m.Role, AccessEpoch: m.AccessEpoch, sessionHash: hash})
		}
		if !readOnly {
			var c Conversation
			if e := lockCommunicationRow(tx, roomLock).Where("company_id = ? AND id = ?", cid, id).First(&c).Error; e != nil {
				if e == gorm.ErrRecordNotFound {
					return missing()
				}
				return e
			}
		}
		scope, e := conversationAccess(tx, u.ID, cid, id)
		if e != nil {
			return e
		}
		if participants != nil {
			return participants
		}
		scope.sessionHash = hash
		written = scope
		return fn(tx, scope)
	}, options...)
	if e == nil && !readOnly && written != nil && written.appended {
		// T015: wake the room's subscribers as soon as the events committed.
		s.realtime.publish(cid, written.Conversation.ID)
		if written.postedMessage {
			s.realtime.clearTyping(cid, written.Conversation.ID, written.UserID)
		}
	}
	return e
}

// loadCompanyDirectory reads the company directory used only for display
// projection (names, active peers). It is read without locks: authorization
// never depends on it.
func (a *conversationScope) loadCompanyDirectory(tx *gorm.DB) error {
	if a.companyUsers != nil {
		return nil
	}
	var members []Membership
	if e := tx.Where("company_id = ?", a.CompanyID).Find(&members).Error; e != nil {
		return e
	}
	active := map[string]bool{}
	directory := []string{}
	for _, m := range members {
		active[m.UserID] = m.Active
		directory = append(directory, m.UserID)
	}
	var users []User
	if len(directory) > 0 {
		if e := tx.Where("id IN ?", directory).Find(&users).Error; e != nil {
			return e
		}
	}
	current := map[string]User{}
	for _, user := range users {
		current[user.ID] = user
	}
	a.activeCompanyUsers, a.companyUsers = active, current
	return nil
}

// roomAction is one kind of contribution to a room, as the posting policy
// sees it (T019.03).
type roomAction int

const (
	// roomSend: new messages, thread replies, edits, media, record and
	// structured responses, bundles and conversions.
	roomSend roomAction = iota
	// roomReact: adding or removing a reaction.
	roomReact
	// roomRemoveOwn: removing one's own earlier message.
	roomRemoveOwn
	// roomCall: starting, joining or being rung for a call.
	roomCall
)

// announcementAllows is the announcement-channel policy, a product decision
// kept in this one place (T019 review, item 6). Owners and moderators may do
// everything. Readers may react and remove their own earlier messages; they
// may not send and may not start, join or be rung for calls.
func announcementAllows(action roomAction, moderator bool) bool {
	if moderator {
		return true
	}
	return action == roomReact || action == roomRemoveOwn
}

// canParticipate is the base rule for any contribution: not a viewer, not
// archived and not blocked.
func (a *conversationScope) canParticipate() bool {
	// T020: a from_join channel reads nothing before the join, and a person
	// who left (or was removed or banned) stopped following: both must join
	// before contributing. A public reader who never followed keeps the
	// legacy implicit participation of older clients.
	if !a.Joined && a.Conversation.Public && (a.Conversation.HistoryVisibility == historyFromJoin || a.LeftRoom) {
		return false
	}
	return a.Role != "viewer" && !a.Conversation.Archived && !a.Blocked
}

// can reports whether the actor may perform action in this room.
func (a *conversationScope) can(action roomAction) bool {
	if !a.canParticipate() {
		return false
	}
	if a.Conversation.PostingPolicy == postingAnnouncement {
		return announcementAllows(action, a.canManage())
	}
	return true
}

// canPost is can(roomSend): the default for every contribution site.
func (a *conversationScope) canPost() bool   { return a.can(roomSend) }
func (a *conversationScope) canManage() bool { return in(a.Role, "owner", "moderator") }

// Company departure closes private history intervals. Reactivation cannot restore
// access to old private content; a conversation owner must explicitly re-invite.
func revokeCompanyConversations(tx *gorm.DB, cid, uid string) error {
	// T019: space roles end with the company membership, in this commit, so a
	// reactivated person regains no space (manager) rights.
	if e := revokeCompanySpaceRoles(tx, cid, uid); e != nil {
		return e
	}
	// T043: webinar registrations end with the company membership too.
	if e := tx.Where("company_id = ? AND user_id = ?", cid, uid).Delete(&ConnectWebinarRegistration{}).Error; e != nil {
		return e
	}
	var rows []Conversation
	if e := lockCommunicationRow(tx, "UPDATE").Where("company_id = ? AND EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.company_id = conversations.company_id AND cm.conversation_id = conversations.id AND cm.user_id = ? AND cm.active = ?)", cid, uid, true).Order("id").Find(&rows).Error; e != nil {
		return e
	}
	for _, c := range rows {
		if !c.Archived && c.Kind != "dm" {
			var owners int64
			if e := tx.Model(&ConversationMember{}).Where("company_id=? AND conversation_id=? AND user_id=? AND active=? AND role=?", cid, c.ID, uid, true, "owner").Count(&owners).Error; e != nil {
				return e
			}
			if owners > 0 {
				return invalid("Transfer or archive owned conversations before removing this company membership.")
			}
		}
		if c.Kind == "dm" && !c.Archived {
			if e := tx.Model(&c).Update("archived", true).Error; e != nil {
				return e
			}
		}
		if e := tx.Model(&ConversationInterval{}).Where("company_id = ? AND conversation_id = ? AND user_id = ? AND through_sequence IS NULL", cid, c.ID, uid).Updates(map[string]any{"through_sequence": c.NextSequence, "left_at": nowString()}).Error; e != nil {
			return e
		}
		if e := tx.Model(&ConversationMember{}).Where("company_id = ? AND conversation_id = ? AND user_id = ?", cid, c.ID, uid).Update("active", false).Error; e != nil {
			// A company departure is not a choice to unfollow (left_at stays empty):
			// after reinstatement a public channel behaves as it did before (T020).
			return e
		}
		if e := tx.Model(&Conversation{}).Where("company_id = ? AND id = ?", cid, c.ID).Update("version", c.Version+1).Error; e != nil {
			return e
		}
		if e := appendCommunicationEvent(tx, &conversationScope{CompanyID: cid, Conversation: c}, "membership_changed", "", 0); e != nil {
			return e
		}
	}
	return nil
}
