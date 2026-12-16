package platform

import (
	"net/http"
	"sort"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Connect 2.0 T017: delivery receipts and read sync.
//
// Three states are kept apart:
//   - delivered: a device applied messages up to a sequence (the device
//     applied watermark in device_room_receipts, per company, room, user,
//     device and room epoch). It never changes read state.
//   - read: the member's visible read position (conversation_members
//     .read_sequence). Unread counts derive from it alone.
//   - inbox ack: communication_inboxes.read, acknowledged per event. Neither
//     of the other two touches it, and it touches neither of them.
//
// All watermarks are monotonic: a lower value is a no-op, a value above the
// authorized head or below the caller's history window is rejected. Changes
// reach the reader's other devices and, where seen-by is allowed, the other
// participants as an ID-free "sync" frame on the v2 gateway, driven by
// per-user revisions in communication_read_syncs. Nothing is appended to the
// room event log, so large rooms see no extra events, replay windows are not
// consumed by reads and receipt timing never reaches users who may not see it.

// seenByMaxMembers is the largest group (active members, the viewer
// included) that shows seen-by and delivery receipts (T017.03). T002.04 says
// "small groups" without a number; Connect 2.0 fixes it at eight.
const seenByMaxMembers = 8

// realtimeUserKeyPrefix marks a gateway wake-up for one user's devices rather
// than a room. Room IDs never start with it.
const realtimeUserKeyPrefix = "user:"

// DeviceRoomReceipt is the device applied watermark (T017.01).
type DeviceRoomReceipt struct {
	CompanyID       string `json:"-" gorm:"primaryKey;size:80"`
	ConversationID  string `json:"-" gorm:"primaryKey;size:80"`
	UserID          string `json:"-" gorm:"primaryKey;size:80"`
	DeviceID        string `json:"-" gorm:"primaryKey;size:80"`
	Epoch           int64  `json:"-" gorm:"not null;default:0"`
	AppliedSequence int64  `json:"-" gorm:"not null;default:0"`
	UpdatedAt       string `json:"-" gorm:"not null"`
}

// CommunicationReceiptSetting is a user's choice to share read receipts in a
// company (T002.04). No row means the default: sharing.
type CommunicationReceiptSetting struct {
	CompanyID     string `gorm:"primaryKey;size:80"`
	UserID        string `gorm:"primaryKey;size:80"`
	ShareReceipts bool   `gorm:"not null;default:true"`
	UpdatedAt     string `gorm:"not null"`
}

// CommunicationReadSync holds per-user revisions the gateway compares with
// what each socket was last told: ReadRevision changes with the user's own
// read state, ReceiptRevision with receipts the user may see.
type CommunicationReadSync struct {
	CompanyID       string `gorm:"primaryKey;size:80"`
	UserID          string `gorm:"primaryKey;size:80"`
	ReadRevision    int64  `gorm:"not null;default:0"`
	ReceiptRevision int64  `gorm:"not null;default:0"`
}

func receiptOutOfRange() error {
	return &apiError{Status: 422, Code: "receipt_out_of_range", Message: "Receipt positions must be within the messages you can read."}
}

// withCommunicationReceipt is the receipt write boundary: the same session,
// company and room checks as withCommunicationTransaction, but the room row is
// share-locked. Membership changes and sequence allocation (which lock it for
// update) are fenced exactly, while receipts in the same room never queue
// behind each other.
func (s *Server) withCommunicationReceipt(r *http.Request, fn func(*gorm.DB, *conversationScope) error) error {
	return s.communicationTransactionLocked(r, nil, false, "SHARE", fn)
}

// receiptShares reads the sharing choice of each user; missing rows share.
func receiptShares(tx *gorm.DB, company string, users []string) (map[string]bool, error) {
	out := map[string]bool{}
	for _, user := range users {
		out[user] = true
	}
	if len(users) == 0 {
		return out, nil
	}
	var rows []CommunicationReceiptSetting
	if e := tx.Where("company_id = ? AND user_id IN ?", company, users).Find(&rows).Error; e != nil {
		return nil, e
	}
	for _, row := range rows {
		out[row.UserID] = row.ShareReceipts
	}
	return out, nil
}

// receiptRoom decides whether the room shows receipts at all (T017.03).
type receiptRoom struct {
	allowed bool
	reason  string
	members []ConversationMember
}

func loadReceiptRoom(tx *gorm.DB, a *conversationScope) (receiptRoom, error) {
	room := receiptRoom{}
	c := a.Conversation
	switch {
	case c.Kind == "channel" || c.Public:
		room.reason = "channel"
		return room, nil
	case c.Kind != "dm" && c.Kind != "group":
		room.reason = "unsupported"
		return room, nil
	case c.Kind == "dm" && a.Blocked:
		room.reason = "blocked"
		return room, nil
	}
	if e := tx.Where("company_id = ? AND conversation_id = ? AND active = ?", a.CompanyID, c.ID, true).Order("user_id").Limit(seenByMaxMembers + 1).Find(&room.members).Error; e != nil {
		return room, e
	}
	if c.Kind == "group" && len(room.members) > seenByMaxMembers {
		room.members = nil
		room.reason = "group_too_large"
		return room, nil
	}
	room.allowed = true
	return room, nil
}

// syncBump is how much one user's read and receipt revisions move.
type syncBump struct{ read, receipt int64 }

// bumpReadSync increments one revision column for each user.
func bumpReadSync(tx *gorm.DB, company string, users []string, column string) error {
	bumps := map[string]syncBump{}
	for _, user := range users {
		if column == "read_revision" {
			bumps[user] = syncBump{read: 1}
		} else {
			bumps[user] = syncBump{receipt: 1}
		}
	}
	return bumpReadSyncs(tx, company, bumps)
}

// bumpReadSyncs applies every revision change of one transaction in a single
// pass in user order. Concurrent receipts in a room (held only under a SHARE
// room lock) then lock these rows in the same order and cannot deadlock: a
// reader's own read revision and the others' receipt revisions are one pass,
// never two.
func bumpReadSyncs(tx *gorm.DB, company string, bumps map[string]syncBump) error {
	users := make([]string, 0, len(bumps))
	for user := range bumps {
		users = append(users, user)
	}
	sort.Strings(users)
	for _, user := range users {
		b := bumps[user]
		if b.read == 0 && b.receipt == 0 {
			continue
		}
		row := CommunicationReadSync{CompanyID: company, UserID: user, ReadRevision: b.read, ReceiptRevision: b.receipt}
		if e := tx.Clauses(clause.OnConflict{
			Columns: []clause.Column{{Name: "company_id"}, {Name: "user_id"}},
			DoUpdates: clause.Assignments(map[string]any{
				"read_revision":    gorm.Expr("communication_read_syncs.read_revision + ?", b.read),
				"receipt_revision": gorm.Expr("communication_read_syncs.receipt_revision + ?", b.receipt),
			}),
		}).Create(&row).Error; e != nil {
			return e
		}
	}
	return nil
}

// receiptOutcome is the caller's state after a receipt, and who to wake.
type receiptOutcome struct {
	Applied int64
	Read    int64
	wake    []string
}

// recordReceipt applies an applied and/or read watermark for the scope's
// user. The values must already be within range for the scope.
//
// admitPeers, when set, decides whether the other participants may be told
// now; when it says no, the hint to them is coalesced (receiptPeerCoalescer)
// and sent later, never dropped.
func recordReceipt(tx *gorm.DB, a *conversationScope, device string, applied, read *int64, admitPeers func() bool) (receiptOutcome, error) {
	out := receiptOutcome{}
	if read != nil && device != "" && (applied == nil || *applied < *read) {
		value := *read
		applied = &value // a device that read a message has applied it
	}
	if device != "" {
		var count int64
		if e := tx.Model(&CommunicationDevice{}).Where("id = ? AND user_id = ? AND session_hash = ? AND active = ?", device, a.UserID, a.sessionHash, true).Count(&count).Error; e != nil {
			return out, e
		}
		if count == 0 {
			return out, missing()
		}
	}
	readAdvanced, appliedAdvanced := false, false
	var cm ConversationMember
	e := tx.Where("company_id = ? AND conversation_id = ? AND user_id = ?", a.CompanyID, a.Conversation.ID, a.UserID).First(&cm).Error
	if e == gorm.ErrRecordNotFound && a.Conversation.Public && read != nil {
		// T020 (R05): reading a public channel never makes the reader a
		// member. The row only holds the read position: inactive (its epoch 1
		// only satisfies the schema; access never reads an inactive epoch),
		// not left, so the reader keeps the implicit delivery it had.
		cm = ConversationMember{CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, UserID: a.UserID, Role: "member", Active: false, HistoryFromSequence: 1, Epoch: 1}
		if e := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&cm).Error; e != nil {
			return out, e
		}
	} else if e != nil && e != gorm.ErrRecordNotFound {
		return out, e
	}
	if read != nil && *read > cm.ReadSequence {
		row := tx.Model(&ConversationMember{}).Where("company_id = ? AND conversation_id = ? AND user_id = ? AND read_sequence < ?", a.CompanyID, a.Conversation.ID, a.UserID, *read).Update("read_sequence", *read)
		if row.Error != nil {
			return out, row.Error
		}
		readAdvanced = row.RowsAffected > 0
	}
	out.Read = cm.ReadSequence
	if readAdvanced {
		out.Read = *read
	}
	if applied != nil {
		row := tx.Exec(`INSERT INTO device_room_receipts (company_id, conversation_id, user_id, device_id, epoch, applied_sequence, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (company_id, conversation_id, user_id, device_id) DO UPDATE SET epoch = excluded.epoch, applied_sequence = excluded.applied_sequence, updated_at = excluded.updated_at
WHERE device_room_receipts.epoch <> excluded.epoch OR device_room_receipts.applied_sequence < excluded.applied_sequence`,
			a.CompanyID, a.Conversation.ID, a.UserID, device, a.Epoch, *applied, nowString())
		if row.Error != nil {
			return out, row.Error
		}
		appliedAdvanced = row.RowsAffected > 0
	}
	if device != "" {
		var current DeviceRoomReceipt
		if e := tx.Where("company_id = ? AND conversation_id = ? AND user_id = ? AND device_id = ? AND epoch = ?", a.CompanyID, a.Conversation.ID, a.UserID, device, a.Epoch).Limit(1).Find(&current).Error; e != nil {
			return out, e
		}
		out.Applied = current.AppliedSequence
	}
	if !readAdvanced && !appliedAdvanced {
		return out, nil
	}
	// All revision changes are applied together, in user order (no
	// deadlock between concurrent readers of one room).
	bumps := map[string]syncBump{}
	if readAdvanced {
		bumps[a.UserID] = syncBump{read: 1}
	}
	// Other participants learn that receipts changed only where seen-by is
	// allowed and both sides share receipts (T002.04 reciprocity).
	others, e := receiptAudience(tx, a)
	if e != nil {
		return out, e
	}
	if len(others) > 0 && admitPeers != nil && !admitPeers() {
		others = nil
	}
	for _, id := range others {
		bumps[id] = syncBump{receipt: 1}
	}
	if e := bumpReadSyncs(tx, a.CompanyID, bumps); e != nil {
		return out, e
	}
	if readAdvanced {
		out.wake = append(out.wake, a.UserID)
	}
	out.wake = append(out.wake, others...)
	return out, nil
}

// receiptAudience lists the other participants who may see the scope user's
// receipts in this room right now: none outside DMs and small groups, and
// none unless the user and they share receipts.
func receiptAudience(tx *gorm.DB, a *conversationScope) ([]string, error) {
	room, e := loadReceiptRoom(tx, a)
	if e != nil || !room.allowed {
		return nil, e
	}
	ids := make([]string, 0, len(room.members))
	for _, m := range room.members {
		ids = append(ids, m.UserID)
	}
	shares, e := receiptShares(tx, a.CompanyID, append(ids, a.UserID))
	if e != nil || !shares[a.UserID] {
		return nil, e
	}
	others := []string{}
	for _, id := range ids {
		if id != a.UserID && shares[id] {
			others = append(others, id)
		}
	}
	return others, nil
}

// admitReceiptPeers is the coalescing gate for one reader in one room.
func (s *Server) admitReceiptPeers(a *conversationScope) func() bool {
	return func() bool { return s.receiptPeers.admit(s, a.CompanyID, a.Conversation.ID, a.UserID) }
}

// wakeReadSync tells the gateways serving these users to compare revisions.
func (s *Server) wakeReadSync(company string, users []string) {
	for _, user := range users {
		s.realtime.publishUser(company, user)
	}
}

// postReceipt (POST /api/companies/{cid}/connect/v2/receipts) records a
// device applied watermark and/or a read watermark for one room:
// {"deviceId","conversationId","applied","read"}. A device is required for
// "applied" and must be the caller's own device on this session.
func (s *Server) postReceipt(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		DeviceID       string `json:"deviceId"`
		ConversationID string `json:"conversationId"`
		Applied        *int64 `json:"applied"`
		Read           *int64 `json:"read"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.ConversationID == "" || len(input.ConversationID) > 80 || len(input.DeviceID) > 80 {
		return invalid("Choose a conversation.")
	}
	if input.Applied == nil && input.Read == nil {
		return invalid("Send an applied or read position.")
	}
	if input.Applied != nil && input.DeviceID == "" {
		return invalid("An applied position needs this device.")
	}
	r.SetPathValue("id", input.ConversationID)
	var out receiptOutcome
	e := s.withCommunicationReceipt(r, func(tx *gorm.DB, a *conversationScope) error {
		head, floor := a.Conversation.NextSequence, int64(0)
		if !a.Conversation.fullPublic() && a.HistoryFromSequence > 1 {
			floor = a.HistoryFromSequence - 1
		}
		for _, v := range []*int64{input.Applied, input.Read} {
			if v != nil && (*v < floor || *v > head) {
				return receiptOutOfRange()
			}
		}
		var e error
		out, e = recordReceipt(tx, a, input.DeviceID, input.Applied, input.Read, s.admitReceiptPeers(a))
		return e
	})
	if e != nil {
		return e
	}
	s.wakeReadSync(r.PathValue("cid"), out.wake)
	return respond(w, 200, map[string]any{"conversationId": input.ConversationID, "applied": out.Applied, "read": out.Read})
}

// communicationReceipts (GET /api/companies/{cid}/conversations/{id}/receipts)
// is seen-by and delivery for the room's other participants, only in DMs and
// groups of up to seenByMaxMembers, only for participants who share receipts,
// and only to a viewer who shares them too.
func (s *Server) communicationReceipts(w http.ResponseWriter, r *http.Request) error {
	type seen struct {
		UserID    string `json:"userId"`
		Read      int64  `json:"read"`
		Delivered int64  `json:"delivered"`
	}
	members := []seen{}
	reason := ""
	// hidden counts the other participants left out because they do not
	// share receipts, so clients never claim "seen by everyone" over them.
	// The viewer already knows the room's members; only the count is given.
	hidden := 0
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		room, e := loadReceiptRoom(tx, a)
		if e != nil {
			return e
		}
		if !room.allowed {
			reason = room.reason
			return nil
		}
		ids := make([]string, 0, len(room.members))
		for _, m := range room.members {
			ids = append(ids, m.UserID)
		}
		shares, e := receiptShares(tx, a.CompanyID, append(ids, a.UserID))
		if e != nil {
			return e
		}
		if !shares[a.UserID] {
			reason = "opted_out"
			return nil
		}
		var applied []struct {
			UserID  string
			Epoch   int64
			Applied int64
		}
		if e := tx.Model(&DeviceRoomReceipt{}).Select("user_id, epoch, MAX(applied_sequence) AS applied").
			Where("company_id = ? AND conversation_id = ? AND user_id IN ?", a.CompanyID, a.Conversation.ID, ids).
			Group("user_id, epoch").Scan(&applied).Error; e != nil {
			return e
		}
		head, from := a.Conversation.NextSequence, a.HistoryFromSequence
		visible := func(v int64) int64 {
			// Never past the head, and nothing about positions before the
			// viewer's window: a value below its first sequence (including
			// "everything before your window", from-1) reads as 0.
			v = min(v, head)
			if v < from {
				return 0
			}
			return v
		}
		for _, m := range room.members {
			if m.UserID == a.UserID {
				continue
			}
			if !shares[m.UserID] {
				hidden++
				continue
			}
			delivered := m.ReadSequence
			for _, row := range applied {
				// Only the current membership epoch: an earlier membership's
				// devices say nothing about this one.
				if row.UserID == m.UserID && row.Epoch == m.Epoch {
					delivered = max(delivered, row.Applied)
				}
			}
			members = append(members, seen{UserID: m.UserID, Read: visible(m.ReadSequence), Delivered: visible(delivered)})
		}
		return nil
	})
	if e != nil {
		return e
	}
	out := map[string]any{"available": reason == "", "members": members}
	if reason != "" {
		out["reason"] = reason
	} else {
		out["hidden"] = hidden
	}
	return respond(w, 200, out)
}

// receiptPreference (GET/PATCH /api/companies/{cid}/connect/v2/receipts/
// preference) reads or changes the caller's own choice only.
func (s *Server) receiptPreference(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ShareReceipts *bool `json:"shareReceipts"`
	}
	if r.Method == http.MethodPatch {
		if e := decode(w, r, &input); e != nil {
			return e
		}
		if input.ShareReceipts == nil {
			return invalid("Choose whether to share read receipts.")
		}
	}
	share := true
	run := s.withCommunicationRead
	if input.ShareReceipts != nil {
		run = func(r *http.Request, fn func(*gorm.DB, *conversationScope) error) error {
			return s.withCommunicationTransaction(r, nil, fn)
		}
	}
	var user string
	e := run(r, func(tx *gorm.DB, a *conversationScope) error {
		user = a.UserID
		if input.ShareReceipts != nil {
			if e := tx.Exec(`INSERT INTO communication_receipt_settings (company_id, user_id, share_receipts, updated_at) VALUES (?, ?, ?, ?)
ON CONFLICT (company_id, user_id) DO UPDATE SET share_receipts = excluded.share_receipts, updated_at = excluded.updated_at`,
				a.CompanyID, a.UserID, *input.ShareReceipts, nowString()).Error; e != nil {
				return e
			}
			// The user's own devices re-read seen-by under the new choice.
			return bumpReadSync(tx, a.CompanyID, []string{a.UserID}, "receipt_revision")
		}
		shares, e := receiptShares(tx, a.CompanyID, []string{a.UserID})
		share = shares[a.UserID]
		return e
	})
	if e != nil {
		return e
	}
	if input.ShareReceipts != nil {
		share = *input.ShareReceipts
		s.wakeReadSync(r.PathValue("cid"), []string{user})
	}
	return respond(w, 200, map[string]any{"shareReceipts": share})
}

func (s *Server) receiptRoutes() {
	s.route("POST /api/companies/{cid}/connect/v2/receipts", s.postReceipt)
	s.route("GET /api/companies/{cid}/connect/v2/receipts/preference", s.receiptPreference)
	s.route("PATCH /api/companies/{cid}/connect/v2/receipts/preference", s.receiptPreference)
	s.route("GET /api/companies/{cid}/conversations/{id}/receipts", s.communicationReceipts)
}
