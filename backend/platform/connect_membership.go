package platform

import (
	"net/http"
	"strings"
	"time"

	"gorm.io/gorm"
)

// T020: join/leave, invitations and public bans.
//
// Room access keeps one rule, resolveRoomWindow, used by conversationAccess,
// the audience capture, the outbox fan-out and the realtime gateway, and the
// SQL fragment publicFullReadSQL used by list, search, bookmark, unread,
// attention and inbox queries. History floors (T002.01):
//
//   - public channel, "full": a member reads everything (floor 1); a
//     non-member reads everything too (company-visible, legacy behaviour);
//   - public channel, "from_join": a member reads from its join point; every
//     rejoin starts a new floor; a non-member reads nothing (it may join);
//   - private channel, group and DM: the first join reads the full history;
//     a rejoin after leaving or removal starts a new floor at the rejoin;
//   - a public ban denies everything (read, post, join, delivery) until lifted.

const (
	historyFull     = "full"
	historyFromJoin = "from_join"
	// previewFloor is the history floor of a non-member of a from_join
	// channel: above any sequence, so no message is readable. It is a
	// constant so replay cursors bound to it stay valid while it applies.
	previewFloor int64 = 1 << 50
	// Invitation lifetime bounds, in hours.
	roomInviteDefaultHours = 7 * 24
	roomInviteMaxHours     = 30 * 24
)

// ConnectRoomBan is an explicit public-channel ban (migration 75).
type ConnectRoomBan struct {
	CompanyID      string `json:"-" gorm:"primaryKey;size:80;index:connect_room_bans_user,priority:1"`
	ConversationID string `json:"conversationId" gorm:"primaryKey;size:80"`
	UserID         string `json:"userId" gorm:"primaryKey;size:80;index:connect_room_bans_user,priority:2"`
	BannedBy       string `json:"bannedBy" gorm:"size:80;not null"`
	Reason         string `json:"reason" gorm:"not null;default:''"`
	CreatedAt      string `json:"createdAt" gorm:"not null"`
	DisplayName    string `json:"displayName,omitempty" gorm:"-"`
}

// ConnectRoomInvitation is a targeted, single-use, expiring invitation to a
// private room. Only the token hash is stored; the token is returned once, to
// the inviter, in the create response.
type ConnectRoomInvitation struct {
	ID             string `json:"id" gorm:"primaryKey;size:80"`
	CompanyID      string `json:"-" gorm:"size:80;not null;index:connect_room_invitations_invitee,priority:1"`
	ConversationID string `json:"conversationId" gorm:"size:80;not null"`
	InviteeID      string `json:"inviteeId" gorm:"size:80;not null;index:connect_room_invitations_invitee,priority:2"`
	InvitedBy      string `json:"invitedBy" gorm:"size:80;not null"`
	TokenHash      string `json:"-" gorm:"size:64;not null;uniqueIndex"`
	Status         string `json:"status" gorm:"size:20;not null;index:connect_room_invitations_invitee,priority:3"`
	CreatedAt      string `json:"createdAt" gorm:"not null"`
	ExpiresAt      string `json:"expiresAt" gorm:"not null"`
	RespondedAt    string `json:"respondedAt" gorm:"not null;default:''"`
	// Projection for the invitee's list and the manager's list.
	RoomTitle   string `json:"roomTitle,omitempty" gorm:"-"`
	RoomKind    string `json:"roomKind,omitempty" gorm:"-"`
	InviterName string `json:"inviterName,omitempty" gorm:"-"`
	InviteeName string `json:"inviteeName,omitempty" gorm:"-"`
}

func migrateConnectMembership(db *gorm.DB) error {
	if e := db.AutoMigrate(&ConnectRoomBan{}, &ConnectRoomInvitation{}); e != nil {
		return e
	}
	return db.Exec("CREATE UNIQUE INDEX IF NOT EXISTS connect_room_invitation_pending ON connect_room_invitations(company_id,conversation_id,invitee_id) WHERE status = 'pending'").Error
}

// effectiveStatus reports "expired" for a pending invitation past its expiry.
func (i ConnectRoomInvitation) effectiveStatus(now time.Time) string {
	if i.Status != "pending" {
		return i.Status
	}
	expires, e := time.Parse(time.RFC3339Nano, i.ExpiresAt)
	if e != nil || !expires.After(now) {
		return "expired"
	}
	return "pending"
}

// roomWindow is one user's access to one room.
type roomWindow struct {
	// Allowed: the room is readable (subject to From) and its metadata visible.
	Allowed bool
	// Joined: the user holds an active membership row.
	Joined bool
	// From is the first readable message sequence.
	From int64
	// Epoch is the membership epoch (0 for a non-member of a public channel).
	Epoch int64
	// Deliver: room events reach the user's inbox, push and unread state.
	Deliver bool
}

// resolveRoomWindow is the single access rule. row is the user's membership
// row in the room, active or not, or nil when none exists.
func resolveRoomWindow(c Conversation, row *ConversationMember, banned bool) roomWindow {
	if c.Public && banned {
		return roomWindow{}
	}
	if row != nil && row.Active {
		w := roomWindow{Allowed: true, Joined: true, From: row.HistoryFromSequence, Epoch: row.Epoch, Deliver: true}
		if c.Public && c.HistoryVisibility != historyFromJoin {
			w.From = 1
		}
		return w
	}
	if !c.Public {
		return roomWindow{}
	}
	if c.HistoryVisibility == historyFromJoin {
		return roomWindow{Allowed: true, From: previewFloor}
	}
	// A public reader who never followed keeps the legacy implicit delivery;
	// one who left (or was removed) stopped following and gets none.
	return roomWindow{Allowed: true, From: 1, Deliver: row == nil || row.LeftAt == ""}
}

// previewOnly: a non-member of a from_join channel, who may see that the
// channel exists and join it, but reads nothing and gets no live subscription.
func (w roomWindow) previewOnly() bool { return w.Allowed && !w.Joined && w.From >= previewFloor }

func (a *conversationScope) previewOnly() bool {
	return !a.Joined && a.HistoryFromSequence >= previewFloor
}

// fullPublic: the room is a public channel whose history every reader sees.
func (c Conversation) fullPublic() bool {
	return c.Public && c.HistoryVisibility != historyFromJoin
}

// publicFullReadSQL is the SQL form of "readable without a membership
// window": a full-history public channel the user is not banned from. room is
// the conversations alias; user is a column expression or "?" (then the
// caller passes the user ID after the boolean). The caller passes true for
// the public flag first.
func publicFullReadSQL(room, user string) string {
	return "(" + room + ".public = ? AND " + room + ".history_visibility <> 'from_join' AND NOT EXISTS (SELECT 1 FROM connect_room_bans rb WHERE rb.company_id = " + room + ".company_id AND rb.conversation_id = " + room + ".id AND rb.user_id = " + user + "))"
}

// publicVisibleSQL: a public channel (any visibility) the user is not banned
// from, so it is listed and can be joined.
func publicVisibleSQL(room, user string) string {
	return "(" + room + ".public = ? AND NOT EXISTS (SELECT 1 FROM connect_room_bans rb WHERE rb.company_id = " + room + ".company_id AND rb.conversation_id = " + room + ".id AND rb.user_id = " + user + "))"
}

func roomBanned(tx *gorm.DB, cid, room, user string) (bool, error) {
	var n int64
	if e := tx.Model(&ConnectRoomBan{}).Where("company_id = ? AND conversation_id = ? AND user_id = ?", cid, room, user).Count(&n).Error; e != nil {
		return false, e
	}
	return n > 0, nil
}

// roomDeliveryState loads the bans and the explicit unfollows (inactive rows
// with left_at) of a public room; private rooms have neither effect.
func roomDeliveryState(tx *gorm.DB, c Conversation) (map[string]bool, map[string]ConversationMember, error) {
	bans, left := map[string]bool{}, map[string]ConversationMember{}
	if !c.Public {
		return bans, left, nil
	}
	var banned []string
	if e := tx.Model(&ConnectRoomBan{}).Where("company_id = ? AND conversation_id = ?", c.CompanyID, c.ID).Pluck("user_id", &banned).Error; e != nil {
		return nil, nil, e
	}
	for _, id := range banned {
		bans[id] = true
	}
	var rows []ConversationMember
	if e := tx.Where("company_id = ? AND conversation_id = ? AND active = ? AND left_at <> ''", c.CompanyID, c.ID, false).Find(&rows).Error; e != nil {
		return nil, nil, e
	}
	for _, row := range rows {
		left[row.UserID] = row
	}
	return bans, left, nil
}

func bannedError() error {
	return &apiError{Status: 403, Code: "room_banned", Message: "A moderator banned you from this channel."}
}

// joinHistoryFloor is the first readable sequence for a member joining now
// (T002.01): see the rules at the top of this file.
func joinHistoryFloor(c Conversation, rejoin bool) int64 {
	if c.Public {
		if c.HistoryVisibility == historyFromJoin {
			return c.NextSequence + 1
		}
		return 1
	}
	// T002.01: a new member of a private channel, a group or a DM sees its
	// full history. Recorded interpretation (QA-020-01, E007): a rejoin after
	// leaving or removal starts a new floor at the rejoin, so nothing posted
	// while the person was out becomes readable.
	if rejoin {
		return c.NextSequence + 1
	}
	return 1
}

// activateRoomMember makes uid an active member with role. The caller holds
// the room row lock, has authorized the change and bumps the room version and
// appends membership_changed afterwards (finishMembershipChange). It reports
// whether anything changed.
func activateRoomMember(tx *gorm.DB, c Conversation, uid, role string) (bool, error) {
	var row ConversationMember
	e := tx.Where("company_id = ? AND conversation_id = ? AND user_id = ?", c.CompanyID, c.ID, uid).First(&row).Error
	if e != nil && e != gorm.ErrRecordNotFound {
		return false, e
	}
	// Any pending invitation is settled by this join: it cannot be replayed
	// later (for example after a removal) to come back in.
	if e := endPendingInvitations(tx, c, uid); e != nil {
		return false, e
	}
	if e == nil && row.Active {
		if row.Role == role {
			return false, nil
		}
		return true, tx.Model(&ConversationMember{}).Where("company_id = ? AND conversation_id = ? AND user_id = ?", c.CompanyID, c.ID, uid).Update("role", role).Error
	}
	var intervals int64
	if e := tx.Model(&ConversationInterval{}).Where("company_id = ? AND conversation_id = ? AND user_id = ?", c.CompanyID, c.ID, uid).Count(&intervals).Error; e != nil {
		return false, e
	}
	floor := joinHistoryFloor(c, intervals > 0)
	row.CompanyID, row.ConversationID, row.UserID = c.CompanyID, c.ID, uid
	row.Role, row.Active, row.LeftAt = role, true, ""
	row.HistoryFromSequence = floor
	row.Epoch++
	// The read position is kept ("public unfollow preserves read policy");
	// it never points below a new floor.
	if row.ReadSequence < floor-1 {
		row.ReadSequence = floor - 1
	}
	if e := tx.Save(&row).Error; e != nil {
		return false, e
	}
	if e := carryWebinarRegistration(tx, c, uid, row.Epoch); e != nil {
		return false, e
	}
	return true, tx.Create(&ConversationInterval{ID: newID("join"), CompanyID: c.CompanyID, ConversationID: c.ID, UserID: uid, FromSequence: floor, JoinedAt: nowString()}).Error
}

// deactivateRoomMember ends uid's membership: the interval closes at the
// current head, the row is marked left (its read position stays) and the
// user's call grants end in this commit (RemoveParticipant queued, T018.03).
// A user without a row gets an inactive left row, so a lifted ban does not
// restore implicit delivery. The caller holds the room row lock.
func deactivateRoomMember(tx *gorm.DB, c Conversation, uid string) (bool, error) {
	if e := revokeRoomCallGrantsLocked(tx, c.CompanyID, c.ID, uid); e != nil {
		return false, e
	}
	if e := endPendingInvitations(tx, c, uid); e != nil {
		return false, e
	}
	// T043: a webinar registration ends with the access it was made with.
	if e := tx.Where("company_id = ? AND conversation_id = ? AND user_id = ?", c.CompanyID, c.ID, uid).Delete(&ConnectWebinarRegistration{}).Error; e != nil {
		return false, e
	}
	now := nowString()
	var row ConversationMember
	e := tx.Where("company_id = ? AND conversation_id = ? AND user_id = ?", c.CompanyID, c.ID, uid).First(&row).Error
	if e == gorm.ErrRecordNotFound {
		if !c.Public {
			return false, nil
		}
		return false, tx.Create(&ConversationMember{CompanyID: c.CompanyID, ConversationID: c.ID, UserID: uid, Role: "member", HistoryFromSequence: 1, Epoch: 1, LeftAt: now}).Error
	}
	if e != nil {
		return false, e
	}
	if !row.Active {
		if row.LeftAt == "" {
			return false, tx.Model(&ConversationMember{}).Where("company_id = ? AND conversation_id = ? AND user_id = ?", c.CompanyID, c.ID, uid).Update("left_at", now).Error
		}
		return false, nil
	}
	if e := tx.Model(&ConversationInterval{}).Where("company_id = ? AND conversation_id = ? AND user_id = ? AND through_sequence IS NULL", c.CompanyID, c.ID, uid).Updates(map[string]any{"through_sequence": c.NextSequence, "left_at": now}).Error; e != nil {
		return false, e
	}
	return true, tx.Model(&ConversationMember{}).Where("company_id = ? AND conversation_id = ? AND user_id = ?", c.CompanyID, c.ID, uid).Updates(map[string]any{"active": false, "left_at": now}).Error
}

// endPendingInvitations revokes uid's pending invitations to the room. The
// accept path marks its own invitation accepted before joining.
func endPendingInvitations(tx *gorm.DB, c Conversation, uid string) error {
	return tx.Model(&ConnectRoomInvitation{}).Where("company_id = ? AND conversation_id = ? AND invitee_id = ? AND status = ?", c.CompanyID, c.ID, uid, "pending").Updates(map[string]any{"status": "revoked", "responded_at": nowString()}).Error
}

// finishMembershipChange bumps the room version (replay cursors re-snapshot,
// T016) and appends membership_changed, whose audience is captured after the
// change (a removed or banned user is not in it).
func finishMembershipChange(tx *gorm.DB, a *conversationScope, c Conversation) error {
	if e := tx.Model(&Conversation{}).Where("company_id = ? AND id = ?", c.CompanyID, c.ID).Update("version", gorm.Expr("version + 1")).Error; e != nil {
		return e
	}
	return appendCommunicationEvent(tx, a, eventMembershipChanged, "", 0)
}

// canSetHistoryVisibility (T002.01): public channels only; full -> from_join
// by the channel owner or company leadership, from_join -> full by company
// leadership only (it opens history to from_join members).
func canSetHistoryVisibility(a *conversationScope, next string) bool {
	if !joinableRoom(a.Conversation) || a.CompanyRole == "viewer" {
		return false
	}
	if next == historyFull {
		return leadership(a.CompanyRole)
	}
	return a.Role == "owner" || leadership(a.CompanyRole)
}

// changeHistoryVisibility applies a visibility change inside the patch
// transaction (which bumps the version and appends policy_changed, so replay
// cursors re-snapshot). full -> from_join never revokes history already
// visible: every current member read from 1, so their floor becomes 1.
// from_join -> full opens the whole history to every reader, as T002.01
// allows for a company admin; it is audited.
func changeHistoryVisibility(tx *gorm.DB, a *conversationScope, next string) error {
	c := a.Conversation
	if !joinableRoom(c) {
		return invalid("History visibility applies to public channels only.")
	}
	if !canSetHistoryVisibility(a, next) {
		return denied()
	}
	if next == historyFromJoin {
		if e := tx.Model(&ConversationMember{}).Where("company_id = ? AND conversation_id = ? AND active = ?", c.CompanyID, c.ID, true).Update("history_from_sequence", 1).Error; e != nil {
			return e
		}
	}
	return connectAudit(tx, a.CompanyID, a.UserID, "room:"+c.ID, "connect_room_history_visibility", c.HistoryVisibility, next)
}

func joinableRoom(c Conversation) bool {
	return c.Kind == "channel" && c.Public
}

// joinRoom: T020.01 explicit public follow. Idempotent for a member.
func (s *Server) joinRoom(w http.ResponseWriter, r *http.Request) error {
	var joined bool
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		c := a.Conversation
		if a.Joined {
			return nil
		}
		if !joinableRoom(c) {
			return invalid("Only public channels can be joined; ask a member for an invitation.")
		}
		if c.Archived {
			return invalid("This channel is archived.")
		}
		changed, e := activateRoomMember(tx, c, a.UserID, "member")
		if e != nil || !changed {
			return e
		}
		joined = true
		if e := connectAudit(tx, a.CompanyID, a.UserID, "room:"+c.ID, "connect_room_joined", map[string]any{"member": false}, map[string]any{"member": true, "historyVisibility": c.HistoryVisibility}); e != nil {
			return e
		}
		return finishMembershipChange(tx, a, c)
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true, "id": r.PathValue("id"), "joined": joined})
}

// leaveRoom: T020.01 leave/unfollow and T020.03 owner transfer before leave.
func (s *Server) leaveRoom(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		TransferTo string `json:"transferTo"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	extras := []string{}
	if input.TransferTo != "" {
		extras = append(extras, input.TransferTo)
	}
	left := false
	e := s.withCommunicationTransaction(r, extras, func(tx *gorm.DB, a *conversationScope) error {
		c := a.Conversation
		if c.Kind == "dm" {
			return invalid("Direct messages cannot be left. Block the person or archive the conversation instead.")
		}
		if !a.Joined {
			return nil // a public reader who does not follow: nothing to leave
		}
		var self ConversationMember
		if e := tx.Where("company_id = ? AND conversation_id = ? AND user_id = ?", a.CompanyID, c.ID, a.UserID).First(&self).Error; e != nil {
			return e
		}
		if self.Role == "owner" {
			if input.TransferTo == "" || input.TransferTo == a.UserID {
				return &apiError{Status: 409, Code: "owner_transfer_required", Message: "Hand ownership to another member before you leave."}
			}
			var next ConversationMember
			if e := tx.Where("company_id = ? AND conversation_id = ? AND user_id = ? AND active = ?", a.CompanyID, c.ID, input.TransferTo, true).First(&next).Error; e != nil {
				if e == gorm.ErrRecordNotFound {
					return invalid("The new owner must be an active member of this room.")
				}
				return e
			}
			var m Membership
			if e := tx.Where("company_id = ? AND user_id = ?", a.CompanyID, input.TransferTo).First(&m).Error; e != nil {
				return e
			}
			if m.Role == "viewer" {
				return invalid("A company viewer cannot own a room.")
			}
			if e := tx.Model(&ConversationMember{}).Where("company_id = ? AND conversation_id = ? AND user_id = ?", a.CompanyID, c.ID, input.TransferTo).Update("role", "owner").Error; e != nil {
				return e
			}
			if e := connectAudit(tx, a.CompanyID, a.UserID, "room:"+c.ID, "connect_room_owner_transferred", map[string]any{"owner": a.UserID}, map[string]any{"owner": input.TransferTo}); e != nil {
				return e
			}
		} else if input.TransferTo != "" {
			return invalid("Only the owner hands over ownership.")
		}
		changed, e := deactivateRoomMember(tx, c, a.UserID)
		if e != nil {
			return e
		}
		left = changed
		if e := connectAudit(tx, a.CompanyID, a.UserID, "room:"+c.ID, "connect_room_left", map[string]any{"member": true, "role": self.Role}, map[string]any{"member": false}); e != nil {
			return e
		}
		return finishMembershipChange(tx, a, c)
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true, "id": r.PathValue("id"), "left": left})
}

// canBan: public channels only; the room owner and moderators, and company
// leadership (which can reach every public channel).
func canBan(a *conversationScope) bool {
	if !joinableRoom(a.Conversation) || a.CompanyRole == "viewer" {
		return false
	}
	return a.canManage() || leadership(a.CompanyRole)
}

func (s *Server) listRoomBans(w http.ResponseWriter, r *http.Request) error {
	rows := []ConnectRoomBan{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !canBan(a) {
			return denied()
		}
		if e := tx.Where("company_id = ? AND conversation_id = ?", a.CompanyID, a.Conversation.ID).Order("created_at, user_id").Find(&rows).Error; e != nil {
			return e
		}
		if e := a.loadCompanyDirectory(tx); e != nil {
			return e
		}
		for i := range rows {
			rows[i].DisplayName = a.companyUsers[rows[i].UserID].Name
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"bans": rows})
}

// banRoomUser: T020.04 public ban, distinct from removal. The ban removes the
// member (interval closed, grants revoked, sockets revoked by the epoch and
// ban checks) and keeps denying read, post, join and delivery until lifted.
func (s *Server) banRoomUser(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		UserID string `json:"userId"`
		Reason string `json:"reason"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	input.Reason = strings.TrimSpace(input.Reason)
	if input.UserID == "" || len(input.Reason) > 500 {
		return invalid("Choose a person and a reason of up to 500 characters.")
	}
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		c := a.Conversation
		if !joinableRoom(c) {
			return invalid("Bans apply to public channels; remove members of private rooms instead.")
		}
		if !canBan(a) {
			return denied()
		}
		if input.UserID == a.UserID {
			return invalid("You cannot ban yourself.")
		}
		var target Membership
		if e := tx.Where("company_id = ? AND user_id = ?", a.CompanyID, input.UserID).First(&target).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return invalid("Choose a member of this company.")
			}
			return e
		}
		var row ConversationMember
		e := tx.Where("company_id = ? AND conversation_id = ? AND user_id = ? AND active = ?", a.CompanyID, c.ID, input.UserID, true).First(&row).Error
		if e != nil && e != gorm.ErrRecordNotFound {
			return e
		}
		if row.Role == "owner" {
			return invalid("Transfer ownership before banning the channel owner.")
		}
		if row.Role == "moderator" && a.Role != "owner" && !leadership(a.CompanyRole) {
			return denied()
		}
		// Company leadership (founder, CEO, admin) is never room-banned by a
		// room owner or moderator; only leadership can ban leadership.
		if leadership(target.Role) && !leadership(a.CompanyRole) {
			return denied()
		}
		banned, e := roomBanned(tx, a.CompanyID, c.ID, input.UserID)
		if e != nil {
			return e
		}
		if banned {
			return nil
		}
		if e := tx.Create(&ConnectRoomBan{CompanyID: a.CompanyID, ConversationID: c.ID, UserID: input.UserID, BannedBy: a.UserID, Reason: input.Reason, CreatedAt: nowString()}).Error; e != nil {
			return e
		}
		wasMember := row.Active
		if _, e := deactivateRoomMember(tx, c, input.UserID); e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "room:"+c.ID, "connect_room_banned", map[string]any{"userId": input.UserID, "banned": false, "member": wasMember}, map[string]any{"userId": input.UserID, "banned": true, "member": false, "reason": input.Reason}); e != nil {
			return e
		}
		return finishMembershipChange(tx, a, c)
	})
	if e != nil {
		return e
	}
	return ok(w, r.PathValue("id"))
}

// unbanRoomUser lifts a ban. The user stays a non-member that does not follow
// the channel; joining again takes the floor of the current visibility.
func (s *Server) unbanRoomUser(w http.ResponseWriter, r *http.Request) error {
	uid := r.PathValue("uid")
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		c := a.Conversation
		if !canBan(a) {
			return denied()
		}
		result := tx.Where("company_id = ? AND conversation_id = ? AND user_id = ?", a.CompanyID, c.ID, uid).Delete(&ConnectRoomBan{})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return missing()
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "room:"+c.ID, "connect_room_unbanned", map[string]any{"userId": uid, "banned": true}, map[string]any{"userId": uid, "banned": false}); e != nil {
			return e
		}
		return finishMembershipChange(tx, a, c)
	})
	if e != nil {
		return e
	}
	return ok(w, r.PathValue("id"))
}

// canInvite: owners and moderators of a private channel or group.
func canInvite(a *conversationScope) bool {
	c := a.Conversation
	return a.canManage() && c.Kind != "dm" && !c.Public && !c.Archived && a.CompanyRole != "viewer"
}

func (s *Server) createRoomInvitation(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		UserID         string `json:"userId"`
		ExpiresInHours int    `json:"expiresInHours"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.ExpiresInHours == 0 {
		input.ExpiresInHours = roomInviteDefaultHours
	}
	if input.UserID == "" || input.ExpiresInHours < 1 || input.ExpiresInHours > roomInviteMaxHours {
		return invalid("Choose a person and an expiry between 1 hour and 30 days.")
	}
	var out ConnectRoomInvitation
	token := ""
	e := s.withCommunicationTransaction(r, []string{input.UserID}, func(tx *gorm.DB, a *conversationScope) error {
		c := a.Conversation
		if c.Kind == "dm" || c.Public {
			return invalid("Invitations are for private channels and groups; public channels are joined directly.")
		}
		if !canInvite(a) {
			return denied()
		}
		if e := requireOpenRoomTeam(tx, c); e != nil {
			return e
		}
		if input.UserID == a.UserID {
			return invalid("You are already in this room.")
		}
		var active int64
		if e := tx.Model(&ConversationMember{}).Where("company_id = ? AND conversation_id = ? AND user_id = ? AND active = ?", a.CompanyID, c.ID, input.UserID, true).Count(&active).Error; e != nil {
			return e
		}
		if active > 0 {
			return &apiError{Status: 409, Code: "already_member", Message: "This person is already a member."}
		}
		now := time.Now().UTC()
		// One pending invitation per person and room: a new one supersedes it.
		if e := tx.Model(&ConnectRoomInvitation{}).Where("company_id = ? AND conversation_id = ? AND invitee_id = ? AND status = ?", a.CompanyID, c.ID, input.UserID, "pending").Updates(map[string]any{"status": "revoked", "responded_at": now.Format(time.RFC3339Nano)}).Error; e != nil {
			return e
		}
		raw, hash, e := newInvitationToken()
		if e != nil {
			return e
		}
		token = "cri_" + raw
		out = ConnectRoomInvitation{ID: newID("rinv"), CompanyID: a.CompanyID, ConversationID: c.ID, InviteeID: input.UserID, InvitedBy: a.UserID, TokenHash: hash, Status: "pending", CreatedAt: now.Format(time.RFC3339Nano), ExpiresAt: now.Add(time.Duration(input.ExpiresInHours) * time.Hour).Format(time.RFC3339Nano)}
		if e := tx.Create(&out).Error; e != nil {
			return e
		}
		return connectAudit(tx, a.CompanyID, a.UserID, "room:"+c.ID, "connect_room_invited", nil, map[string]any{"invitationId": out.ID, "inviteeId": input.UserID, "expiresAt": out.ExpiresAt})
	})
	if e != nil {
		return e
	}
	// The token is this response's payload; it is never stored, logged,
	// audited or returned again.
	return respond(w, 200, map[string]any{"invitation": out, "token": token})
}

// roomInvitationTokenHash maps a presented token to its stored hash. A token
// without the room-invitation prefix never matches.
func roomInvitationTokenHash(token string) (string, bool) {
	raw, found := strings.CutPrefix(strings.TrimSpace(token), "cri_")
	if !found || len(raw) != 64 {
		return "", false
	}
	return resetTokenHash(raw), true
}

func (s *Server) listRoomInvitations(w http.ResponseWriter, r *http.Request) error {
	rows := []ConnectRoomInvitation{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !a.canManage() || a.Conversation.Kind == "dm" || a.Conversation.Public {
			return denied()
		}
		if e := tx.Where("company_id = ? AND conversation_id = ?", a.CompanyID, a.Conversation.ID).Order("created_at DESC, id").Limit(100).Find(&rows).Error; e != nil {
			return e
		}
		if e := a.loadCompanyDirectory(tx); e != nil {
			return e
		}
		now := time.Now().UTC()
		for i := range rows {
			rows[i].Status = rows[i].effectiveStatus(now)
			rows[i].InviteeName = a.companyUsers[rows[i].InviteeID].Name
			rows[i].InviterName = a.companyUsers[rows[i].InvitedBy].Name
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"invitations": rows})
}

func (s *Server) revokeRoomInvitation(w http.ResponseWriter, r *http.Request) error {
	iid := r.PathValue("iid")
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.canManage() || a.Conversation.Kind == "dm" || a.Conversation.Public {
			return denied()
		}
		var inv ConnectRoomInvitation
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id = ? AND conversation_id = ? AND id = ?", a.CompanyID, a.Conversation.ID, iid).First(&inv).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return missing()
			}
			return e
		}
		if inv.Status != "pending" {
			return invitationUnavailable()
		}
		if e := tx.Model(&ConnectRoomInvitation{}).Where("id = ?", inv.ID).Updates(map[string]any{"status": "revoked", "responded_at": nowString()}).Error; e != nil {
			return e
		}
		return connectAudit(tx, a.CompanyID, a.UserID, "room:"+a.Conversation.ID, "connect_room_invitation_revoked", map[string]any{"invitationId": inv.ID, "status": "pending"}, map[string]any{"invitationId": inv.ID, "status": "revoked"})
	})
	if e != nil {
		return e
	}
	return ok(w, iid)
}

// inviterStillAllowed: the inviter is still an active, unsuspended, non-viewer
// member of the company and still owns or moderates the room (canInvite).
func inviterStillAllowed(tx *gorm.DB, c Conversation, inviter string) (bool, error) {
	var m Membership
	if e := tx.Where("company_id = ? AND user_id = ?", c.CompanyID, inviter).Limit(1).Find(&m).Error; e != nil {
		return false, e
	}
	if m.UserID == "" || !m.Active || m.Role == "viewer" {
		return false, nil
	}
	var u User
	if e := tx.Where("id = ?", inviter).Limit(1).Find(&u).Error; e != nil {
		return false, e
	}
	if u.ID == "" || u.Suspended {
		return false, nil
	}
	var row ConversationMember
	if e := tx.Where("company_id = ? AND conversation_id = ? AND user_id = ?", c.CompanyID, c.ID, inviter).Limit(1).Find(&row).Error; e != nil {
		return false, e
	}
	return row.UserID != "" && row.Active && in(row.Role, "owner", "moderator"), nil
}

func invitationUnavailable() error {
	return &apiError{Status: 410, Code: "invitation_unavailable", Message: "This invitation was already used, revoked or has expired."}
}

// myRoomInvitations lists the caller's own pending invitations.
func (s *Server) myRoomInvitations(w http.ResponseWriter, r *http.Request) error {
	rows := []ConnectRoomInvitation{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var pending []ConnectRoomInvitation
		if e := tx.Where("company_id = ? AND invitee_id = ? AND status = ?", a.CompanyID, a.UserID, "pending").Order("created_at DESC, id").Limit(100).Find(&pending).Error; e != nil {
			return e
		}
		if len(pending) == 0 {
			return nil
		}
		if e := a.loadCompanyDirectory(tx); e != nil {
			return e
		}
		ids := []string{}
		for _, p := range pending {
			ids = append(ids, p.ConversationID)
		}
		var rooms []Conversation
		if e := tx.Where("company_id = ? AND id IN ?", a.CompanyID, ids).Find(&rooms).Error; e != nil {
			return e
		}
		byID := map[string]Conversation{}
		for _, c := range rooms {
			byID[c.ID] = c
		}
		now := time.Now().UTC()
		for _, p := range pending {
			c, found := byID[p.ConversationID]
			if !found || c.Archived || p.effectiveStatus(now) != "pending" {
				continue
			}
			p.RoomTitle, p.RoomKind = c.Title, c.Kind
			p.InviterName = a.companyUsers[p.InvitedBy].Name
			rows = append(rows, p)
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"invitations": rows})
}

// respondRoomInvitation accepts or declines an invitation, found by token
// (an invitation link) or by ID (the invitee's in-app list). Anything that is
// not the caller's own invitation in this company answers 404, the same as an
// unknown token, so an invitation reveals nothing to anyone else.
func (s *Server) respondRoomInvitation(accept bool) endpoint {
	return func(w http.ResponseWriter, r *http.Request) error {
		var input struct {
			Token        string `json:"token"`
			InvitationID string `json:"invitationId"`
		}
		if e := decode(w, r, &input); e != nil {
			return e
		}
		if iid := r.PathValue("iid"); iid != "" {
			input.InvitationID = iid
		}
		if (input.Token == "") == (input.InvitationID == "") {
			return invalid("Send the invitation token or its ID.")
		}
		room := ""
		e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
			find := tx.Where("company_id = ? AND invitee_id = ?", a.CompanyID, a.UserID)
			if input.Token != "" {
				hash, valid := roomInvitationTokenHash(input.Token)
				if !valid {
					return missing()
				}
				find = find.Where("token_hash = ?", hash)
			} else {
				find = find.Where("id = ?", input.InvitationID)
			}
			var inv ConnectRoomInvitation
			if e := find.First(&inv).Error; e != nil {
				if e == gorm.ErrRecordNotFound {
					return missing()
				}
				return e
			}
			// Lock order: room, then the invitation (a dependent record).
			var c Conversation
			if e := lockCommunicationRow(tx, "UPDATE").Where("company_id = ? AND id = ?", a.CompanyID, inv.ConversationID).First(&c).Error; e != nil {
				return e
			}
			if e := lockCommunicationRow(tx, "UPDATE").Where("id = ?", inv.ID).First(&inv).Error; e != nil {
				return e
			}
			now := time.Now().UTC()
			if inv.effectiveStatus(now) != "pending" || c.Archived {
				return invitationUnavailable()
			}
			status := "declined"
			if accept {
				status = "accepted"
				// Fail closed: the invitation carries the inviter's authority,
				// which must still hold when it is used.
				if allowed, e := inviterStillAllowed(tx, c, inv.InvitedBy); e != nil || !allowed {
					if e != nil {
						return e
					}
					return invitationUnavailable()
				}
			}
			// Exactly one response wins: a concurrent accept or decline that
			// already settled the invitation leaves nothing to update.
			settled := tx.Model(&ConnectRoomInvitation{}).Where("id = ? AND status = ?", inv.ID, "pending").Updates(map[string]any{"status": status, "responded_at": now.Format(time.RFC3339Nano)})
			if settled.Error != nil {
				return settled.Error
			}
			if settled.RowsAffected != 1 {
				return invitationUnavailable()
			}
			scope := &conversationScope{CompanyID: a.CompanyID, UserID: a.UserID, Conversation: c}
			if e := connectAudit(tx, a.CompanyID, a.UserID, "room:"+c.ID, "connect_room_invitation_"+status, map[string]any{"invitationId": inv.ID, "status": "pending"}, map[string]any{"invitationId": inv.ID, "status": status}); e != nil {
				return e
			}
			if !accept {
				return nil
			}
			room = c.ID
			changed, e := activateRoomMember(tx, c, a.UserID, "member")
			if e != nil || !changed {
				return e
			}
			return finishMembershipChange(tx, scope, c)
		})
		if e != nil {
			return e
		}
		if room != "" {
			// A company-level route: wake the room's subscribers here (T015).
			s.realtime.publish(r.PathValue("cid"), room)
		}
		return respond(w, 200, map[string]any{"ok": true, "conversationId": room})
	}
}

func (s *Server) membershipRoutes() {
	s.route("POST /api/companies/{cid}/conversations/{id}/join", s.joinRoom)
	s.route("POST /api/companies/{cid}/conversations/{id}/leave", s.leaveRoom)
	s.route("GET /api/companies/{cid}/conversations/{id}/bans", s.listRoomBans)
	s.route("POST /api/companies/{cid}/conversations/{id}/bans", s.banRoomUser)
	s.route("DELETE /api/companies/{cid}/conversations/{id}/bans/{uid}", s.unbanRoomUser)
	s.route("GET /api/companies/{cid}/conversations/{id}/invitations", s.listRoomInvitations)
	s.route("POST /api/companies/{cid}/conversations/{id}/invitations", s.createRoomInvitation)
	s.route("DELETE /api/companies/{cid}/conversations/{id}/invitations/{iid}", s.revokeRoomInvitation)
	s.route("GET /api/companies/{cid}/connect/v2/room-invitations", s.myRoomInvitations)
	s.route("POST /api/companies/{cid}/connect/v2/room-invitations/accept", s.respondRoomInvitation(true))
	s.route("POST /api/companies/{cid}/connect/v2/room-invitations/{iid}/accept", s.respondRoomInvitation(true))
	s.route("POST /api/companies/{cid}/connect/v2/room-invitations/{iid}/decline", s.respondRoomInvitation(false))
}
