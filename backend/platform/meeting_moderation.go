package platform

import (
	"errors"
	"net/http"
	"slices"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"
)

// T039: host roles and moderation.
//
// Roles are per meeting occurrence:
//   - host: one per occurrence, the meeting's organizer by default
//     (connect_meeting_controls.host_id, '' = organizer). Only the host
//     promotes and demotes co-hosts, transfers the host role, ends the meeting
//     for all and may record (meetingCanRecord, used by T044).
//   - cohost: a member the host promoted (never a guest: CHECK and 422). A
//     co-host moderates participants but cannot act on the host, change
//     roles of others or end the meeting for all. The role is bound to the
//     room membership epoch it was granted under.
//   - participant: everyone else, members and admitted guests.
//
// Every role needs current access: the person must still be able to host or
// join calls in the meeting's room (conversationAccess, epochs, T020), so a
// host or co-host who leaves the room or the company loses the role at once.
// When the host is gone (or the organizer, for the series), a co-host or a
// room admin takes over (claim_host, POST /meetings/{m}/organizer), audited.
//
// Moderation actions (POST .../occurrences/{o}/moderation) are idempotent by
// state (an action whose result already holds answers changed=false and
// writes nothing), audited (connect_meeting_<action>), sent to the affected
// member as a realtime "moderation" frame (meeting_moderation_realtime.go),
// and enforced on the server: new call grants carry only the permitted
// sources (meetingMemberCallSources / meetingGuestCallSources), a removed
// person gets no grant and their live grant ends in the same commit, and the
// change is queued to the provider (meeting_provider.go). No moderator can
// unmute anyone: muting removes the microphone permission, and only the
// person can take it back (unmute_self), unless the meeting's audio lock
// (mute-all without "allow unmute") forbids it; a moderator's request_unmute
// lifts that lock for that person only and asks them.

const (
	meetingRoleHost        = "host"
	meetingRoleCohost      = "cohost"
	meetingRoleParticipant = "participant"
	meetingRoleNone        = "none"

	principalMember = "member"
	principalGuest  = "guest"

	// A repeated unmute request within this gap is the same request.
	meetingUnmuteRequestGap = 10 * time.Second
)

type ConnectMeetingControl struct {
	OccurrenceID   string     `gorm:"primaryKey;size:80"`
	CompanyID      string     `gorm:"size:80;not null;index:connect_meeting_controls_meeting,priority:1"`
	MeetingID      string     `gorm:"size:80;not null;index:connect_meeting_controls_meeting,priority:2"`
	ConversationID string     `gorm:"size:80;not null"`
	HostID         string     `gorm:"size:80;not null;default:''"`
	AudioLocked    bool       `gorm:"not null;default:false"`
	EndedAt        *time.Time `gorm:""`
	EndedBy        string     `gorm:"size:80;not null;default:''"`
	Version        int64      `gorm:"not null"`
	UpdatedAt      time.Time  `gorm:"not null"`
}

func (ConnectMeetingControl) TableName() string { return "connect_meeting_controls" }

type ConnectMeetingParticipant struct {
	OccurrenceID      string     `gorm:"primaryKey;size:80"`
	PrincipalID       string     `gorm:"primaryKey;size:80"`
	CompanyID         string     `gorm:"size:80;not null"`
	MeetingID         string     `gorm:"size:80;not null"`
	ConversationID    string     `gorm:"size:80;not null"`
	PrincipalKind     string     `gorm:"size:8;not null;check:connect_meeting_participants_kind_check,principal_kind IN ('member','guest')"`
	Role              string     `gorm:"size:16;not null;check:connect_meeting_participants_role_check,role IN ('cohost','participant') AND (principal_kind = 'member' OR role = 'participant')"`
	RoleEpoch         int64      `gorm:"not null;default:0"`
	CallID            string     `gorm:"size:80;not null;default:''"`
	AudioMuted        bool       `gorm:"not null;default:false"`
	UnmuteAllowed     bool       `gorm:"not null;default:false"`
	VideoStopped      bool       `gorm:"not null;default:false"`
	ShareStopped      bool       `gorm:"not null;default:false"`
	Listener          bool       `gorm:"not null;default:false"` // Came in after MEETING_FREE_SPEAKERS people (meeting_large.go).
	Removed           bool       `gorm:"not null;default:false"`
	RemovedBy         string     `gorm:"size:80;not null;default:''"`
	RemovedAt         *time.Time `gorm:""`
	UnmuteRequestedAt *time.Time `gorm:""`
	JoinedAt          *time.Time `gorm:""`
	InCallAt          *time.Time `gorm:""` // Last seen connected (meeting_presence.go); a token alone does not set it.
	Version           int64      `gorm:"not null"`
	UpdatedAt         time.Time  `gorm:"not null"`
}

func (ConnectMeetingParticipant) TableName() string { return "connect_meeting_participants" }

// migrateMeetingModeration creates the T039 tables from the models (same
// CHECKs, uniques and index names as migration 94; its foreign keys are in
// the migration only, as for T037). The meeting lock is T038's
// (connect_meeting_lobbies.locked): one lock state for both endpoints.
func migrateMeetingModeration(db *gorm.DB) error {
	return db.AutoMigrate(&ConnectMeetingControl{}, &ConnectMeetingParticipant{}, &ConnectMeetingModerationNotice{}, &ConnectMeetingNoticeCounter{}, &ConnectMeetingProviderOp{})
}

// --- Errors ------------------------------------------------------------------

func meetingRemovedError() error {
	return &apiError{403, "meeting_removed", "A host removed you from this meeting.", nil}
}
func meetingEndedForAllError() error {
	return &apiError{409, "meeting_ended", "The host ended this meeting for everyone.", nil}
}
func participantNotFound() error {
	return &apiError{404, "participant_not_found", "This person is not in the meeting.", nil}
}
func moderationDenied(code, message string) error { return &apiError{403, code, message, nil} }

// --- Authority -------------------------------------------------------------------

// meetingUserCanHost: the user is unsuspended, an active company member and
// can host calls in the room with full (not preview) access.
func meetingUserCanHost(tx *gorm.DB, companyID, conversationID, userID string) (bool, error) {
	if userID == "" {
		return false, nil
	}
	var u User
	if e := tx.Where("id=?", userID).Limit(1).Find(&u).Error; e != nil {
		return false, e
	}
	if u.ID == "" || u.Suspended {
		return false, nil
	}
	scope, e := conversationAccess(tx, userID, companyID, conversationID)
	if e != nil {
		var refused *apiError
		if errors.As(e, &refused) {
			return false, nil
		}
		return false, e
	}
	return !scope.previewOnly() && scope.can(roomCall), nil
}

// readMeetingControl returns the occurrence's controls (defaults when none
// were written yet).
func readMeetingControl(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence) (ConnectMeetingControl, error) {
	var c ConnectMeetingControl
	if e := tx.Where("company_id=? AND occurrence_id=?", m.CompanyID, o.ID).Limit(1).Find(&c).Error; e != nil {
		return c, e
	}
	if c.OccurrenceID == "" {
		c = ConnectMeetingControl{OccurrenceID: o.ID, CompanyID: m.CompanyID, MeetingID: m.ID, ConversationID: m.ConversationID}
	}
	return c, nil
}

// lockMeetingControl reads the occurrence's controls for update. When none
// were written yet it returns the defaults with version 0 and writes nothing:
// the row is created by the first change (touchControls; the caller holds
// the meeting row lock, so creation is serialized), so a no-op action leaves
// no row behind.
func lockMeetingControl(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence) (ConnectMeetingControl, error) {
	var c ConnectMeetingControl
	if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND occurrence_id=?", m.CompanyID, o.ID).Limit(1).Find(&c).Error; e != nil {
		return c, e
	}
	if c.OccurrenceID == "" {
		c = ConnectMeetingControl{OccurrenceID: o.ID, CompanyID: m.CompanyID, MeetingID: m.ID, ConversationID: m.ConversationID}
	}
	return c, nil
}

// removedTargetError: roles go only to people in the meeting; someone removed
// from this occurrence must be re-admitted first.
func removedTargetError() error {
	return &apiError{422, "participant_removed", "This person was removed from the meeting. Re-admit them first.", nil}
}

// meetingHostPresent: the host can still host the occurrence (call rights in
// the room, not suspended) and was not removed from it. A removed host is
// absent, so a co-host or admin may take over.
func meetingHostPresent(tx *gorm.DB, m ConnectMeeting, occurrenceID, hostID string) (bool, error) {
	ok, e := meetingUserCanHost(tx, m.CompanyID, m.ConversationID, hostID)
	if e != nil || !ok {
		return false, e
	}
	p, e := readParticipant(tx, m.CompanyID, occurrenceID, hostID, false)
	return e == nil && !p.Removed, e
}

func meetingHostOf(m ConnectMeeting, c ConnectMeetingControl) string {
	if c.HostID != "" {
		return c.HostID
	}
	return m.OrganizerID
}

// meetingOccurrenceHostAvailable: someone who may host the occurrence is
// still able to (the current host, or else the organizer, unless they were
// removed from it). Guest access (T037) derives from it.
func meetingOccurrenceHostAvailable(tx *gorm.DB, m ConnectMeeting, occurrenceID string) (bool, error) {
	var c ConnectMeetingControl
	if e := tx.Where("company_id=? AND occurrence_id=?", m.CompanyID, occurrenceID).Limit(1).Find(&c).Error; e != nil {
		return false, e
	}
	return meetingHostAvailableForControl(tx, m, occurrenceID, c)
}

func meetingHostAvailableForControl(tx *gorm.DB, m ConnectMeeting, occurrenceID string, c ConnectMeetingControl) (bool, error) {
	if c.HostID != "" && c.HostID != m.OrganizerID {
		if ok, e := meetingHostPresent(tx, m, occurrenceID, c.HostID); e != nil || ok {
			return ok, e
		}
	}
	if p, e := readParticipant(tx, m.CompanyID, occurrenceID, m.OrganizerID, false); e != nil || p.Removed {
		return false, e
	}
	return meetingHostAuthorized(tx, m)
}

func readParticipant(tx *gorm.DB, companyID, occurrenceID, principalID string, lock bool) (ConnectMeetingParticipant, error) {
	var p ConnectMeetingParticipant
	q := tx
	if lock {
		q = lockCommunicationRow(tx, "UPDATE")
	}
	e := q.Where("company_id=? AND occurrence_id=? AND principal_id=?", companyID, occurrenceID, principalID).Limit(1).Find(&p).Error
	return p, e
}

// meetingRoleOf is a member's current role in the occurrence ("none" without
// the right to join the room's calls).
func meetingRoleOf(a *conversationScope, m ConnectMeeting, c ConnectMeetingControl, p ConnectMeetingParticipant) string {
	if a.previewOnly() || !a.can(roomCall) {
		return meetingRoleNone
	}
	// Someone removed from the occurrence is never its host or a co-host,
	// whatever made them one (the organizer route manages the series and does
	// not look at a single occurrence).
	if p.Removed {
		return meetingRoleParticipant
	}
	if meetingHostOf(m, c) == a.UserID {
		return meetingRoleHost
	}
	if p.PrincipalID == a.UserID && p.Role == meetingRoleCohost && p.RoleEpoch == a.Epoch {
		return meetingRoleCohost
	}
	return meetingRoleParticipant
}

// memberRoleIn is another member's current role (their access is resolved
// here, fail closed).
func memberRoleIn(tx *gorm.DB, m ConnectMeeting, c ConnectMeetingControl, userID string) (string, *conversationScope, error) {
	scope, e := conversationAccess(tx, userID, m.CompanyID, m.ConversationID)
	if e != nil {
		var refused *apiError
		if errors.As(e, &refused) {
			return meetingRoleNone, nil, nil
		}
		return "", nil, e
	}
	var u User
	if e := tx.Where("id=?", userID).Limit(1).Find(&u).Error; e != nil {
		return "", nil, e
	}
	if u.ID == "" || u.Suspended {
		return meetingRoleNone, nil, nil
	}
	p, e := readParticipant(tx, m.CompanyID, c.OccurrenceID, userID, false)
	if e != nil {
		return "", nil, e
	}
	return meetingRoleOf(scope, m, c, p), scope, nil
}

func moderatorRole(role string) bool { return role == meetingRoleHost || role == meetingRoleCohost }

// meetingCanRecord is the host-only recording check, signature (tx, a, call)
// as in T044 (product decision): in a meeting's call, the CURRENT host of the
// occurrence the call is bound to (after a transfer or claim, T039), while
// the meeting and occurrence are scheduled and not ended for everyone; in any
// other room call, whoever started it. Either way the person must still hold
// the room's call right. The wider rule (host, or a company admin who is in
// the call) is T044's recordingMayControl, which captions reuse; it never
// lives here.
func meetingCanRecord(tx *gorm.DB, a *conversationScope, call CommunicationCall) (bool, error) {
	if a == nil || a.UserID == "" || a.previewOnly() || !a.can(roomCall) {
		return false, nil
	}
	bound, ok, e := meetingCallBinding(tx, call.CompanyID, call.ID)
	if e != nil {
		return false, e
	}
	if !ok {
		return call.CreatedBy != "" && call.CreatedBy == a.UserID, nil
	}
	m, o, ok, e := meetingOfCall(tx, call)
	if e != nil || !ok || bound.OccurrenceID != o.ID {
		// Bound to an occurrence that cannot be read: nobody hosts it.
		return false, e
	}
	c, e := readMeetingControl(tx, m, o)
	if e != nil {
		return false, e
	}
	if c.EndedAt != nil || m.State != meetingScheduled || o.State != meetingScheduled {
		return false, nil
	}
	p, e := readParticipant(tx, a.CompanyID, o.ID, a.UserID, false)
	if e != nil {
		return false, e
	}
	return meetingRoleOf(a, m, c, p) == meetingRoleHost, nil
}

// --- Call seams (T028) ----------------------------------------------------------

// meetingOccurrenceForCall finds the occurrence the call is bound to
// (meetingCallBinding; "" ID when the call is not a meeting call). Calls are
// reused across occurrences, so occurrences.call_id does not decide it.
func meetingOccurrenceForCall(tx *gorm.DB, call CommunicationCall) (ConnectMeetingOccurrence, error) {
	_, o, _, e := meetingOfCall(tx, call)
	return o, e
}

// meetingOfCall is the meeting and occurrence the call is bound to now.
func meetingOfCall(tx *gorm.DB, call CommunicationCall) (ConnectMeeting, ConnectMeetingOccurrence, bool, error) {
	var m ConnectMeeting
	var o ConnectMeetingOccurrence
	bound, ok, e := meetingCallBinding(tx, call.CompanyID, call.ID)
	if e != nil || !ok {
		return m, o, false, e
	}
	if e := tx.Where("company_id=? AND id=?", call.CompanyID, bound.MeetingID).Limit(1).Find(&m).Error; e != nil {
		return m, o, false, e
	}
	if e := tx.Where("company_id=? AND meeting_id=? AND id=?", call.CompanyID, bound.MeetingID, bound.OccurrenceID).Limit(1).Find(&o).Error; e != nil {
		return m, o, false, e
	}
	return m, o, m.ID != "" && o.ID != "", nil
}

// meetingCallParticipant is the principal's moderation row in the occurrence
// the call is bound to now (no PrincipalID: none, or not a meeting call). A
// row of an earlier occurrence that used the same call never counts.
func meetingCallParticipant(tx *gorm.DB, companyID, callID, principalID string) (ConnectMeetingParticipant, error) {
	var p ConnectMeetingParticipant
	bound, ok, e := meetingCallBinding(tx, companyID, callID)
	if e != nil || !ok {
		return p, e
	}
	return readParticipant(tx, companyID, bound.OccurrenceID, principalID, false)
}

// seedMeetingParticipants gives the members already connected to a call the
// meeting adopts (bindMeetingLobbyCall) their moderation rows, seen at the
// bind: they are in the call, so neither the host nor anyone else counts as
// away or absent at once. Removed people stay removed.
func seedMeetingParticipants(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence, call CommunicationCall, now time.Time) error {
	var rows []CommunicationCallParticipant
	if e := tx.Where("call_id=?", call.ID).Order("user_id").Find(&rows).Error; e != nil {
		return e
	}
	for _, cp := range rows {
		if !participantPresent(cp, now) {
			continue
		}
		p, e := readParticipant(tx, m.CompanyID, o.ID, cp.UserID, true)
		if e != nil {
			return e
		}
		if p.PrincipalID == "" {
			p = ConnectMeetingParticipant{OccurrenceID: o.ID, PrincipalID: cp.UserID, CompanyID: m.CompanyID, MeetingID: m.ID, ConversationID: m.ConversationID, PrincipalKind: principalMember, Role: meetingRoleParticipant,
				CallID: call.ID, JoinedAt: &now, InCallAt: &now, Version: 1, UpdatedAt: now}
			if e := tx.Create(&p).Error; e != nil {
				return e
			}
			continue
		}
		if p.Removed {
			continue
		}
		joined := p.JoinedAt
		if joined == nil {
			joined = &now
		}
		if e := tx.Model(&ConnectMeetingParticipant{}).Where("occurrence_id=? AND principal_id=?", o.ID, cp.UserID).Updates(map[string]any{"call_id": call.ID, "joined_at": joined, "in_call_at": now, "version": p.Version + 1, "updated_at": now}).Error; e != nil {
			return e
		}
	}
	return nil
}

// moderatedSources removes the sources a moderator restricted.
func moderatedSources(base []string, p ConnectMeetingParticipant) []string {
	out := []string{}
	for _, source := range base {
		switch source {
		case "microphone":
			if p.AudioMuted {
				continue
			}
		case "camera":
			if p.VideoStopped {
				continue
			}
		case "screen_share", "screen_share_audio":
			if p.ShareStopped {
				continue
			}
		}
		out = append(out, source)
	}
	return out
}

// Admitted guests in video meetings may present, subject to the same
// occurrence-level moderation as other participants.
func guestCallSources(kind string) []string {
	if kind == "video" {
		return []string{callSourceMicrophone, callSourceCamera, callSourceScreenShare, callSourceScreenShareAudio}
	}
	return []string{callSourceMicrophone}
}

// meetingMemberCallSources is the T039 gate on a member's call grant, with
// its writes. callToken calls it inside its room transaction, after the lobby
// admission (meetingCallAdmission, which refuses ended and removed already)
// and before the grant is issued (issueCallGrant reads the sources through
// callGrantSources, the one read-only rule). Contract:
//   - a call that no occurrence is bound to: base is returned as is;
//   - the occurrence was ended for all: meeting_ended (409);
//   - the person was removed from the occurrence: meeting_removed (403), no
//     grant (re-admission by a moderator is the only way back);
//   - otherwise it records the participation in the bound occurrence (call,
//     first join; a new joiner is muted while the audio lock is on) and
//     returns base minus the sources a moderator restricted.
//
// Who may enter at all (the lock, the lobby, seats) is T038's admission.
func meetingMemberCallSources(tx *gorm.DB, a *conversationScope, call CommunicationCall, base []string, now time.Time) ([]string, error) {
	m, o, ok, e := meetingOfCall(tx, call)
	if e != nil || !ok {
		return base, e
	}
	c, e := readMeetingControl(tx, m, o)
	if e != nil {
		return nil, e
	}
	if c.EndedAt != nil {
		return nil, meetingEndedForAllError()
	}
	p, e := readParticipant(tx, a.CompanyID, o.ID, a.UserID, true)
	if e != nil {
		return nil, e
	}
	if p.Removed {
		return nil, meetingRemovedError()
	}
	if lapsed := lapseCohost(p, a.Epoch); lapsed != p {
		p = lapsed
		if e := tx.Model(&ConnectMeetingParticipant{}).Where("occurrence_id=? AND principal_id=?", o.ID, a.UserID).Updates(map[string]any{"role": p.Role, "role_epoch": p.RoleEpoch, "unmute_allowed": p.UnmuteAllowed, "updated_at": now}).Error; e != nil {
			return nil, e
		}
	}
	role := meetingRoleOf(a, m, c, p)
	if p.PrincipalID == "" {
		p = ConnectMeetingParticipant{OccurrenceID: o.ID, PrincipalID: a.UserID, CompanyID: a.CompanyID, MeetingID: m.ID, ConversationID: m.ConversationID, PrincipalKind: principalMember, Role: meetingRoleParticipant,
			AudioMuted: c.AudioLocked && !moderatorRole(role), CallID: call.ID, JoinedAt: &now, Version: 1, UpdatedAt: now}
		if e := tx.Create(&p).Error; e != nil {
			return nil, e
		}
	} else if p.CallID != call.ID || p.JoinedAt == nil {
		joined := p.JoinedAt
		if joined == nil {
			joined = &now
		}
		if e := tx.Model(&ConnectMeetingParticipant{}).Where("occurrence_id=? AND principal_id=?", o.ID, a.UserID).Updates(map[string]any{"call_id": call.ID, "joined_at": joined, "updated_at": now}).Error; e != nil {
			return nil, e
		}
	}
	// A host or co-host muted earlier stays muted until they unmute
	// themselves (they always may); the audio lock never holds them.
	return moderatedSources(base, p), nil
}

// meetingGrantRemoved: the principal was removed from the occurrence the call
// is bound to now (a reused call ignores removals from an earlier
// occurrence). The per-second grant checks refuse such a grant.
func meetingGrantRemoved(tx *gorm.DB, companyID, callID, principalID string) (bool, error) {
	p, e := meetingCallParticipant(tx, companyID, callID, principalID)
	return p.Removed, e
}

// callGrantSources answers "which sources may this member grant publish now":
// the room policy (callPublishSources, T032), narrowed by the moderation row
// of the occurrence the call is bound to (T039). It only reads. The join token
// (issueCallGrant: /token, /renew, /handoff), the publish.sources answer, the
// provider permission of a moderation change (x.apply) and the gateway's
// token check are all made from it, so they can never disagree.
//
// T043: on a stage the person's role narrows it further: a speaker keeps the
// room policy's sources, a listener (or someone without a current role)
// publishes nothing. A stage session is never a meeting's call.
func callGrantSources(tx *gorm.DB, a *conversationScope, call CommunicationCall, userID string) ([]string, error) {
	sources := callPublishSources(call.Kind, a)
	if call.Stage {
		p, e := readStageParticipant(tx, call.ID, userID, "")
		if e != nil {
			return nil, e
		}
		return stageCallSources(a, call, p, sources), nil
	}
	p, e := meetingCallParticipant(tx, call.CompanyID, call.ID, userID)
	if e != nil {
		return nil, e
	}
	if p.PrincipalID == "" {
		return sources, nil
	}
	return moderatedSources(sources, p), nil
}

// guestGrantSources is callGrantSources for a meeting guest: the T037 guest
// grant narrowed by the guest's moderation row of the bound occurrence.
//
// T043: a guest never joins a stage (no room access, and a stage session is
// never a meeting's call); should a guest grant ever name one, it publishes
// nothing.
func guestGrantSources(tx *gorm.DB, call CommunicationCall, guestID string) ([]string, error) {
	if call.Stage {
		return []string{}, nil
	}
	sources := guestCallSources(call.Kind)
	p, e := meetingCallParticipant(tx, call.CompanyID, call.ID, guestID)
	if e != nil {
		return nil, e
	}
	if p.PrincipalID == "" {
		return sources, nil
	}
	return moderatedSources(sources, p), nil
}

// markMeetingRemoved writes the T039 half of a member's removal from an
// occurrence (the lobby entry is the admission half, decideMemberEntryLocked):
// no role, not in the call, no new grant until an admission clears it.
func markMeetingRemoved(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, userID string, now time.Time) error {
	p, e := readParticipant(tx, m.CompanyID, o.ID, userID, true)
	if e != nil {
		return e
	}
	if p.PrincipalID == "" {
		p = ConnectMeetingParticipant{OccurrenceID: o.ID, PrincipalID: userID, CompanyID: m.CompanyID, MeetingID: m.ID, ConversationID: m.ConversationID, PrincipalKind: principalMember, Role: meetingRoleParticipant}
	}
	p.Removed, p.RemovedBy, p.RemovedAt = true, a.UserID, &now
	p.Role, p.RoleEpoch, p.UnmuteAllowed = meetingRoleParticipant, 0, false
	p.InCallAt = nil // Re-admitted is not yet back in the call.
	p.Version++
	p.UpdatedAt = now
	if p.Version == 1 {
		return tx.Create(&p).Error
	}
	return tx.Select("*").Save(&p).Error
}

// clearMeetingRemoved: an explicit admission lets a removed member back.
func clearMeetingRemoved(tx *gorm.DB, companyID, occurrenceID, userID string, now time.Time) error {
	return tx.Model(&ConnectMeetingParticipant{}).Where("company_id=? AND occurrence_id=? AND principal_id=? AND removed=?", companyID, occurrenceID, userID, true).
		Updates(map[string]any{"removed": false, "removed_by": "", "removed_at": nil, "version": gorm.Expr("version + 1"), "updated_at": now}).Error
}

// keepMemberAdmitted gives someone who stops being a moderator of the
// occurrence (host transfer or takeover, co-host demotion) a real admitted
// lobby entry, so the lobby half of the media check (meetingCallMediaAllowed)
// does not cut their call. A removed or turned-away person gets none, and an
// admitted one keeps theirs. No seat check: they are already in the meeting.
func keepMemberAdmitted(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, userID string, now time.Time) error {
	if userID == "" {
		return nil
	}
	p, e := readParticipant(tx, m.CompanyID, o.ID, userID, false)
	if e != nil || p.Removed {
		return e
	}
	entry, e := lockMemberEntry(tx, o.ID, userID)
	if e != nil || entry.State == lobbyAdmitted || entry.TurnedAway {
		return e
	}
	before := entry.State
	if entry.ID == "" {
		entry = ConnectMeetingLobbyEntry{ID: newID("mlbe"), CompanyID: m.CompanyID, MeetingID: m.ID, OccurrenceID: o.ID, ConversationID: o.ConversationID, UserID: userID,
			State: lobbyAdmitted, Version: 1, AdmittedAt: &now, DecidedBy: a.UserID, DecidedAt: &now, CreatedAt: now}
		if e := tx.Create(&entry).Error; e != nil {
			return e
		}
	} else if e := updateLobbyEntry(tx, &entry, map[string]any{"state": lobbyAdmitted, "admitted_at": now, "end_reason": "", "decided_by": a.UserID, "decided_at": now}); e != nil {
		return e
	}
	if e := deleteLobbyNotices(tx, m.CompanyID, entry.ID); e != nil {
		return e
	}
	return connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+m.ID, "connect_meeting_lobby_admitted", map[string]any{"entryId": entry.ID, "userId": userID, "state": before}, map[string]any{"entryId": entry.ID, "userId": userID, "occurrenceId": o.ID, "state": lobbyAdmitted, "reason": "role_ended"})
}

// meetingGuestCallSources is meetingMemberCallSources for an admitted
// meeting guest (T037 guestCallToken): refusals and the row write; the token
// itself is made from guestGrantSources. A removed guest never gets here (its
// guest state is terminal).
func meetingGuestCallSources(tx *gorm.DB, gc *guestContext, call CommunicationCall, base []string, now time.Time) ([]string, error) {
	c, e := readMeetingControl(tx, gc.Meeting, gc.Occurrence)
	if e != nil {
		return nil, e
	}
	if c.EndedAt != nil {
		return nil, meetingEndedForAllError()
	}
	p, e := readParticipant(tx, gc.Guest.CompanyID, gc.Occurrence.ID, gc.Guest.ID, true)
	if e != nil {
		return nil, e
	}
	if p.Removed {
		return nil, meetingRemovedError()
	}
	if p.PrincipalID == "" {
		p = ConnectMeetingParticipant{OccurrenceID: gc.Occurrence.ID, PrincipalID: gc.Guest.ID, CompanyID: gc.Guest.CompanyID, MeetingID: gc.Meeting.ID, ConversationID: gc.Meeting.ConversationID, PrincipalKind: principalGuest, Role: meetingRoleParticipant,
			AudioMuted: c.AudioLocked, CallID: call.ID, JoinedAt: &now, Version: 1, UpdatedAt: now}
		if e := tx.Create(&p).Error; e != nil {
			return nil, e
		}
	} else if p.CallID != call.ID {
		if e := tx.Model(&ConnectMeetingParticipant{}).Where("occurrence_id=? AND principal_id=?", p.OccurrenceID, p.PrincipalID).Updates(map[string]any{"call_id": call.ID, "updated_at": now}).Error; e != nil {
			return nil, e
		}
	}
	return moderatedSources(base, p), nil
}

// meetingOccurrenceEndedForAll: a host ended this occurrence for everyone;
// it cannot be started again (T036 startMeeting).
func meetingOccurrenceEndedForAll(tx *gorm.DB, companyID, occurrenceID string) error {
	var c ConnectMeetingControl
	if e := tx.Where("company_id=? AND occurrence_id=?", companyID, occurrenceID).Limit(1).Find(&c).Error; e != nil {
		return e
	}
	if c.EndedAt != nil {
		return meetingEndedForAllError()
	}
	return nil
}

// endMeetingCallLocked ends the call bound to the occurrence for everyone
// through T028's one terminal transition (finishCall, reason
// ended_for_everyone: state, version, every member grant, the participants,
// the provider room deletion job and call_ended), then ends every guest grant
// on it (finishCall does not know guests).
func endMeetingCallLocked(tx *gorm.DB, a *conversationScope, call CommunicationCall, now time.Time) (string, error) {
	if call.ID == "" {
		return "", nil
	}
	if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND conversation_id=? AND id=?", a.CompanyID, a.Conversation.ID, call.ID).Limit(1).Find(&call).Error; e != nil {
		return "", e
	}
	if call.ID == "" || !meetingCallLive(call) {
		return "", nil
	}
	// T042: its breakout rooms close first, with the reason and the person.
	if e := closeBreakoutsForCall(tx, a.CompanyID, call.ID, breakoutReasonMeetingEnded, a.UserID, now); e != nil {
		return "", e
	}
	if _, e := finishCall(tx, a, &call, callPhaseEnded, "ended_for_everyone", "server", now); e != nil {
		return "", e
	}
	var guestGrants []ConnectMeetingGuestGrant
	if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND call_id=? AND active=?", a.CompanyID, call.ID, true).Order("id").Find(&guestGrants).Error; e != nil {
		return "", e
	}
	for _, g := range guestGrants {
		if e := endGuestGrantLocked(tx, g); e != nil {
			return "", e
		}
	}
	return call.ID, nil
}

// --- Views ---------------------------------------------------------------------

type moderationParticipantView struct {
	Kind          string `json:"kind"`
	ID            string `json:"id"`
	Name          string `json:"name"`
	Role          string `json:"role"`
	Guest         bool   `json:"guest"`
	AudioMuted    bool   `json:"audioMuted"`
	UnmuteAllowed bool   `json:"unmuteAllowed"`
	VideoStopped  bool   `json:"videoStopped"`
	Listener      bool   `json:"listener"`
	ShareStopped  bool   `json:"shareStopped"`
	Removed       bool   `json:"removed"`
	InCall        bool   `json:"inCall"`
	// Identities are the participant's live provider identities (opaque), so
	// a client can match a call tile to the person.
	Identities []string `json:"identities"`
	// Company is what a guest typed as its company (guests only).
	Company string `json:"company,omitempty"`
}

type moderationMeView struct {
	Role            string `json:"role"`
	CanModerate     bool   `json:"canModerate"`
	CanManageRoles  bool   `json:"canManageRoles"`
	CanEndForAll    bool   `json:"canEndForAll"`
	CanRecord       bool   `json:"canRecord"`
	CanClaimHost    bool   `json:"canClaimHost"`
	CanUnmute       bool   `json:"canUnmute"`
	AudioMuted      bool   `json:"audioMuted"`
	VideoStopped    bool   `json:"videoStopped"`
	Listener        bool   `json:"listener"`
	ShareStopped    bool   `json:"shareStopped"`
	Removed         bool   `json:"removed"`
	UnmuteRequested bool   `json:"unmuteRequested"`
}

type moderationView struct {
	MeetingID     string                      `json:"meetingId"`
	OccurrenceID  string                      `json:"occurrenceId"`
	CallID        string                      `json:"callId"`
	HostID        string                      `json:"hostId"`
	HostAvailable bool                        `json:"hostAvailable"`
	Locked        bool                        `json:"locked"`
	AudioLocked   bool                        `json:"audioLocked"`
	AllowUnmute   bool                        `json:"allowUnmute"`
	Ended         bool                        `json:"ended"`
	Version       int64                       `json:"version"`
	Me            moderationMeView            `json:"me"`
	Participants  []moderationParticipantView `json:"participants"`
}

func canSelfUnmute(role string, c ConnectMeetingControl, p ConnectMeetingParticipant) bool {
	return moderatorRole(role) || p.UnmuteAllowed || !c.AudioLocked && !p.Listener
}

// loadModerationView builds the occurrence's moderation state for a member
// who may read the meeting (batched reads: participants, grants, users,
// guests).
func loadModerationView(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence) (moderationView, error) {
	c, e := readMeetingControl(tx, m, o)
	if e != nil {
		return moderationView{}, e
	}
	host := meetingHostOf(m, c)
	hostOK, e := meetingHostPresent(tx, m, o.ID, host)
	if e != nil {
		return moderationView{}, e
	}
	now := time.Now().UTC()
	call, e := meetingRunningCall(tx, o)
	if e != nil {
		return moderationView{}, e
	}
	if hostOK {
		away, e := meetingHostAway(tx, m, o, call, host, now)
		if e != nil {
			return moderationView{}, e
		}
		hostOK = !away
	}
	l, e := loadMeetingLobby(tx, m, o)
	if e != nil {
		return moderationView{}, e
	}
	v := moderationView{MeetingID: m.ID, OccurrenceID: o.ID, CallID: call.ID, HostID: host, HostAvailable: hostOK, Locked: l.Locked, AudioLocked: c.AudioLocked, AllowUnmute: !c.AudioLocked, Ended: c.EndedAt != nil, Version: c.Version, Participants: []moderationParticipantView{}}
	memberIdentities, guestIdentities := map[string][]string{}, map[string][]string{}
	if call.ID != "" {
		var grants []CommunicationCallGrant
		if e := tx.Where("company_id=? AND call_id=? AND active=?", m.CompanyID, call.ID, true).Order("id").Find(&grants).Error; e != nil {
			return v, e
		}
		for _, g := range grants {
			memberIdentities[g.UserID] = append(memberIdentities[g.UserID], g.Identity)
		}
		var guestGrants []ConnectMeetingGuestGrant
		if e := tx.Where("company_id=? AND call_id=? AND active=?", m.CompanyID, call.ID, true).Order("id").Find(&guestGrants).Error; e != nil {
			return v, e
		}
		for _, g := range guestGrants {
			guestIdentities[g.GuestID] = append(guestIdentities[g.GuestID], g.Identity)
		}
		// T042: people in a breakout room are in the call too.
		inRooms, e := breakoutIdentities(tx, m.CompanyID, o.CallID)
		if e != nil {
			return v, e
		}
		for id, list := range inRooms {
			if strings.HasPrefix(list[0], guestIdentityPrefix) {
				guestIdentities[id] = append(guestIdentities[id], list...)
			} else {
				memberIdentities[id] = append(memberIdentities[id], list...)
			}
		}
	}
	var guests []ConnectMeetingGuest
	if e := tx.Where("company_id=? AND occurrence_id=? AND state=?", m.CompanyID, o.ID, guestAdmitted).Order("created_at,id").Limit(maxGuestsPerOccurrence).Find(&guests).Error; e != nil {
		return v, e
	}
	// Read the live principals and the viewer regardless of how much attendee
	// history precedes them. Keep a bounded set of historical member rows for
	// existing moderation actions such as letting someone back in.
	required := []string{host, a.UserID}
	for id := range memberIdentities {
		required = append(required, id)
	}
	for _, guest := range guests {
		required = append(required, guest.ID)
	}
	scope := func() *gorm.DB { return tx.Where("company_id=? AND occurrence_id=?", m.CompanyID, o.ID) }
	var rows, history []ConnectMeetingParticipant
	if e := scope().Where("principal_id IN ? OR in_call_at > ? OR role = ?", required, now.Add(-callPresenceFresh), meetingRoleCohost).Find(&rows).Error; e != nil {
		return v, e
	}
	if e := scope().Where("principal_kind=?", principalMember).Order("updated_at DESC, principal_id").Limit(callCapacityMax).Find(&history).Error; e != nil {
		return v, e
	}
	byID := map[string]ConnectMeetingParticipant{}
	for _, p := range append(history, rows...) {
		byID[p.PrincipalID] = p
	}
	members := map[string]bool{host: true}
	for _, p := range byID {
		if p.PrincipalKind == principalMember {
			members[p.PrincipalID] = true
		}
	}
	for id := range memberIdentities {
		members[id] = true
	}
	ids := []string{}
	for id := range members {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	var users []User
	if len(ids) > 0 {
		if e := tx.Select("id", "name").Where("id IN ?", ids).Find(&users).Error; e != nil {
			return v, e
		}
	}
	names := map[string]string{}
	for _, u := range users {
		names[u.ID] = u.Name
	}
	for _, id := range ids {
		if _, known := names[id]; !known {
			continue
		}
		p := byID[id]
		role := meetingRoleParticipant
		if id == host && !p.Removed {
			role = meetingRoleHost
		} else if p.Role == meetingRoleCohost {
			// Shown as co-host only while the grant's membership epoch holds.
			if scope, e := conversationAccess(tx, id, m.CompanyID, m.ConversationID); e == nil && scope.Epoch == p.RoleEpoch && scope.can(roomCall) {
				role = meetingRoleCohost
			} else {
				p.UnmuteAllowed = false // Went with the role (lapseCohost).
			}
		}
		v.Participants = append(v.Participants, moderationParticipantView{Kind: principalMember, ID: id, Name: names[id], Role: role, AudioMuted: p.AudioMuted, UnmuteAllowed: p.UnmuteAllowed,
			VideoStopped: p.VideoStopped, Listener: p.Listener, ShareStopped: p.ShareStopped, Removed: p.Removed, InCall: call.ID != "" && participantInCall(p, now), Identities: append([]string{}, memberIdentities[id]...)})
	}
	guestRequests, e := loadGuestRequests(tx, m.CompanyID, guests)
	if e != nil {
		return v, e
	}
	for _, g := range guests {
		p := byID[g.ID]
		v.Participants = append(v.Participants, moderationParticipantView{Kind: principalGuest, ID: g.ID, Name: guestDisplayName(g.DisplayName), Role: meetingRoleParticipant, Guest: true, AudioMuted: p.AudioMuted, UnmuteAllowed: p.UnmuteAllowed,
			VideoStopped: p.VideoStopped, Listener: p.Listener, ShareStopped: p.ShareStopped, InCall: call.ID != "" && participantInCall(p, now), Identities: append([]string{}, guestIdentities[g.ID]...), Company: guestCompanyName(g, guestRequests[g.ID])})
	}
	me := lapseCohost(byID[a.UserID], a.Epoch)
	role := meetingRoleOf(a, m, c, me)
	ended := c.EndedAt != nil
	v.Me = moderationMeView{Role: role, CanModerate: moderatorRole(role) && !ended, CanManageRoles: role == meetingRoleHost && !ended, CanEndForAll: role == meetingRoleHost && !ended,
		CanUnmute: canSelfUnmute(role, c, me), AudioMuted: me.AudioMuted, VideoStopped: me.VideoStopped, Listener: me.Listener, ShareStopped: me.ShareStopped, Removed: me.Removed,
		UnmuteRequested: me.UnmuteRequestedAt != nil && me.AudioMuted}
	// T044: who may record is recordingMayControl's rule (the host, or a
	// company admin who is in the call); without a running call, the host.
	v.Me.CanRecord = role == meetingRoleHost && !ended && m.State == meetingScheduled && o.State == meetingScheduled
	if call.ID != "" && !ended && m.State == meetingScheduled && o.State == meetingScheduled {
		if v.Me.CanRecord, e = recordingMayControl(tx, a, call); e != nil {
			return v, e
		}
	}
	if !ended && role != meetingRoleNone && role != meetingRoleHost {
		_, e := meetingClaim(tx, a, m, o, c, call, role, me, now)
		var refused *apiError
		if e != nil && !errors.As(e, &refused) {
			return v, e
		}
		v.Me.CanClaimHost = e == nil
	}
	return v, nil
}

// --- Handlers --------------------------------------------------------------------

// meetingOccurrenceScope resolves the meeting and occurrence of the path for
// a member with full access to the meeting's room.
func meetingOccurrenceRead(tx *gorm.DB, a *conversationScope, meetingID, occurrenceID string) (ConnectMeeting, ConnectMeetingOccurrence, error) {
	var m ConnectMeeting
	var o ConnectMeetingOccurrence
	if a.previewOnly() || tx.First(&m, "company_id=? AND id=? AND conversation_id=?", a.CompanyID, meetingID, a.Conversation.ID).Error != nil {
		return m, o, missing()
	}
	if tx.First(&o, "company_id=? AND meeting_id=? AND id=? AND state<>?", a.CompanyID, m.ID, occurrenceID, meetingRemoved).Error != nil {
		return m, o, missing()
	}
	return m, o, nil
}

// getMeetingModeration: GET /meetings/{mid}/occurrences/{oid}/moderation.
// Everyone who can read the meeting (same rule as its detail and lobby).
func (s *Server) getMeetingModeration(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var out moderationView
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		current, o, e := meetingOccurrenceRead(tx, a, m.ID, r.PathValue("oid"))
		if e != nil {
			return e
		}
		out, e = loadModerationView(tx, a, current, o)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

type moderationInput struct {
	Action          string `json:"action"`
	TargetKind      string `json:"targetKind"`
	TargetID        string `json:"targetId"`
	AllowUnmute     *bool  `json:"allowUnmute"`
	Locked          *bool  `json:"locked"`
	ExpectedVersion int64  `json:"expectedVersion"`
}

// Who may perform an action and on whom.
const (
	needHost      = "host"
	needModerator = "moderator"
	needSelf      = "self"
	needClaim     = "claim"

	targetNone   = ""
	targetMember = "member"
	targetGuest  = "guest"
	targetAny    = "any"
)

type moderationSpec struct{ who, target string }

var moderationActions = map[string]moderationSpec{
	"promote_cohost":   {needHost, targetMember},
	"demote_cohost":    {needHost, targetMember},
	"transfer_host":    {needHost, targetMember},
	"claim_host":       {needClaim, targetNone},
	"mute":             {needModerator, targetAny},
	"mute_all":         {needModerator, targetNone},
	"set_allow_unmute": {needModerator, targetNone},
	"request_unmute":   {needModerator, targetAny},
	"stop_video":       {needModerator, targetAny},
	"stop_share":       {needModerator, targetAny},
	"allow_share":      {needModerator, targetAny},
	"request_share":    {needModerator, targetMember},
	"remove":           {needModerator, targetAny},
	"readmit":          {needModerator, targetMember},
	"lock":             {needModerator, targetNone},
	"end_for_all":      {needHost, targetNone},
	"admit_guest":      {needModerator, targetGuest},
	"deny_guest":       {needModerator, targetGuest},
	"unmute_self":      {needSelf, targetNone},
	"start_video_self": {needSelf, targetNone},
}

// moderation is one moderation transaction's context.
type moderation struct {
	tx       *gorm.DB
	a        *conversationScope
	m        ConnectMeeting
	o        ConnectMeetingOccurrence
	c        ConnectMeetingControl
	l        ConnectMeetingLobby // T038's lobby row: the one lock state.
	role     string
	now      time.Time
	call     CommunicationCall
	notified []string
	changed  bool
	event    bool
	// epochs holds the current membership epoch of the members this action
	// is about (the actor and the target).
	epochs map[string]int64
	// callSeats is the call participant cap (T041) a lobby admission obeys.
	callSeats int
}

func (x *moderation) audit(action string, before, after map[string]any) error {
	if after == nil {
		after = map[string]any{}
	}
	after["occurrenceId"] = x.o.ID
	return connectAudit(x.tx, x.a.CompanyID, x.a.UserID, "meeting:"+x.m.ID, "connect_meeting_"+action, before, after)
}

func (x *moderation) notify(action string, users ...string) error {
	list := []string{}
	for _, u := range users {
		if u != "" && u != x.a.UserID {
			list = append(list, u)
		}
	}
	if len(list) == 0 {
		return nil
	}
	x.notified = append(x.notified, list...)
	return queueModerationNotices(x.tx, x.a.CompanyID, x.m.ConversationID, list, x.m.ID, x.o.ID, x.call.ID, action, x.now)
}

// participant reads (or prepares) the target's moderation row under lock.
func (x *moderation) participant(kind, id string) (ConnectMeetingParticipant, error) {
	p, e := readParticipant(x.tx, x.a.CompanyID, x.o.ID, id, true)
	if e != nil {
		return p, e
	}
	if p.PrincipalID != "" {
		if epoch, known := x.epochs[id]; known {
			p = lapseCohost(p, epoch)
		}
		return p, nil
	}
	return ConnectMeetingParticipant{OccurrenceID: x.o.ID, PrincipalID: id, CompanyID: x.a.CompanyID, MeetingID: x.m.ID, ConversationID: x.m.ConversationID, PrincipalKind: kind, Role: meetingRoleParticipant, Version: 0, UpdatedAt: x.now}, nil
}

// save writes the participant's new state (version +1).
func (x *moderation) save(p *ConnectMeetingParticipant) error {
	p.UpdatedAt = x.now
	p.Version++
	if p.Version == 1 {
		return x.tx.Create(p).Error
	}
	return x.tx.Select("*").Save(p).Error
}

// apply pushes the participant's permitted sources to every live provider
// identity of theirs in the occurrence's call.
func (x *moderation) apply(p ConnectMeetingParticipant) error {
	if x.call.ID == "" {
		return nil
	}
	identities, e := x.identities(p)
	if e != nil {
		return e
	}
	// T042: someone in a breakout room has no main-room identity, and their
	// breakout grant must hear the change all the same.
	if len(identities) == 0 {
		var n int64
		if e := x.tx.Model(&ConnectBreakoutGrant{}).Where("company_id=? AND occurrence_id=? AND principal_id=? AND active=?", x.a.CompanyID, x.o.ID, p.PrincipalID, true).Count(&n).Error; e != nil || n == 0 {
			return e
		}
	}
	// The same base as the token (callPublishSources for members, the guest
	// grant for guests), narrowed by the row just saved.
	base := guestCallSources(x.call.Kind)
	if p.PrincipalKind == principalMember {
		scope, e := conversationAccess(x.tx, p.PrincipalID, x.a.CompanyID, x.m.ConversationID)
		var refused *apiError
		if e != nil && !errors.As(e, &refused) {
			return e
		}
		base = callPublishSources(x.call.Kind, scope) // nil scope: microphone only
		if e != nil {
			base = []string{}
		}
	}
	sources := moderatedSources(base, p)
	for _, identity := range identities {
		if e := enqueueProviderOp(x.tx, x.a.CompanyID, x.call.ID, identity, providerOpUpdate, sources, x.now); e != nil {
			return e
		}
	}
	return breakoutProviderOps(x.tx, x.a.CompanyID, x.o.ID, p.PrincipalID, sources, x.now) // T042
}

func (x *moderation) identities(p ConnectMeetingParticipant) ([]string, error) {
	out := []string{}
	if x.call.ID == "" {
		return out, nil
	}
	if p.PrincipalKind == principalGuest {
		var grants []ConnectMeetingGuestGrant
		e := x.tx.Where("company_id=? AND call_id=? AND guest_id=? AND active=?", x.a.CompanyID, x.call.ID, p.PrincipalID, true).Order("id").Find(&grants).Error
		for _, g := range grants {
			out = append(out, g.Identity)
		}
		return out, e
	}
	var grants []CommunicationCallGrant
	e := x.tx.Where("company_id=? AND call_id=? AND user_id=? AND active=?", x.a.CompanyID, x.call.ID, p.PrincipalID, true).Order("id").Find(&grants).Error
	for _, g := range grants {
		out = append(out, g.Identity)
	}
	return out, e
}

func (x *moderation) touchControls(updates map[string]any) error {
	if x.c.Version == 0 {
		row := x.c
		row.Version, row.UpdatedAt = 1, x.now
		if e := x.tx.Create(&row).Error; e != nil {
			return e
		}
		x.c.Version = 1
	}
	updates["version"] = x.c.Version + 1
	updates["updated_at"] = x.now
	if e := x.tx.Model(&ConnectMeetingControl{}).Where("occurrence_id=? AND version=?", x.c.OccurrenceID, x.c.Version).Updates(updates).Error; e != nil {
		return e
	}
	x.c.Version++
	x.changed, x.event = true, true
	return nil
}

// target resolves and checks the action's target.
type moderationTarget struct {
	kind  string
	id    string
	role  string
	scope *conversationScope
	guest ConnectMeetingGuest
}

func (x *moderation) target(spec moderationSpec, input moderationInput) (moderationTarget, error) {
	t := moderationTarget{kind: input.TargetKind, id: input.TargetID}
	if spec.target == targetNone {
		return t, nil
	}
	if !clean(t.id, 80) || (t.kind != targetMember && t.kind != targetGuest) || (spec.target != targetAny && spec.target != t.kind) {
		if t.kind == targetGuest && in(input.Action, "promote_cohost", "transfer_host") {
			return t, &apiError{422, "guest_not_promotable", "Guests cannot be made a host or co-host.", nil}
		}
		return t, invalid("Choose who this applies to.")
	}
	if t.kind == targetGuest {
		if e := lockCommunicationRow(x.tx, "UPDATE").Where("company_id=? AND meeting_id=? AND occurrence_id=? AND id=?", x.a.CompanyID, x.m.ID, x.o.ID, t.id).Limit(1).Find(&t.guest).Error; e != nil {
			return t, e
		}
		if t.guest.ID == "" {
			return t, participantNotFound()
		}
		t.role = meetingRoleParticipant
		return t, nil
	}
	role, scope, e := memberRoleIn(x.tx, x.m, x.c, t.id)
	if e != nil {
		return t, e
	}
	if role == meetingRoleNone && !in(input.Action, "readmit", "demote_cohost") {
		return t, participantNotFound()
	}
	t.role, t.scope = role, scope
	if scope != nil {
		x.epochs[t.id] = scope.Epoch
	}
	return t, nil
}

// postMeetingModeration: POST /meetings/{mid}/occurrences/{oid}/moderation.
func (s *Server) postMeetingModeration(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input moderationInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	spec, known := moderationActions[input.Action]
	if !known {
		return invalid("Unknown moderation action.")
	}
	var extra []string
	if input.TargetKind == targetMember && clean(input.TargetID, 80) {
		extra = []string{input.TargetID}
	}
	now := time.Now().UTC()
	var out moderationView
	var x *moderation
	// Hands lowered in this commit (a removal) go out after it (T040).
	ctx, frames := withMeetingHandFrames(r.Context())
	r = r.WithContext(ctx)
	e = s.withCommunicationTransaction(r, extra, func(tx *gorm.DB, a *conversationScope) error {
		if a.previewOnly() {
			return missing()
		}
		// lockAdmission is the one lock order (meeting, occurrence, lobby),
		// then the controls.
		current, o, l, e := lockAdmission(tx, a, m.ID, r.PathValue("oid"))
		if e != nil {
			return e
		}
		c, e := lockMeetingControl(tx, current, o)
		if e != nil {
			return e
		}
		self, e := readParticipant(tx, a.CompanyID, o.ID, a.UserID, true)
		if e != nil {
			return e
		}
		x = &moderation{tx: tx, a: a, m: current, o: o, c: c, l: l, callSeats: s.callCapacity(), now: now, role: meetingRoleOf(a, current, c, self), epochs: map[string]int64{a.UserID: a.Epoch}}
		if x.role == meetingRoleNone {
			return denied()
		}
		if c.EndedAt != nil && input.Action != "end_for_all" {
			return meetingEndedForAllError()
		}
		if x.call, e = meetingRunningCall(tx, o); e != nil {
			return e
		}
		switch spec.who {
		case needHost:
			if x.role != meetingRoleHost && !(input.Action == "demote_cohost" && input.TargetID == a.UserID && x.role == meetingRoleCohost) {
				return moderationDenied("host_only", "Only the host can do this.")
			}
		case needModerator:
			if !moderatorRole(x.role) {
				return moderationDenied("moderator_only", "Only the host or a co-host can do this.")
			}
		}
		t, e := x.target(spec, input)
		if e != nil {
			return e
		}
		// Asking to present changes nothing for the person, so a co-host may
		// ask the host too.
		if t.id != "" && t.role == meetingRoleHost && spec.who != needHost && input.Action != "request_share" {
			return moderationDenied("target_is_host", "Nobody can do this to the host.")
		}
		if t.id == a.UserID && in(input.Action, "remove", "transfer_host", "promote_cohost", "readmit", "request_share") {
			return invalid("Choose someone else.")
		}
		// Only the host acts on a co-host (product owner, 2026-12-17): a
		// co-host cannot remove, mute or stop the camera or screen share of
		// another co-host.
		if t.role == meetingRoleCohost && x.role != meetingRoleHost && t.id != a.UserID && in(input.Action, "remove", "mute", "request_unmute", "stop_video", "stop_share", "allow_share") {
			return moderationDenied("host_only", "Only the host can do this to a co-host.")
		}
		if e := s.runModeration(x, input, t); e != nil {
			return e
		}
		if x.event {
			if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
				return e
			}
		}
		out, e = loadModerationView(tx, a, current, o)
		return e
	})
	if e != nil {
		return e
	}
	s.sendMeetingHandFrames(frames)
	for _, user := range x.notified {
		s.realtime.publishUser(m.CompanyID, user)
	}
	return respond(w, 200, map[string]any{"changed": x.changed, "moderation": out})
}

func (s *Server) runModeration(x *moderation, input moderationInput, t moderationTarget) error {
	switch input.Action {
	case "promote_cohost", "demote_cohost":
		return x.setCohost(t, input.Action == "promote_cohost")
	case "transfer_host":
		return x.transferHost(t)
	case "claim_host":
		return x.claimHost()
	case "mute":
		return x.mute(t)
	case "mute_all":
		allow := input.AllowUnmute != nil && *input.AllowUnmute
		return x.muteAll(allow)
	case "set_allow_unmute":
		if input.AllowUnmute == nil {
			return invalid("Say whether participants may unmute.")
		}
		return x.setAllowUnmute(*input.AllowUnmute)
	case "request_unmute":
		return x.requestUnmute(t)
	case "stop_video", "stop_share", "allow_share":
		return x.media(t, input.Action)
	case "request_share":
		return x.requestShare(t)
	case "remove":
		return x.remove(t)
	case "readmit":
		return x.readmit(t)
	case "lock":
		if input.Locked == nil {
			return invalid("Say whether the meeting is locked.")
		}
		return x.lock(*input.Locked)
	case "end_for_all":
		return x.endForAll()
	case "admit_guest", "deny_guest":
		return x.lobby(t, input.Action == "admit_guest", input.ExpectedVersion)
	case "unmute_self", "start_video_self":
		return x.self(input.Action)
	}
	return invalid("Unknown moderation action.")
}

func (x *moderation) setCohost(t moderationTarget, promote bool) error {
	p, e := x.participant(principalMember, t.id)
	if e != nil {
		return e
	}
	before := t.role
	if promote {
		if t.scope == nil || t.scope.previewOnly() || !t.scope.can(roomCall) {
			return &apiError{422, "participant_ineligible", "This person cannot join calls in this room.", nil}
		}
		if p.Removed {
			return removedTargetError()
		}
		if t.role == meetingRoleCohost {
			return nil
		}
		if e := x.requirePresent(p); e != nil {
			return e
		}
		p.Role, p.RoleEpoch = meetingRoleCohost, t.scope.Epoch
		// A co-host is not held by the audio lock while they are one
		// (canSelfUnmute asks for the role), so no lasting exception is
		// written that could outlive the role.
		p.UnmuteAllowed = false
	} else {
		if p.Role != meetingRoleCohost {
			return nil
		}
		p.Role, p.RoleEpoch = meetingRoleParticipant, 0
		// No exception to the audio lock any more: whether they may unmute
		// follows the meeting's lock, now and when it changes later.
		p.UnmuteAllowed = false
	}
	if e := x.save(&p); e != nil {
		return e
	}
	if promote {
		if e := x.endListening(t.id); e != nil {
			return e
		}
	} else {
		// A demoted co-host stays in the call as an admitted participant.
		if e := keepMemberAdmitted(x.tx, x.a, x.m, x.o, t.id, x.now); e != nil {
			return e
		}
	}
	x.changed, x.event = true, true
	action := "cohost_promoted"
	if !promote {
		action = "cohost_demoted"
	}
	if e := x.audit(action, map[string]any{"userId": t.id, "role": before}, map[string]any{"userId": t.id, "role": p.Role}); e != nil {
		return e
	}
	return x.notify(action, t.id)
}

// requirePresent: while the call runs, a role goes only to someone connected
// to it (participantInCall; holding a token is not enough). Before the call
// starts nobody is present, so the host may still prepare roles.
func (x *moderation) requirePresent(p ConnectMeetingParticipant) error {
	if x.call.ID != "" && !participantInCall(p, x.now) {
		return &apiError{422, "participant_not_present", "This person is not in the meeting. Give them a role once they have joined.", nil}
	}
	return nil
}

func (x *moderation) transferHost(t moderationTarget) error {
	if t.scope == nil || t.scope.previewOnly() || !t.scope.can(roomCall) {
		return &apiError{422, "participant_ineligible", "This person cannot host calls in this room.", nil}
	}
	p, e := x.participant(principalMember, t.id)
	if e != nil {
		return e
	}
	if p.Removed {
		return removedTargetError()
	}
	if e := x.requirePresent(p); e != nil {
		return e
	}
	previous := meetingHostOf(x.m, x.c)
	if e := x.touchControls(map[string]any{"host_id": t.id}); e != nil {
		return e
	}
	if p.Role == meetingRoleCohost {
		p.Role, p.RoleEpoch, p.UnmuteAllowed = meetingRoleParticipant, 0, false
		if e := x.save(&p); e != nil {
			return e
		}
	}
	if e := x.endListening(t.id); e != nil {
		return e
	}
	// The former host stays in the call as an admitted participant.
	if e := keepMemberAdmitted(x.tx, x.a, x.m, x.o, previous, x.now); e != nil {
		return e
	}
	if e := x.audit("host_transferred", map[string]any{"hostId": previous}, map[string]any{"hostId": t.id}); e != nil {
		return e
	}
	return x.notify("host_transferred", t.id, previous)
}

// claimHost: the current host can no longer host (left the room or the
// company, suspended, removed), or is away from the running call
// (meetingHostAway): a co-host or an admin takes over the occurrence. The
// previous host is an ordinary participant from then on.
func (x *moderation) claimHost() error {
	previous := meetingHostOf(x.m, x.c)
	self, e := x.participant(principalMember, x.a.UserID)
	if e != nil {
		return e
	}
	if previous == x.a.UserID && !self.Removed {
		return nil
	}
	reason, e := meetingClaim(x.tx, x.a, x.m, x.o, x.c, x.call, x.role, self, x.now)
	if e != nil {
		return e
	}
	if e := x.touchControls(map[string]any{"host_id": x.a.UserID}); e != nil {
		return e
	}
	if self.Role == meetingRoleCohost {
		self.Role, self.RoleEpoch, self.UnmuteAllowed = meetingRoleParticipant, 0, false
		if e := x.save(&self); e != nil {
			return e
		}
	}
	if x.c.AudioLocked {
		// The audio lock did not hold the host; it holds the participant
		// they come back as, like anyone who joins while it is on.
		old, e := x.participant(principalMember, previous)
		if e != nil {
			return e
		}
		if !old.AudioMuted {
			old.AudioMuted, old.UnmuteAllowed, old.UnmuteRequestedAt = true, false, nil
			if e := x.save(&old); e != nil {
				return e
			}
			if e := x.apply(old); e != nil {
				return e
			}
		}
	}
	// The former host comes back as an admitted participant.
	if e := keepMemberAdmitted(x.tx, x.a, x.m, x.o, previous, x.now); e != nil {
		return e
	}
	if e := x.audit("host_claimed", map[string]any{"hostId": previous}, map[string]any{"hostId": x.a.UserID, "reason": reason, "as": x.role}); e != nil {
		return e
	}
	return x.notify("host_claimed", previous)
}

func (x *moderation) mute(t moderationTarget) error {
	p, e := x.participant(t.kind, t.id)
	if e != nil {
		return e
	}
	if p.AudioMuted && !p.UnmuteAllowed {
		return nil
	}
	p.AudioMuted, p.UnmuteAllowed, p.UnmuteRequestedAt = true, false, nil
	if e := x.save(&p); e != nil {
		return e
	}
	x.changed = true
	if e := x.apply(p); e != nil {
		return e
	}
	if e := x.audit("participant_muted", nil, map[string]any{"targetKind": t.kind, "targetId": t.id}); e != nil {
		return e
	}
	if t.kind == targetMember {
		return x.notify("muted", t.id)
	}
	return nil
}

// muteAll mutes every participant who is not the host or a co-host (also
// those who have not joined yet), and sets the audio lock unless allowUnmute.
func (x *moderation) muteAll(allowUnmute bool) error {
	wasLocked := x.c.AudioLocked
	if wasLocked != !allowUnmute {
		if e := x.touchControls(map[string]any{"audio_locked": !allowUnmute}); e != nil {
			return e
		}
	}
	targets, e := x.everyone()
	if e != nil {
		return e
	}
	host := meetingHostOf(x.m, x.c)
	muted := []string{}
	notify := []string{}
	for _, p := range targets {
		if p.PrincipalID == host || p.PrincipalID == x.a.UserID || p.Removed {
			continue
		}
		if p.PrincipalKind == principalMember && p.Role == meetingRoleCohost {
			if role, _, e := memberRoleIn(x.tx, x.m, x.c, p.PrincipalID); e != nil {
				return e
			} else if role == meetingRoleCohost {
				continue
			}
		}
		if p.AudioMuted && !p.UnmuteAllowed {
			continue
		}
		p.AudioMuted, p.UnmuteAllowed, p.UnmuteRequestedAt = true, false, nil
		if e := x.save(&p); e != nil {
			return e
		}
		if e := x.apply(p); e != nil {
			return e
		}
		muted = append(muted, p.PrincipalID)
		if p.PrincipalKind == principalMember {
			notify = append(notify, p.PrincipalID)
		}
	}
	if len(muted) > 0 {
		x.changed = true
	}
	if !x.changed {
		return nil
	}
	if e := x.audit("muted_all", map[string]any{"audioLocked": wasLocked}, map[string]any{"audioLocked": !allowUnmute, "muted": muted}); e != nil {
		return e
	}
	return x.notify("muted_all", notify...)
}

// everyone lists the occurrence's participants: rows, plus members with a
// live grant on its call and admitted guests (rows made on the way).
func (x *moderation) everyone() ([]ConnectMeetingParticipant, error) {
	var rows []ConnectMeetingParticipant
	if e := lockCommunicationRow(x.tx, "UPDATE").Where("company_id=? AND occurrence_id=?", x.a.CompanyID, x.o.ID).Order("principal_id").Find(&rows).Error; e != nil {
		return nil, e
	}
	seen := map[string]bool{}
	for _, p := range rows {
		seen[p.PrincipalID] = true
	}
	if x.call.ID != "" {
		var users []string
		if e := x.tx.Model(&CommunicationCallGrant{}).Where("company_id=? AND call_id=? AND active=?", x.a.CompanyID, x.call.ID, true).Distinct().Order("user_id").Pluck("user_id", &users).Error; e != nil {
			return nil, e
		}
		for _, u := range users {
			if !seen[u] {
				seen[u] = true
				p, e := x.participant(principalMember, u)
				if e != nil {
					return nil, e
				}
				rows = append(rows, p)
			}
		}
	}
	var guests []string
	if e := x.tx.Model(&ConnectMeetingGuest{}).Where("company_id=? AND occurrence_id=? AND state=?", x.a.CompanyID, x.o.ID, guestAdmitted).Order("id").Pluck("id", &guests).Error; e != nil {
		return nil, e
	}
	for _, g := range guests {
		if !seen[g] {
			seen[g] = true
			p, e := x.participant(principalGuest, g)
			if e != nil {
				return nil, e
			}
			rows = append(rows, p)
		}
	}
	return rows, nil
}

func (x *moderation) setAllowUnmute(allow bool) error {
	if x.c.AudioLocked == !allow {
		return nil
	}
	if e := x.touchControls(map[string]any{"audio_locked": !allow}); e != nil {
		return e
	}
	var muted []string
	if e := x.tx.Model(&ConnectMeetingParticipant{}).Where("company_id=? AND occurrence_id=? AND principal_kind=? AND audio_muted=?", x.a.CompanyID, x.o.ID, principalMember, true).Order("principal_id").Pluck("principal_id", &muted).Error; e != nil {
		return e
	}
	if e := x.audit("unmute_policy_changed", map[string]any{"allowUnmute": !allow}, map[string]any{"allowUnmute": allow}); e != nil {
		return e
	}
	return x.notify("unmute_policy_changed", muted...)
}

// requestUnmute asks a muted person to unmute and lifts the audio lock for
// them; it never unmutes anyone (consent).
func (x *moderation) requestUnmute(t moderationTarget) error {
	p, e := x.participant(t.kind, t.id)
	if e != nil {
		return e
	}
	if !p.AudioMuted {
		return nil
	}
	if p.UnmuteAllowed && p.UnmuteRequestedAt != nil && x.now.Sub(*p.UnmuteRequestedAt) < meetingUnmuteRequestGap {
		return nil
	}
	p.UnmuteAllowed, p.UnmuteRequestedAt, p.Listener = true, &x.now, false
	if e := x.save(&p); e != nil {
		return e
	}
	x.changed = true
	if e := x.audit("unmute_requested", nil, map[string]any{"targetKind": t.kind, "targetId": t.id}); e != nil {
		return e
	}
	if t.kind == targetMember {
		return x.notify("unmute_requested", t.id)
	}
	return nil
}

// meetingShareRequestGap is the time between two asks to present to one person.
const meetingShareRequestGap = 10 * time.Second

// requestShare asks a member in the running call to present. It only sends the
// ask: it starts no share and lifts no restriction (consent).
func (x *moderation) requestShare(t moderationTarget) error {
	p, e := x.participant(principalMember, t.id)
	if e != nil {
		return e
	}
	if x.call.ID == "" || p.Removed || !participantInCall(p, x.now) {
		return &apiError{422, "share_not_in_call", "This person is not in the call.", nil}
	}
	sources, e := callGrantSources(x.tx, t.scope, x.call, t.id)
	if e != nil {
		return e
	}
	if !slices.Contains(sources, callSourceScreenShare) {
		return &apiError{409, "share_not_allowed", "This person may not present in this call. Allow screen share first.", nil}
	}
	var recent int64
	if e := x.tx.Model(&ConnectMeetingModerationNotice{}).Where("company_id=? AND user_id=? AND occurrence_id=? AND action=? AND created_at>?", x.a.CompanyID, t.id, x.o.ID, "share_requested", x.now.Add(-meetingShareRequestGap)).Count(&recent).Error; e != nil {
		return e
	}
	if recent > 0 {
		return &apiError{429, "share_request_limited", "You just asked this person. Wait a moment before you ask again.", nil}
	}
	x.changed = true
	if e := x.audit("share_requested", nil, map[string]any{"targetKind": t.kind, "targetId": t.id}); e != nil {
		return e
	}
	return x.notify("share_requested", t.id)
}

func (x *moderation) media(t moderationTarget, action string) error {
	p, e := x.participant(t.kind, t.id)
	if e != nil {
		return e
	}
	notice := ""
	switch action {
	case "stop_video":
		if p.VideoStopped {
			return nil
		}
		p.VideoStopped, notice = true, "video_stopped"
	case "stop_share":
		if p.ShareStopped {
			return nil
		}
		p.ShareStopped, notice = true, "share_stopped"
	case "allow_share":
		if !p.ShareStopped {
			return nil
		}
		p.ShareStopped, notice = false, "share_allowed"
	}
	if e := x.save(&p); e != nil {
		return e
	}
	x.changed = true
	if e := x.apply(p); e != nil {
		return e
	}
	if e := x.audit("participant_"+notice, nil, map[string]any{"targetKind": t.kind, "targetId": t.id}); e != nil {
		return e
	}
	if t.kind == targetMember {
		return x.notify(notice, t.id)
	}
	return nil
}

// remove takes a person out of the occurrence. Removal is one state with
// T038's lobby: a member's lobby entry moves to removed (or rejected while
// waiting) through decideMemberEntryLocked, which frees the seat, ends the
// grants through revokeCallGrantsLocked (provider removal job, T028
// participant released), lowers the hand and marks the moderation row
// removed (no role, no new grant until a moderator re-admits them). A guest's
// removal is the T037/T038 guest removal (terminal; a new link use and lobby
// admission are needed).
func (x *moderation) remove(t moderationTarget) error {
	if t.kind == targetGuest {
		if t.guest.State != guestWaiting && t.guest.State != guestAdmitted {
			return nil
		}
		if _, e := decideGuest(x.tx, x.a, x.m, x.o, x.l, x.callSeats, lobbySubject{Kind: lobbyGuest, Guest: t.guest}, admissionRemove, 0, x.now); e != nil {
			return e
		}
		x.changed, x.event = true, true
		return x.audit("participant_removed", map[string]any{"targetKind": targetGuest, "targetId": t.id, "state": t.guest.State}, map[string]any{"targetKind": targetGuest, "targetId": t.id, "state": guestRemoved})
	}
	p, e := x.participant(principalMember, t.id)
	if e != nil {
		return e
	}
	entry, e := lockMemberEntry(x.tx, x.o.ID, t.id)
	if e != nil {
		return e
	}
	if p.Removed && (entry.ID == "" || entry.TurnedAway) {
		return nil
	}
	if entry.State == lobbyAdmitted || entry.State == lobbyWaiting {
		if _, e := decideMemberEntryLocked(x.tx, x.a, x.m, x.o, x.l, x.callSeats, entry, admissionRemove, x.now); e != nil {
			return e
		}
	} else {
		// Not in the lobby now (never entered, left, turned away earlier):
		// the entry still records the removal, so a rejoin is a new request.
		if e := forceMemberRemovedLocked(x.tx, x.a, x.m, x.o, entry, t.id, x.now); e != nil {
			return e
		}
		if e := endMemberMeetingGrants(x.tx, x.l, t.id); e != nil {
			return e
		}
		if e := lowerMemberHandLocked(x.tx, x.o, t.id, "member_removed", x.now); e != nil {
			return e
		}
		if e := markMeetingRemoved(x.tx, x.a, x.m, x.o, t.id, x.now); e != nil {
			return e
		}
	}
	// T042: out of any breakout room in the same commit.
	if e := endBreakoutPlaces(x.tx, x.tx.Where("company_id=? AND occurrence_id=? AND principal_id=?", x.a.CompanyID, x.o.ID, t.id), x.a.UserID, x.now); e != nil {
		return e
	}
	x.changed, x.event = true, true
	if e := x.audit("participant_removed", nil, map[string]any{"targetKind": targetMember, "targetId": t.id}); e != nil {
		return e
	}
	return x.notify("removed", t.id)
}

// forceMemberRemovedLocked records a removal on a member entry that is not
// waiting or admitted (none, left, rejected, removed).
func forceMemberRemovedLocked(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, entry ConnectMeetingLobbyEntry, userID string, now time.Time) error {
	before := entry.State
	if entry.ID == "" {
		entry = ConnectMeetingLobbyEntry{ID: newID("mlbe"), CompanyID: m.CompanyID, MeetingID: m.ID, OccurrenceID: o.ID, ConversationID: o.ConversationID, UserID: userID,
			State: lobbyRemoved, Version: 1, EndReason: "removed", DecidedBy: a.UserID, DecidedAt: &now, TurnedAway: true, CreatedAt: now}
		if e := tx.Create(&entry).Error; e != nil {
			return e
		}
	} else if e := updateLobbyEntry(tx, &entry, map[string]any{"state": lobbyRemoved, "end_reason": "removed", "decided_by": a.UserID, "decided_at": now, "turned_away": true}); e != nil {
		return e
	}
	if e := deleteLobbyNotices(tx, m.CompanyID, entry.ID); e != nil {
		return e
	}
	return connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+m.ID, "connect_meeting_lobby_removed", map[string]any{"entryId": entry.ID, "userId": userID, "state": before}, map[string]any{"entryId": entry.ID, "userId": userID, "occurrenceId": o.ID, "state": lobbyRemoved, "reason": "removed"})
}

// readmit lets a removed member back: the lobby's readmit transition
// (removed or rejected to admitted, with a seat) clears the removal.
func (x *moderation) readmit(t moderationTarget) error {
	p, e := x.participant(principalMember, t.id)
	if e != nil {
		return e
	}
	if !p.Removed {
		return nil
	}
	entry, e := lockMemberEntry(x.tx, x.o.ID, t.id)
	if e != nil {
		return e
	}
	switch entry.State {
	case lobbyRemoved, lobbyRejected:
		if _, e := decideMemberEntryLocked(x.tx, x.a, x.m, x.o, x.l, x.callSeats, entry, admissionReadmit, x.now); e != nil {
			return e
		}
	case lobbyWaiting:
		if _, e := decideMemberEntryLocked(x.tx, x.a, x.m, x.o, x.l, x.callSeats, entry, admissionAdmit, x.now); e != nil {
			return e
		}
	default:
		if e := clearMeetingRemoved(x.tx, x.a.CompanyID, x.o.ID, t.id, x.now); e != nil {
			return e
		}
	}
	x.changed, x.event = true, true
	if e := x.audit("participant_readmitted", nil, map[string]any{"targetKind": targetMember, "targetId": t.id}); e != nil {
		return e
	}
	return x.notify("readmitted", t.id)
}

// lock is T038's lock (connect_meeting_lobbies.locked, setMeetingLock): one
// lock state for the lobby route and this action.
func (x *moderation) lock(locked bool) error {
	changed, e := setMeetingLock(x.tx, x.a, x.m, x.o, &x.l, locked, x.now)
	if e != nil || !changed {
		return e
	}
	x.changed, x.event = true, true
	return nil
}

// endForAll ends the occurrence's call for everyone (host only) and keeps
// the occurrence closed to new calls, lobby requests and live writes.
func (x *moderation) endForAll() error {
	if x.c.EndedAt != nil {
		return nil // Already ended: a repeat changes nothing.
	}
	var users []string
	if x.call.ID != "" {
		if e := x.tx.Model(&CommunicationCallGrant{}).Where("company_id=? AND call_id=? AND active=?", x.a.CompanyID, x.call.ID, true).Distinct().Order("user_id").Pluck("user_id", &users).Error; e != nil {
			return e
		}
	}
	if e := x.notify("ended_for_all", users...); e != nil {
		return e
	}
	callID, e := endMeetingCallLocked(x.tx, x.a, x.call, x.now)
	if e != nil {
		return e
	}
	if e := x.touchControls(map[string]any{"ended_at": x.now, "ended_by": x.a.UserID}); e != nil {
		return e
	}
	// Obsolete reminders are retired atomically, including work leased before
	// this transaction. Reminder delivery also rechecks the terminal control.
	if e := x.tx.Model(&ConnectMeetingOccurrence{}).Where("company_id=? AND id=?", x.a.CompanyID, x.o.ID).
		Updates(map[string]any{"reminder_at": nil, "reminder_lease_token": "", "reminder_lease_until": nil, "reminder_attempts": 0}).Error; e != nil {
		return e
	}
	if e := endOccurrenceGuests(x.tx, x.o.ID, "meeting_ended"); e != nil {
		return e
	}
	return x.audit("ended_for_all", nil, map[string]any{"callId": callID})
}

// lobby is the moderators' lobby admit / turn away of a guest, through T038's
// one admission state machine (decideGuest). A repeat answers changed=false;
// turning away someone already let in is 409.
func (x *moderation) lobby(t moderationTarget, admit bool, expectedVersion int64) error {
	action := admissionAdmit
	if admit {
		if t.guest.State == guestAdmitted {
			return nil
		}
	} else {
		if t.guest.State == guestAdmitted {
			// Someone let the guest in first: this must not read as "turned
			// away" while the guest is in the meeting.
			return &apiError{409, "guest_already_admitted", "Someone already let this guest in. Remove them from the meeting instead.", nil}
		}
		if t.guest.State != guestWaiting {
			return nil // Turned away, removed or gone already: nothing to do.
		}
		action = admissionReject
	}
	if _, e := decideGuest(x.tx, x.a, x.m, x.o, x.l, x.callSeats, lobbySubject{Kind: lobbyGuest, Guest: t.guest}, action, expectedVersion, x.now); e != nil {
		return e
	}
	x.changed = true
	return nil
}

// self: the person lifts a restriction on themselves (consent): unmute,
// unless the audio lock holds them, or restart their camera.
func (x *moderation) self(action string) error {
	p, e := x.participant(principalMember, x.a.UserID)
	if e != nil {
		return e
	}
	if p.Removed {
		return meetingRemovedError()
	}
	if action == "unmute_self" {
		if !p.AudioMuted {
			return nil
		}
		if p.Listener && !moderatorRole(x.role) {
			return listenerDenied()
		}
		if !canSelfUnmute(x.role, x.c, p) {
			return moderationDenied("unmute_locked", "The host has not allowed participants to unmute.")
		}
		p.AudioMuted, p.UnmuteAllowed, p.UnmuteRequestedAt = false, false, nil
	} else {
		if !p.VideoStopped {
			return nil
		}
		if p.Listener && !moderatorRole(x.role) {
			return listenerDenied()
		}
		p.VideoStopped = false
	}
	if e := x.save(&p); e != nil {
		return e
	}
	x.changed = true
	if e := x.apply(p); e != nil {
		return e
	}
	name := "participant_unmuted_self"
	if action != "unmute_self" {
		name = "participant_video_restarted"
	}
	return x.audit(name, nil, map[string]any{"targetKind": targetMember, "targetId": x.a.UserID})
}

// --- Organizer takeover (series) ---------------------------------------------------

// transferMeetingOrganizer: POST /meetings/{mid}/organizer {userId,
// expectedVersion}. The organizer hands the meeting to another member who can
// host calls in the room; or, when the organizer can no longer host (left
// the room or the company, suspended), a room admin or a co-host of one of
// its occurrences takes it over (closes the T036 gap: nobody could manage
// the meeting). Audited as connect_meeting_organizer_transferred.
//
// This route manages the series, not a call: unlike claim_host it does not
// ask the new organizer to be in a running call (claimer_not_present) and
// does not let a co-host in the call go first (cohost_present). It gives no
// way around them either: it needs an organizer who lost access, not one who
// is away, an explicit host of an occurrence stays, and a person removed from
// an occurrence does not host it as organizer (meetingRoleOf).
func (s *Server) transferMeetingOrganizer(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input struct {
		UserID          string `json:"userId"`
		ExpectedVersion int64  `json:"expectedVersion"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !clean(input.UserID, 80) {
		return invalid("Choose the new organizer.")
	}
	now := time.Now().UTC()
	var out meetingView
	e = s.withCommunicationTransaction(r, []string{input.UserID}, func(tx *gorm.DB, a *conversationScope) error {
		current, e := lockMeeting(tx, a, m.ID)
		if e != nil {
			return e
		}
		if a.previewOnly() {
			return missing()
		}
		if !a.can(roomCall) {
			return denied()
		}
		if current.State != meetingScheduled {
			return meetingCancelledError()
		}
		if input.ExpectedVersion != current.Version {
			return conflict()
		}
		previous := current.OrganizerID
		if input.UserID == previous {
			return invalid("This person already organizes the meeting.")
		}
		reason := "transfer"
		if previous != a.UserID {
			present, e := meetingHostAuthorized(tx, current)
			if e != nil {
				return e
			}
			if present {
				return moderationDenied("organizer_only", "Only the organizer can hand this meeting over.")
			}
			cohost, e := meetingCohostAnywhere(tx, a, current)
			if e != nil {
				return e
			}
			admin := a.canManage() || leadership(a.CompanyRole)
			if !admin && !(cohost && input.UserID == a.UserID) {
				return moderationDenied("takeover_not_allowed", "Only a room admin or a co-host can take over this meeting.")
			}
			reason = "takeover"
		}
		ok, e := meetingUserCanHost(tx, a.CompanyID, current.ConversationID, input.UserID)
		if e != nil {
			return e
		}
		if !ok {
			return &apiError{422, "participant_ineligible", "This person cannot host calls in this room.", nil}
		}
		stamp := now.Format(time.RFC3339Nano)
		if e := tx.Model(&ConnectMeeting{}).Where("id=? AND version=?", current.ID, current.Version).Updates(map[string]any{
			"organizer_id": input.UserID, "retry_key": "organizer:" + newID("rk"), "version": current.Version + 1, "sequence": current.Sequence + 1, "updated_at": stamp,
		}).Error; e != nil {
			return e
		}
		if e := tx.Model(&ConnectMeetingInvitee{}).Where("meeting_id=? AND user_id=?", current.ID, previous).Updates(map[string]any{"role": "attendee", "updated_at": stamp}).Error; e != nil {
			return e
		}
		var existing ConnectMeetingInvitee
		if e := tx.Where("meeting_id=? AND user_id=?", current.ID, input.UserID).Limit(1).Find(&existing).Error; e != nil {
			return e
		}
		if existing.UserID == "" {
			if e := tx.Create(&ConnectMeetingInvitee{MeetingID: current.ID, UserID: input.UserID, CompanyID: a.CompanyID, Role: "organizer", Response: meetingAccepted, Version: 1, UpdatedAt: stamp}).Error; e != nil {
				return e
			}
		} else if e := tx.Model(&ConnectMeetingInvitee{}).Where("meeting_id=? AND user_id=?", current.ID, input.UserID).Updates(map[string]any{"role": "organizer", "version": existing.Version + 1, "updated_at": stamp}).Error; e != nil {
			return e
		}
		// Occurrences still hosted by the previous organizer by default
		// follow the new organizer; an explicit host stays. A previous
		// organizer hosting a running call by default stays in it as an
		// admitted participant, as after a host transfer.
		var running []ConnectMeetingLobby
		if e := tx.Where("company_id=? AND meeting_id=? AND call_id<>''", a.CompanyID, current.ID).Find(&running).Error; e != nil {
			return e
		}
		for _, bound := range running {
			var control ConnectMeetingControl
			if e := tx.Where("company_id=? AND occurrence_id=?", a.CompanyID, bound.OccurrenceID).Limit(1).Find(&control).Error; e != nil {
				return e
			}
			if control.HostID != "" {
				continue
			}
			var o ConnectMeetingOccurrence
			if e := tx.Where("id=? AND meeting_id=?", bound.OccurrenceID, current.ID).Limit(1).Find(&o).Error; e != nil {
				return e
			}
			if o.ID == "" {
				continue
			}
			if e := keepMemberAdmitted(tx, a, current, o, previous, now); e != nil {
				return e
			}
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_organizer_transferred", map[string]any{"organizerId": previous}, map[string]any{"organizerId": input.UserID, "reason": reason}); e != nil {
			return e
		}
		if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
			return e
		}
		if e := tx.First(&current, "id=?", current.ID).Error; e != nil {
			return e
		}
		out, e = s.loadMeetingView(tx, a, current, nil)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// meetingCohostAnywhere: the member is a current co-host of an occurrence of
// this meeting that is not over.
func meetingCohostAnywhere(tx *gorm.DB, a *conversationScope, m ConnectMeeting) (bool, error) {
	if a.previewOnly() || !a.can(roomCall) {
		return false, nil
	}
	var n int64
	e := tx.Model(&ConnectMeetingParticipant{}).
		Where("company_id=? AND meeting_id=? AND principal_id=? AND role=? AND role_epoch=? AND occurrence_id IN (SELECT id FROM connect_meeting_occurrences WHERE company_id=? AND meeting_id=? AND state=? AND end_at>?)",
			a.CompanyID, m.ID, a.UserID, meetingRoleCohost, a.Epoch, a.CompanyID, m.ID, meetingScheduled, time.Now().UTC()).Count(&n).Error
	return n > 0, e
}

func (s *Server) meetingModerationRoutes() {
	s.route("GET /api/companies/{cid}/meetings/{mid}/occurrences/{oid}/moderation", s.getMeetingModeration)
	s.route("POST /api/companies/{cid}/meetings/{mid}/occurrences/{oid}/moderation", s.postMeetingModeration)
	s.route("POST /api/companies/{cid}/meetings/{mid}/organizer", s.transferMeetingOrganizer)
	s.guestRoute("POST /api/meeting-guest/media", s.guestMedia)
}

// guestModerationView is what a meeting guest learns about its own
// moderation state (lobby/session poll): no other participant.
type guestModerationView struct {
	AudioMuted      bool `json:"audioMuted"`
	CanUnmute       bool `json:"canUnmute"`
	VideoStopped    bool `json:"videoStopped"`
	Listener        bool `json:"listener"`
	ShareStopped    bool `json:"shareStopped"`
	UnmuteRequested bool `json:"unmuteRequested"`
	Locked          bool `json:"locked"`
	Ended           bool `json:"ended"`
}

func loadGuestModerationView(tx *gorm.DB, gc *guestContext) (guestModerationView, error) {
	return loadGuestModerationViewWithLobby(tx, gc, nil)
}

func loadGuestModerationViewWithLobby(tx *gorm.DB, gc *guestContext, lobby *ConnectMeetingLobby) (guestModerationView, error) {
	c, e := readMeetingControl(tx, gc.Meeting, gc.Occurrence)
	if e != nil {
		return guestModerationView{}, e
	}
	p, e := readParticipant(tx, gc.Guest.CompanyID, gc.Occurrence.ID, gc.Guest.ID, false)
	if e != nil {
		return guestModerationView{}, e
	}
	if lobby == nil {
		current, e := loadMeetingLobby(tx, gc.Meeting, gc.Occurrence)
		if e != nil {
			return guestModerationView{}, e
		}
		lobby = &current
	}
	return guestModerationView{AudioMuted: p.AudioMuted, CanUnmute: canSelfUnmute(meetingRoleParticipant, c, p), VideoStopped: p.VideoStopped, Listener: p.Listener, ShareStopped: p.ShareStopped, UnmuteRequested: p.AudioMuted && p.UnmuteRequestedAt != nil,
		Locked: lobby.Locked, Ended: c.EndedAt != nil}, nil
}

// guestMedia: POST /api/meeting-guest/media {action: unmute|start_video}.
// The guest lifts a restriction on itself (consent), within the audio lock.
func (s *Server) guestMedia(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Action string `json:"action"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !in(input.Action, "unmute", "start_video") {
		return invalid("Choose unmute or start_video.")
	}
	now := time.Now().UTC()
	changed := false
	var view guestModerationView
	e := s.withMeetingGuestWrite(r, func(tx *gorm.DB, gc *guestContext) error {
		if gc.Guest.State != guestAdmitted {
			return guestNotAdmitted()
		}
		c, e := readMeetingControl(tx, gc.Meeting, gc.Occurrence)
		if e != nil {
			return e
		}
		if c.EndedAt != nil {
			return meetingEndedForAllError()
		}
		p, e := readParticipant(tx, gc.Guest.CompanyID, gc.Occurrence.ID, gc.Guest.ID, true)
		if e != nil {
			return e
		}
		if p.PrincipalID != "" {
			if input.Action == "unmute" && p.AudioMuted {
				if p.Listener {
					return listenerDenied()
				}
				if !canSelfUnmute(meetingRoleParticipant, c, p) {
					return moderationDenied("unmute_locked", "The host has not allowed participants to unmute.")
				}
				p.AudioMuted, p.UnmuteAllowed, p.UnmuteRequestedAt, changed = false, false, nil, true
			}
			if input.Action == "start_video" && p.VideoStopped {
				if p.Listener {
					return listenerDenied()
				}
				p.VideoStopped, changed = false, true
			}
		}
		if changed {
			p.Version++
			p.UpdatedAt = now
			if e := tx.Select("*").Save(&p).Error; e != nil {
				return e
			}
			call, e := meetingCallForGuest(tx, gc.Occurrence)
			var notRunning *apiError
			if e != nil && !errors.As(e, &notRunning) {
				return e // A database failure fails closed (the change rolls back).
			}
			if e == nil {
				var grants []ConnectMeetingGuestGrant
				if e := tx.Where("company_id=? AND call_id=? AND guest_id=? AND active=?", gc.Guest.CompanyID, call.ID, gc.Guest.ID, true).Find(&grants).Error; e != nil {
					return e
				}
				for _, g := range grants {
					if e := enqueueProviderOp(tx, gc.Guest.CompanyID, call.ID, g.Identity, providerOpUpdate, moderatedSources(guestCallSources(call.Kind), p), now); e != nil {
						return e
					}
				}
				if e := breakoutProviderOps(tx, gc.Guest.CompanyID, gc.Occurrence.ID, gc.Guest.ID, moderatedSources(guestCallSources(call.Kind), p), now); e != nil { // T042
					return e
				}
			}
			if e := connectAudit(tx, gc.Guest.CompanyID, gc.Guest.ID, "meeting:"+gc.Meeting.ID, "connect_meeting_guest_media_restored", nil, map[string]any{"guestId": gc.Guest.ID, "action": input.Action, "occurrenceId": gc.Occurrence.ID}); e != nil {
				return e
			}
		}
		view, e = loadGuestModerationView(tx, gc)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"changed": changed, "moderation": view})
}
