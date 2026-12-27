package platform

import (
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
)

// T051.01/.02 handlers. Access:
//   - The company policy, its preview and the holds are for company
//     leadership; every other member gets 403, everyone else 404.
//   - Who may CHANGE a policy is its editor role. Nobody can set an editor
//     role above their own, or lower one that is above their own.
//   - A room's retention is metadata, readable by whoever can open or
//     discover the room (a public channel before joining it, like its topic).
//     Only a retention editor may change it, for rooms they can open; an
//     administrator outside a private room gets the same 404 as any outsider.
//   - A change that deletes content is refused until the caller has seen its
//     effect (preview) and sends back that preview's confirmation.

func retentionConfirmationRequired() error {
	return &apiError{409, "retention_confirmation_required", "This change deletes content permanently. Review what it deletes, then confirm.", nil}
}

const (
	messageRetentionRange   = "Keep messages between 1 and 3650 days."
	fileRetentionRange      = "Keep files between 1 and 3650 days."
	recordingRetentionRange = "Keep recordings between 1 and 90 days."
)

type retentionInput struct {
	MessageRetentionDays   optionalInt `json:"messageRetentionDays"`
	FileRetentionDays      optionalInt `json:"fileRetentionDays"`
	RecordingRetentionDays optionalInt `json:"recordingRetentionDays"`
}

func (in retentionInput) set() bool {
	return in.MessageRetentionDays.Set || in.FileRetentionDays.Set || in.RecordingRetentionDays.Set
}

// apply validates and writes the three values; managed is set the first time
// a file retention is chosen.
func (in retentionInput) apply(messages, files, recordings **int, managed *bool) error {
	before := *files
	if e := in.MessageRetentionDays.apply(messages, 1, maxRetentionDays, messageRetentionRange); e != nil {
		return e
	}
	if e := in.FileRetentionDays.apply(files, 1, maxRetentionDays, fileRetentionRange); e != nil {
		return e
	}
	if !samePolicyInt(before, *files) {
		*managed = true
	}
	return in.RecordingRetentionDays.apply(recordings, 1, policyRecordingMaxDays, recordingRetentionRange)
}

func samePolicyInt(a, b *int) bool {
	return a == nil && b == nil || a != nil && b != nil && *a == *b
}

type companyPolicyInput struct {
	ExpectedVersion *int64 `json:"expectedVersion"`
	retentionInput
	GuestsAllowed       *bool       `json:"guestsAllowed"`
	GuestLinkMaxMinutes optionalInt `json:"guestLinkMaxMinutes"`
	GuestLinkMaxUses    optionalInt `json:"guestLinkMaxUses"`
	RetentionEditor     *string     `json:"retentionEditor"`
	GuestEditor         *string     `json:"guestEditor"`
	HoldEditor          *string     `json:"holdEditor"`
	ExportEditor        *string     `json:"exportEditor"`
	Confirmation        string      `json:"confirmation"`
}

// applyTo authorizes each changed part and returns the next policy.
func (input companyPolicyInput) applyTo(p ConnectCompanyPolicy, role string) (ConnectCompanyPolicy, error) {
	next := p
	if !leadership(role) {
		return next, denied()
	}
	if input.retentionInput.set() {
		if !canEditPolicy(role, p.RetentionEditor) {
			return next, denied()
		}
		if e := input.retentionInput.apply(&next.MessageRetentionDays, &next.FileRetentionDays, &next.RecordingRetentionDays, &next.FilesManaged); e != nil {
			return next, e
		}
	}
	if input.GuestsAllowed != nil || input.GuestLinkMaxMinutes.Set || input.GuestLinkMaxUses.Set {
		if !canEditPolicy(role, p.GuestEditor) {
			return next, denied()
		}
		if input.GuestsAllowed != nil {
			next.GuestsAllowed = *input.GuestsAllowed
		}
		if e := input.GuestLinkMaxMinutes.apply(&next.GuestLinkMaxMinutes, minGuestLinkMinutes, maxGuestLinkPolicyMinutes, "Guest links can work for 5 minutes to 30 days."); e != nil {
			return next, e
		}
		if e := input.GuestLinkMaxUses.apply(&next.GuestLinkMaxUses, 1, maxGuestLinkPolicyUses, fmt.Sprintf("A guest link can admit 1 to %d guests.", maxGuestLinkPolicyUses)); e != nil {
			return next, e
		}
	}
	for _, editor := range []struct {
		value  *string
		target *string
	}{{input.RetentionEditor, &next.RetentionEditor}, {input.GuestEditor, &next.GuestEditor}, {input.HoldEditor, &next.HoldEditor}, {input.ExportEditor, &next.ExportEditor}} {
		if editor.value == nil || *editor.value == *editor.target {
			continue
		}
		if !in(*editor.value, "admin", "ceo", "founder") {
			return next, invalid("Choose administrator, CEO or founder.")
		}
		// No self-escalation: the actor must already hold the current editor
		// role, and cannot hand the policy to a role above their own (which
		// would also lock every administrator of their rank out).
		if !canEditPolicy(role, *editor.target) || !canEditPolicy(role, *editor.value) {
			return next, denied()
		}
		*editor.target = *editor.value
	}
	return next, nil
}

func policyAudit(p ConnectCompanyPolicy) map[string]any {
	return map[string]any{"messageRetentionDays": p.MessageRetentionDays, "fileRetentionDays": p.FileRetentionDays, "recordingRetentionDays": p.RecordingRetentionDays,
		"guestsAllowed": p.GuestsAllowed, "guestLinkMaxMinutes": p.GuestLinkMaxMinutes, "guestLinkMaxUses": p.GuestLinkMaxUses,
		"retentionEditor": p.RetentionEditor, "guestEditor": p.GuestEditor, "holdEditor": p.HoldEditor, "exportEditor": p.ExportEditor, "version": p.Version}
}

func roomPolicyAudit(p ConnectRoomPolicy) map[string]any {
	return map[string]any{"messageRetentionDays": p.MessageRetentionDays, "fileRetentionDays": p.FileRetentionDays, "recordingRetentionDays": p.RecordingRetentionDays, "version": p.Version}
}

// getConnectPolicy: GET /connect/v2/policy, for company leadership.
func (s *Server) getConnectPolicy(w http.ResponseWriter, r *http.Request) error {
	var out map[string]any
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !leadership(a.CompanyRole) {
			return denied()
		}
		p, e := companyPolicy(tx, a.CompanyID)
		if e != nil {
			return e
		}
		out, e = s.policyView(tx, a, p)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

const policyListLimit = 200

func (s *Server) policyView(tx *gorm.DB, a *conversationScope, p ConnectCompanyPolicy) (map[string]any, error) {
	effective := s.resolveRetention(p, ConnectRoomPolicy{})
	kinds, labels := []map[string]string{}, s.retentionLabels()
	for _, src := range s.retentionKinds() {
		kinds = append(kinds, map[string]string{"kind": src.Kind, "label": src.Label, "class": string(src.Class)})
	}
	// Rooms with their own retention: named only when the reader can open
	// them; the others are counted.
	var rows []ConnectRoomPolicy
	if e := tx.Where("company_id=? AND (message_retention_days IS NOT NULL OR file_retention_days IS NOT NULL OR recording_retention_days IS NOT NULL)", a.CompanyID).Order("conversation_id").Limit(policyListLimit + 1).Find(&rows).Error; e != nil {
		return nil, e
	}
	more := len(rows) > policyListLimit
	if more {
		rows = rows[:policyListLimit]
	}
	rooms, hidden := []map[string]any{}, 0
	for _, row := range rows {
		scope, e := conversationAccess(tx, a.UserID, a.CompanyID, row.ConversationID)
		if hiddenRoom(e) {
			hidden++
			continue
		}
		if e != nil {
			return nil, e
		}
		rooms = append(rooms, map[string]any{"conversationId": row.ConversationID, "title": scope.Conversation.Title, "retention": s.resolveRetention(p, row)})
	}
	holds, e := s.holdViews(tx, a, labels)
	if e != nil {
		return nil, e
	}
	var purged []struct {
		Kind  string
		Total int64
	}
	if e := tx.Model(&ConnectRetentionLedger{}).Select("kind, SUM(purged) AS total").Where("company_id=? AND day>=?", a.CompanyID, time.Now().UTC().AddDate(0, 0, -30).Format("2006-01-02")).Group("kind").Order("kind").Scan(&purged).Error; e != nil {
		return nil, e
	}
	removed := []retentionImpact{}
	for _, row := range purged {
		label := labels[row.Kind]
		if label == "" {
			label = row.Kind
		}
		removed = append(removed, retentionImpact{Kind: row.Kind, Label: label, Count: row.Total})
	}
	var cursor []ConnectRetentionCursor
	if e := tx.Where("id=?", "retention").Limit(1).Find(&cursor).Error; e != nil {
		return nil, e
	}
	var sweptAt *time.Time
	if len(cursor) == 1 {
		sweptAt = cursor[0].SweptAt
	}
	return map[string]any{
		"version":   p.Version,
		"retention": effective,
		"overrides": map[string]any{"messageRetentionDays": p.MessageRetentionDays, "fileRetentionDays": p.FileRetentionDays, "recordingRetentionDays": p.RecordingRetentionDays},
		"defaults":  map[string]int{"messages": s.opts.MessageRetentionDays, "files": s.opts.MediaRetentionDays, "recordings": s.recordingRetentionDefault()},
		"limits":    map[string]int{"messages": maxRetentionDays, "files": maxRetentionDays, "recordings": s.recordingRetentionLimit()},
		"guests":    map[string]any{"allowed": p.GuestsAllowed, "linkMaxMinutes": p.GuestLinkMaxMinutes, "linkMaxUses": p.GuestLinkMaxUses},
		"editors":   map[string]string{"retention": p.RetentionEditor, "guests": p.GuestEditor, "holds": p.HoldEditor, "exports": p.ExportEditor},
		"can":       map[string]bool{"retention": canEditPolicy(a.CompanyRole, p.RetentionEditor), "guests": canEditPolicy(a.CompanyRole, p.GuestEditor), "holds": canEditPolicy(a.CompanyRole, p.HoldEditor), "exports": canEditPolicy(a.CompanyRole, p.ExportEditor)},
		"role":      a.CompanyRole, "kinds": kinds,
		"rooms": rooms, "hiddenRooms": hidden, "moreRooms": more,
		"holds": holds, "removedLast30Days": removed, "lastSweepAt": sweptAt, "updatedAt": p.UpdatedAt,
	}, nil
}

// hiddenRoom: the room answers 404 or a ban to this person.
func hiddenRoom(e error) bool {
	a, ok := e.(*apiError)
	return ok && (a.Status == 404 || a.Status == 403)
}

func (s *Server) holdViews(tx *gorm.DB, a *conversationScope, labels map[string]string) ([]map[string]any, error) {
	var rows []ConnectRetentionHold
	if e := tx.Where("company_id=? AND released_at IS NULL", a.CompanyID).Order("placed_at DESC,id").Limit(policyListLimit).Find(&rows).Error; e != nil {
		return nil, e
	}
	out := []map[string]any{}
	for _, h := range rows {
		view, e := s.holdView(tx, a, h, labels)
		if e != nil {
			return nil, e
		}
		out = append(out, view)
	}
	return out, nil
}

// holdView hides the room, item and reason of a hold on a room the reader
// cannot open; the hold itself stays listed so it can be released.
func (s *Server) holdView(tx *gorm.DB, a *conversationScope, h ConnectRetentionHold, labels map[string]string) (map[string]any, error) {
	label := "Everything"
	if h.Kind != "" {
		if label = labels[h.Kind]; label == "" {
			label = h.Kind
		}
	}
	view := map[string]any{"id": h.ID, "scope": "company", "kind": h.Kind, "label": label, "placedBy": h.PlacedBy, "placedAt": h.PlacedAt, "reason": h.Reason}
	if h.ConversationID == "" {
		return view, nil
	}
	view["scope"] = "room"
	scope, e := conversationAccess(tx, a.UserID, a.CompanyID, h.ConversationID)
	if hiddenRoom(e) {
		view["hidden"], view["reason"] = true, ""
		return view, nil
	}
	if e != nil {
		return nil, e
	}
	view["conversationId"], view["title"], view["itemId"] = h.ConversationID, scope.Conversation.Title, h.ItemID
	return view, nil
}

// previewConnectPolicy: POST /connect/v2/policy/preview. Changes nothing.
func (s *Server) previewConnectPolicy(w http.ResponseWriter, r *http.Request) error {
	var input companyPolicyInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var out map[string]any
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		p, e := companyPolicy(tx, a.CompanyID)
		if e != nil {
			return e
		}
		next, e := input.applyTo(p, a.CompanyRole)
		if e != nil {
			return e
		}
		review, e := s.companyReview(tx, p, next)
		if e != nil {
			return e
		}
		out, e = s.retentionEffect(a, review, time.Now())
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// patchConnectPolicy: PATCH /connect/v2/policy.
func (s *Server) patchConnectPolicy(w http.ResponseWriter, r *http.Request) error {
	var input companyPolicyInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.ExpectedVersion == nil {
		return invalid("Send the policy version you reviewed.")
	}
	var out map[string]any
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !leadership(a.CompanyRole) {
			return denied()
		}
		p, e := lockCompanyPolicy(tx, a.CompanyID)
		if e != nil {
			return e
		}
		next, e := input.applyTo(p, a.CompanyRole)
		if e != nil {
			return e
		}
		if *input.ExpectedVersion != p.Version {
			return conflict()
		}
		if input.retentionInput.set() {
			review, e := s.companyReview(tx, p, next)
			if e != nil {
				return e
			}
			if e := s.confirmRetention(a, review, input.Confirmation, time.Now()); e != nil {
				return e
			}
		}
		next.Version, next.UpdatedBy, next.UpdatedAt = p.Version+1, a.UserID, time.Now().UTC()
		if e := tx.Save(&next).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "policy:company", "connect_policy_changed", policyAudit(p), policyAudit(next)); e != nil {
			return e
		}
		out, e = s.policyView(tx, a, next)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// --- One room ----------------------------------------------------------------

func (s *Server) roomRetentionView(tx *gorm.DB, a *conversationScope, company ConnectCompanyPolicy, room ConnectRoomPolicy) (map[string]any, error) {
	var held int64
	if e := tx.Model(&ConnectRetentionHold{}).Where("company_id=? AND released_at IS NULL AND (conversation_id='' OR conversation_id=?)", a.CompanyID, a.Conversation.ID).Count(&held).Error; e != nil {
		return nil, e
	}
	return map[string]any{
		"conversationId": a.Conversation.ID,
		"retention":      s.resolveRetention(company, room),
		"companyDefault": s.resolveRetention(company, ConnectRoomPolicy{}),
		"overrides":      map[string]any{"messageRetentionDays": room.MessageRetentionDays, "fileRetentionDays": room.FileRetentionDays, "recordingRetentionDays": room.RecordingRetentionDays},
		"version":        room.Version,
		// Readers learn that automatic deletion is paused, not why or by whom.
		// Someone who can only discover the channel (from_join, not joined)
		// reads its retention like its topic, but not that it is on hold.
		"onHold":  held > 0 && (a.Joined || publicReadable(a.Conversation)),
		"canEdit": canSetRoomRetention(a, company),
		"limits":  map[string]int{"messages": maxRetentionDays, "files": maxRetentionDays, "recordings": s.recordingRetentionLimit()},
	}, nil
}

// publicReadable: the history is readable without joining.
func publicReadable(c Conversation) bool {
	return c.Public && c.HistoryVisibility != historyFromJoin
}

// canSetRoomRetention: a retention editor who can open the room. Direct
// messages always follow the company.
func canSetRoomRetention(a *conversationScope, company ConnectCompanyPolicy) bool {
	return a.Conversation.Kind != "dm" && canEditPolicy(a.CompanyRole, company.RetentionEditor)
}

// getRoomRetention: GET /conversations/{id}/retention, for everyone who can
// read the room.
func (s *Server) getRoomRetention(w http.ResponseWriter, r *http.Request) error {
	var out map[string]any
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		company, e := companyPolicy(tx, a.CompanyID)
		if e != nil {
			return e
		}
		room, e := roomPolicy(tx, a.CompanyID, a.Conversation.ID)
		if e != nil {
			return e
		}
		out, e = s.roomRetentionView(tx, a, company, room)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

type roomRetentionInput struct {
	ExpectedVersion *int64 `json:"expectedVersion"`
	retentionInput
	Confirmation string `json:"confirmation"`
}

// next authorizes and applies a room change.
func (in roomRetentionInput) next(a *conversationScope, company ConnectCompanyPolicy, room ConnectRoomPolicy) (ConnectRoomPolicy, error) {
	if !leadership(a.CompanyRole) || !canEditPolicy(a.CompanyRole, company.RetentionEditor) {
		return room, denied()
	}
	if a.Conversation.Kind == "dm" {
		return room, invalid("Direct messages follow the company's retention.")
	}
	next := room
	return next, in.retentionInput.apply(&next.MessageRetentionDays, &next.FileRetentionDays, &next.RecordingRetentionDays, &next.FilesManaged)
}

// previewRoomRetention: POST /conversations/{id}/retention/preview.
func (s *Server) previewRoomRetention(w http.ResponseWriter, r *http.Request) error {
	var input roomRetentionInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var out map[string]any
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		company, e := companyPolicy(tx, a.CompanyID)
		if e != nil {
			return e
		}
		room, e := roomPolicy(tx, a.CompanyID, a.Conversation.ID)
		if e != nil {
			return e
		}
		next, e := input.next(a, company, room)
		if e != nil {
			return e
		}
		review, e := s.roomReview(tx, company, room, next)
		if e != nil {
			return e
		}
		out, e = s.retentionEffect(a, review, time.Now())
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// patchRoomRetention: PATCH /conversations/{id}/retention. The room row lock
// serializes it with the retention job.
func (s *Server) patchRoomRetention(w http.ResponseWriter, r *http.Request) error {
	var input roomRetentionInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.ExpectedVersion == nil || !input.retentionInput.set() {
		return invalid("Send the version you reviewed and at least one retention.")
	}
	var out map[string]any
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if e := shareCompanyPolicy(tx, a.CompanyID); e != nil {
			return e
		}
		company, e := companyPolicy(tx, a.CompanyID)
		if e != nil {
			return e
		}
		room, e := roomPolicy(tx, a.CompanyID, a.Conversation.ID)
		if e != nil {
			return e
		}
		next, e := input.next(a, company, room)
		if e != nil {
			return e
		}
		if *input.ExpectedVersion != room.Version {
			return conflict()
		}
		review, e := s.roomReview(tx, company, room, next)
		if e != nil {
			return e
		}
		if e := s.confirmRetention(a, review, input.Confirmation, time.Now()); e != nil {
			return e
		}
		next.Version, next.UpdatedBy, next.UpdatedAt = room.Version+1, a.UserID, time.Now().UTC()
		if e := tx.Save(&next).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "room:"+a.Conversation.ID, "connect_room_retention_changed", roomPolicyAudit(room), roomPolicyAudit(next)); e != nil {
			return e
		}
		if e := appendCommunicationEvent(tx, a, eventPolicyChanged, "", 0); e != nil {
			return e
		}
		out, e = s.roomRetentionView(tx, a, company, next)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// --- Retention holds ---------------------------------------------------------

// placeRetentionHold: POST /connect/v2/policy/holds.
func (s *Server) placeRetentionHold(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ConversationID string `json:"conversationId"`
		Kind           string `json:"kind"`
		ItemID         string `json:"itemId"`
		Reason         string `json:"reason"`
		// IncludeFiles adds a hold on files with the same scope: a hold on
		// messages alone does not keep the files shared in them.
		IncludeFiles bool `json:"includeFiles"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	input.Reason = strings.TrimSpace(input.Reason)
	if input.Reason == "" || utf8.RuneCountInString(input.Reason) > 500 {
		return invalid("Say why this content must be kept (up to 500 characters).")
	}
	if input.ItemID != "" && (input.Kind == "" || input.ConversationID == "") {
		return invalid("A hold on one item names its room and content type.")
	}
	if input.IncludeFiles && (input.Kind != "messages" || input.ItemID != "") {
		return invalid("Files can be included in a hold on the messages of a conversation or the company.")
	}
	var source *retentionSource
	labels := s.retentionLabels()
	for _, src := range s.retentionKinds() {
		if src.Kind == input.Kind {
			found := src
			source = &found
		}
	}
	if input.Kind != "" && source == nil {
		return invalid("Choose a content type from the list.")
	}
	var out map[string]any
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !leadership(a.CompanyRole) {
			return denied()
		}
		if input.ConversationID != "" {
			// The room lock serializes the hold with a purge in that room.
			var c Conversation
			if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND id=?", a.CompanyID, input.ConversationID).Limit(1).Find(&c).Error; e != nil {
				return e
			}
			if _, e := conversationAccess(tx, a.UserID, a.CompanyID, input.ConversationID); e != nil {
				return e
			}
		}
		p, e := lockCompanyPolicy(tx, a.CompanyID)
		if e != nil {
			return e
		}
		if !canEditPolicy(a.CompanyRole, p.HoldEditor) {
			return denied()
		}
		if input.ItemID != "" {
			var n int64
			if e := source.Live(tx).Where(source.Table+".company_id=? AND "+source.Table+".conversation_id=? AND "+source.id()+"=?", a.CompanyID, input.ConversationID, input.ItemID).Count(&n).Error; e != nil {
				return e
			}
			if n == 0 {
				return missing()
			}
		}
		hold, placed, e := placeHold(tx, a, input.ConversationID, input.Kind, input.ItemID, input.Reason)
		if e != nil {
			return e
		}
		if !placed {
			return &apiError{409, "hold_exists", "This content is already on hold.", nil}
		}
		if input.IncludeFiles {
			// Files already on hold stay so.
			if _, _, e := placeHold(tx, a, input.ConversationID, "files", "", input.Reason); e != nil {
				return e
			}
		}
		out, e = s.holdView(tx, a, hold, labels)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"hold": out})
}

// placeHold adds and audits one hold unless the same one is active.
func placeHold(tx *gorm.DB, a *conversationScope, conversationID, kind, itemID, reason string) (ConnectRetentionHold, bool, error) {
	var same int64
	if e := tx.Model(&ConnectRetentionHold{}).Where("company_id=? AND released_at IS NULL AND conversation_id=? AND kind=? AND item_id=?", a.CompanyID, conversationID, kind, itemID).Count(&same).Error; e != nil || same > 0 {
		return ConnectRetentionHold{}, false, e
	}
	hold := ConnectRetentionHold{ID: newID("hold"), CompanyID: a.CompanyID, ConversationID: conversationID, Kind: kind, ItemID: itemID, Reason: reason, PlacedBy: a.UserID, PlacedAt: time.Now().UTC()}
	if e := tx.Create(&hold).Error; e != nil {
		return hold, false, e
	}
	return hold, true, connectAudit(tx, a.CompanyID, a.UserID, "hold:"+hold.ID, "connect_retention_hold_placed", nil, holdAudit(hold))
}

func holdAudit(h ConnectRetentionHold) map[string]any {
	return map[string]any{"conversationId": h.ConversationID, "kind": h.Kind, "itemId": h.ItemID, "reason": h.Reason}
}

// activeHold loads an active hold of the company for an editor of holds.
func activeHold(tx *gorm.DB, a *conversationScope, id, lock string) (ConnectRetentionHold, error) {
	var rows []ConnectRetentionHold
	if !leadership(a.CompanyRole) {
		return ConnectRetentionHold{}, denied()
	}
	p, e := companyPolicy(tx, a.CompanyID)
	if e != nil {
		return ConnectRetentionHold{}, e
	}
	if !canEditPolicy(a.CompanyRole, p.HoldEditor) {
		return ConnectRetentionHold{}, denied()
	}
	if e := lockCommunicationRow(tx, lock).Where("company_id=? AND id=?", a.CompanyID, id).Limit(1).Find(&rows).Error; e != nil {
		return ConnectRetentionHold{}, e
	}
	if len(rows) == 0 {
		return ConnectRetentionHold{}, missing()
	}
	if rows[0].ReleasedAt != nil {
		return rows[0], &apiError{409, "hold_released", "This hold was already released.", nil}
	}
	return rows[0], nil
}

// previewHoldRelease: POST /connect/v2/policy/holds/{hid}/release/preview.
func (s *Server) previewHoldRelease(w http.ResponseWriter, r *http.Request) error {
	var out map[string]any
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		hold, e := activeHold(tx, a, r.PathValue("hid"), "")
		if e != nil {
			return e
		}
		review, e := s.releaseReview(tx, a, hold)
		if e != nil {
			return e
		}
		out, e = s.retentionEffect(a, review, time.Now())
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// releaseRetentionHold: POST /connect/v2/policy/holds/{hid}/release. Content
// past its retention is deleted by the next runs, so it needs a valid
// confirmation in every case.
func (s *Server) releaseRetentionHold(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Confirmation string `json:"confirmation"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		hold, e := activeHold(tx, a, r.PathValue("hid"), "")
		if e != nil {
			return e
		}
		// Lock order as for placing: room, company policy, hold. Under these
		// no policy, override or hold can change while this decides.
		if hold.ConversationID != "" {
			var c []Conversation
			if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND id=?", a.CompanyID, hold.ConversationID).Limit(1).Find(&c).Error; e != nil {
				return e
			}
		}
		if _, e := lockCompanyPolicy(tx, a.CompanyID); e != nil {
			return e
		}
		if hold, e = activeHold(tx, a, hold.ID, "UPDATE"); e != nil {
			return e
		}
		review, e := s.releaseReview(tx, a, hold)
		if e != nil {
			return e
		}
		if e := s.confirmRetention(a, review, input.Confirmation, time.Now()); e != nil {
			return e
		}
		if e := tx.Model(&ConnectRetentionHold{}).Where("id=?", hold.ID).Updates(map[string]any{"released_at": time.Now().UTC(), "released_by": a.UserID}).Error; e != nil {
			return e
		}
		return connectAudit(tx, a.CompanyID, a.UserID, "hold:"+hold.ID, "connect_retention_hold_released", holdAudit(hold), nil)
	})
	if e != nil {
		return e
	}
	return ok(w, r.PathValue("hid"))
}

func (s *Server) policyRoutes() {
	base := "/api/companies/{cid}/connect/v2/policy"
	s.route("GET "+base, s.getConnectPolicy)
	s.route("PATCH "+base, s.patchConnectPolicy)
	s.route("POST "+base+"/preview", s.previewConnectPolicy)
	s.route("POST "+base+"/holds", s.placeRetentionHold)
	s.route("POST "+base+"/holds/{hid}/release/preview", s.previewHoldRelease)
	s.route("POST "+base+"/holds/{hid}/release", s.releaseRetentionHold)
	s.route("GET /api/companies/{cid}/conversations/{id}/retention", s.getRoomRetention)
	s.route("POST /api/companies/{cid}/conversations/{id}/retention/preview", s.previewRoomRetention)
	s.route("PATCH /api/companies/{cid}/conversations/{id}/retention", s.patchRoomRetention)
	s.auditExportRoutes()
}
