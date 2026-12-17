package platform

import (
	"errors"
	"net/http"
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
	Locked         bool       `gorm:"not null;default:false"`
	AudioLocked    bool       `gorm:"not null;default:false"`
	EndedAt        *time.Time `gorm:""`
	EndedBy        string     `gorm:"size:80;not null;default:''"`
	Version        int64      `gorm:"not null"`
	UpdatedAt      time.Time  `gorm:"not null"`
}

func (ConnectMeetingControl) TableName() string { return "connect_meeting_controls" }

type ConnectMeetingParticipant struct {
	OccurrenceID      string     `gorm:"primaryKey;size:80"`
	PrincipalID       string     `gorm:"primaryKey;size:80;index:connect_meeting_participants_call,priority:2"`
	CompanyID         string     `gorm:"size:80;not null"`
	MeetingID         string     `gorm:"size:80;not null"`
	ConversationID    string     `gorm:"size:80;not null"`
	PrincipalKind     string     `gorm:"size:8;not null;check:connect_meeting_participants_kind_check,principal_kind IN ('member','guest')"`
	Role              string     `gorm:"size:16;not null;check:connect_meeting_participants_role_check,role IN ('cohost','participant') AND (principal_kind = 'member' OR role = 'participant')"`
	RoleEpoch         int64      `gorm:"not null;default:0"`
	CallID            string     `gorm:"size:80;not null;default:'';index:connect_meeting_participants_call,priority:1"`
	AudioMuted        bool       `gorm:"not null;default:false"`
	UnmuteAllowed     bool       `gorm:"not null;default:false"`
	VideoStopped      bool       `gorm:"not null;default:false"`
	ShareStopped      bool       `gorm:"not null;default:false"`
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
// CHECKs, uniques and index names as migration 92; its foreign keys are in
// the migration only, as for T037).
func migrateMeetingModeration(db *gorm.DB) error {
	return db.AutoMigrate(&ConnectMeetingControl{}, &ConnectMeetingParticipant{}, &ConnectMeetingModerationNotice{}, &ConnectMeetingNoticeCounter{}, &ConnectMeetingProviderOp{})
}

// --- Errors ------------------------------------------------------------------

func meetingRemovedError() error {
	return &apiError{403, "meeting_removed", "A host removed you from this meeting.", nil}
}
func meetingLockedError() error {
	return &apiError{403, "meeting_locked", "The host locked this meeting.", nil}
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
// still able to (the current host, or else the organizer). Guest access
// (T037) derives from it.
func meetingOccurrenceHostAvailable(tx *gorm.DB, m ConnectMeeting, occurrenceID string) (bool, error) {
	var c ConnectMeetingControl
	if e := tx.Where("company_id=? AND occurrence_id=?", m.CompanyID, occurrenceID).Limit(1).Find(&c).Error; e != nil {
		return false, e
	}
	if c.HostID != "" && c.HostID != m.OrganizerID {
		if ok, e := meetingHostPresent(tx, m, occurrenceID, c.HostID); e != nil || ok {
			return ok, e
		}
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

// meetingCanRecord is the recording check T044 uses: recording is host-only
// (product decision), and the host must still be able to host the room's
// calls.
func meetingCanRecord(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence) (bool, error) {
	c, e := readMeetingControl(tx, m, o)
	if e != nil {
		return false, e
	}
	if c.EndedAt != nil || m.State != meetingScheduled || o.State != meetingScheduled {
		return false, nil
	}
	return meetingRoleOf(a, m, c, ConnectMeetingParticipant{}) == meetingRoleHost, nil
}

// --- Call seams (T028) ----------------------------------------------------------

// meetingOccurrenceForCall finds the occurrence whose call this is ("" ID
// when the call is not a meeting call).
func meetingOccurrenceForCall(tx *gorm.DB, call CommunicationCall) (ConnectMeetingOccurrence, error) {
	var o ConnectMeetingOccurrence
	e := tx.Where("company_id=? AND conversation_id=? AND call_id=?", call.CompanyID, call.ConversationID, call.ID).Order("start_at").Limit(1).Find(&o).Error
	return o, e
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

// memberCallSources / guestCallSources: what a principal may publish in a
// call of this kind before moderation (the T008 and T037 grants).
func memberCallSources(kind string) []string {
	if kind == "video" {
		return []string{"microphone", "camera", "screen_share", "screen_share_audio"}
	}
	return []string{"microphone"}
}
func guestCallSources(kind string) []string {
	if kind == "video" {
		return []string{"microphone", "camera"}
	}
	return []string{"microphone"}
}

// meetingMemberCallSources is the T039 gate on a member's call grant.
//
// T028 SEAM: called by the member call token issue (callToken) inside its
// room transaction, after the room permission check and before the grant is
// signed. At merge, T028's grant issue must call it the same way (and keep
// calling meetingGrantRemoved from its per-second grant check). Contract:
//   - a call that is no meeting occurrence's call: base is returned as is;
//   - the occurrence was ended for all: meeting_ended (409);
//   - the person was removed from the occurrence: meeting_removed (403), no
//     grant (re-admission by a moderator is the only way back);
//   - the meeting is locked and the person never joined this occurrence
//     and is not its host or a co-host: meeting_locked (403);
//   - otherwise it records the participation (call, first join; a new
//     joiner is muted while the audio lock is on) and returns base minus the
//     sources a moderator restricted.
func meetingMemberCallSources(tx *gorm.DB, a *conversationScope, call CommunicationCall, base []string, now time.Time) ([]string, error) {
	o, e := meetingOccurrenceForCall(tx, call)
	if e != nil || o.ID == "" {
		return base, e
	}
	var m ConnectMeeting
	if e := tx.First(&m, "company_id=? AND id=?", o.CompanyID, o.MeetingID).Error; e != nil {
		return nil, e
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
	if c.Locked && p.JoinedAt == nil && !moderatorRole(role) {
		return nil, meetingLockedError()
	}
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

// meetingGrantRemoved: the principal was removed from the meeting occurrence
// of this call. The per-second member grant check refuses such a grant.
func meetingGrantRemoved(tx *gorm.DB, callID, principalID string) (bool, error) {
	var n int64
	e := tx.Model(&ConnectMeetingParticipant{}).Where("call_id=? AND principal_id=? AND removed=?", callID, principalID, true).Count(&n).Error
	return n > 0, e
}

// meetingGuestCallSources is meetingMemberCallSources for an admitted
// meeting guest (T037 guestCallToken; T028 SEAM likewise). A removed guest
// never gets here (its guest state is terminal).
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

// meetingAdmissionLocked: the occurrence is locked or ended, so no guest is
// admitted from the lobby (E019).
func meetingAdmissionLocked(tx *gorm.DB, companyID, occurrenceID string) error {
	var c ConnectMeetingControl
	if e := tx.Where("company_id=? AND occurrence_id=?", companyID, occurrenceID).Limit(1).Find(&c).Error; e != nil {
		return e
	}
	if c.EndedAt != nil {
		return meetingEndedForAllError()
	}
	if c.Locked {
		return &apiError{409, "meeting_locked", "The meeting is locked. Unlock it to admit someone.", nil}
	}
	return nil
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

// endMeetingCallLocked ends the occurrence's running call for everyone, as
// POST /calls/{id}/end does (state, version, every member grant, the
// provider room deletion job and the call_ended event), and also ends every
// guest grant on it. T028 SEAM: rewire to T028's call end at merge.
func endMeetingCallLocked(tx *gorm.DB, a *conversationScope, o ConnectMeetingOccurrence) (string, error) {
	if o.CallID == "" {
		return "", nil
	}
	var call CommunicationCall
	if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND conversation_id=? AND id=?", a.CompanyID, a.Conversation.ID, o.CallID).Limit(1).Find(&call).Error; e != nil {
		return "", e
	}
	if call.ID == "" || call.State != "active" {
		return "", nil
	}
	call.State, call.EndedAt, call.Version = "ended", nowString(), call.Version+1
	if e := tx.Save(&call).Error; e != nil {
		return "", e
	}
	if e := tx.Model(&CommunicationCallGrant{}).Where("company_id=? AND call_id=?", a.CompanyID, call.ID).Update("active", false).Error; e != nil {
		return "", e
	}
	if e := enqueueCallJob(tx, call, "DeleteRoom", ""); e != nil {
		return "", e
	}
	var guestGrants []ConnectMeetingGuestGrant
	if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND call_id=? AND active=?", a.CompanyID, call.ID, true).Order("id").Find(&guestGrants).Error; e != nil {
		return "", e
	}
	for _, g := range guestGrants {
		if e := tx.Model(&ConnectMeetingGuestGrant{}).Where("id=?", g.ID).Update("active", false).Error; e != nil {
			return "", e
		}
	}
	if e := closeBreakoutsForCall(tx, a.CompanyID, call.ID, breakoutReasonMeetingEnded, a.UserID, time.Now().UTC()); e != nil {
		return "", e
	}
	return call.ID, appendCommunicationEventWithCall(tx, a, eventCallEnded, "", 0, call.ID)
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
	ShareStopped  bool   `json:"shareStopped"`
	Removed       bool   `json:"removed"`
	InCall        bool   `json:"inCall"`
	// Identities are the participant's live provider identities (opaque), so
	// a client can match a call tile to the person.
	Identities []string `json:"identities"`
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
	return moderatorRole(role) || !c.AudioLocked || p.UnmuteAllowed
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
	v := moderationView{MeetingID: m.ID, OccurrenceID: o.ID, CallID: o.CallID, HostID: host, HostAvailable: hostOK, Locked: c.Locked, AudioLocked: c.AudioLocked, AllowUnmute: !c.AudioLocked, Ended: c.EndedAt != nil, Version: c.Version, Participants: []moderationParticipantView{}}
	var rows []ConnectMeetingParticipant
	if e := tx.Where("company_id=? AND occurrence_id=?", m.CompanyID, o.ID).Order("principal_id").Limit(500).Find(&rows).Error; e != nil {
		return v, e
	}
	byID := map[string]ConnectMeetingParticipant{}
	for _, p := range rows {
		byID[p.PrincipalID] = p
	}
	memberIdentities, guestIdentities := map[string][]string{}, map[string][]string{}
	if o.CallID != "" {
		var grants []CommunicationCallGrant
		if e := tx.Where("company_id=? AND call_id=? AND active=?", m.CompanyID, o.CallID, true).Order("id").Find(&grants).Error; e != nil {
			return v, e
		}
		for _, g := range grants {
			memberIdentities[g.UserID] = append(memberIdentities[g.UserID], g.Identity)
		}
		var guestGrants []ConnectMeetingGuestGrant
		if e := tx.Where("company_id=? AND call_id=? AND active=?", m.CompanyID, o.CallID, true).Order("id").Find(&guestGrants).Error; e != nil {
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
	members := map[string]bool{host: true}
	for _, p := range rows {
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
		if id == host {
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
			VideoStopped: p.VideoStopped, ShareStopped: p.ShareStopped, Removed: p.Removed, InCall: call.ID != "" && participantInCall(p, now), Identities: append([]string{}, memberIdentities[id]...)})
	}
	for _, g := range guests {
		p := byID[g.ID]
		v.Participants = append(v.Participants, moderationParticipantView{Kind: principalGuest, ID: g.ID, Name: g.DisplayName, Role: meetingRoleParticipant, Guest: true, AudioMuted: p.AudioMuted, UnmuteAllowed: p.UnmuteAllowed,
			VideoStopped: p.VideoStopped, ShareStopped: p.ShareStopped, InCall: call.ID != "" && participantInCall(p, now), Identities: append([]string{}, guestIdentities[g.ID]...)})
	}
	me := lapseCohost(byID[a.UserID], a.Epoch)
	role := meetingRoleOf(a, m, c, me)
	ended := c.EndedAt != nil
	v.Me = moderationMeView{Role: role, CanModerate: moderatorRole(role) && !ended, CanManageRoles: role == meetingRoleHost && !ended, CanEndForAll: role == meetingRoleHost && !ended,
		CanUnmute: canSelfUnmute(role, c, me), AudioMuted: me.AudioMuted, VideoStopped: me.VideoStopped, ShareStopped: me.ShareStopped, Removed: me.Removed,
		UnmuteRequested: me.UnmuteRequestedAt != nil && me.AudioMuted}
	v.Me.CanRecord = role == meetingRoleHost && !ended && m.State == meetingScheduled && o.State == meetingScheduled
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
	role     string
	now      time.Time
	call     CommunicationCall
	notified []string
	changed  bool
	event    bool
	// epochs holds the current membership epoch of the members this action
	// is about (the actor and the target).
	epochs map[string]int64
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
	return queueModerationNotices(x.tx, x.a.CompanyID, x.m.ConversationID, list, x.m.ID, x.o.ID, x.o.CallID, action, x.now)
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
	base := memberCallSources(x.call.Kind)
	if p.PrincipalKind == principalGuest {
		base = guestCallSources(x.call.Kind)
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
	e = s.withCommunicationTransaction(r, extra, func(tx *gorm.DB, a *conversationScope) error {
		current, e := lockMeeting(tx, a, m.ID)
		if e != nil {
			return e
		}
		if a.previewOnly() {
			return missing()
		}
		o, e := lockOccurrence(tx, a, current.ID, r.PathValue("oid"))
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
		x = &moderation{tx: tx, a: a, m: current, o: o, c: c, now: now, role: meetingRoleOf(a, current, c, self), epochs: map[string]int64{a.UserID: a.Epoch}}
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
		if t.id != "" && t.role == meetingRoleHost && spec.who != needHost {
			return moderationDenied("target_is_host", "Nobody can do this to the host.")
		}
		if t.id == a.UserID && in(input.Action, "remove", "transfer_host", "promote_cohost", "readmit") {
			return invalid("Choose someone else.")
		}
		if t.role == meetingRoleCohost && x.role != meetingRoleHost && input.Action == "remove" {
			return moderationDenied("host_only", "Only the host can remove a co-host.")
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
	if previous == x.a.UserID {
		return nil
	}
	self, e := x.participant(principalMember, x.a.UserID)
	if e != nil {
		return e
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
	p.UnmuteAllowed, p.UnmuteRequestedAt = true, &x.now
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

// remove takes a person out of the occurrence: no new grant until a
// moderator re-admits them (members), their live grants end now and the
// provider removal is queued in the same commit. A guest's removal is the
// T037 removal (terminal; a new link use and lobby admission are needed).
func (x *moderation) remove(t moderationTarget) error {
	if t.kind == targetGuest {
		if t.guest.State != guestWaiting && t.guest.State != guestAdmitted {
			return nil
		}
		before := t.guest.State
		if e := endGuestsLocked(x.tx, []ConnectMeetingGuest{t.guest}, guestRemoved, "removed", x.a.UserID, x.now); e != nil {
			return e
		}
		x.changed, x.event = true, true
		return x.audit("participant_removed", map[string]any{"targetKind": targetGuest, "targetId": t.id, "state": before}, map[string]any{"targetKind": targetGuest, "targetId": t.id, "state": guestRemoved})
	}
	p, e := x.participant(principalMember, t.id)
	if e != nil {
		return e
	}
	if p.Removed {
		return nil
	}
	p.Removed, p.RemovedBy, p.RemovedAt = true, x.a.UserID, &x.now
	p.Role, p.RoleEpoch, p.UnmuteAllowed = meetingRoleParticipant, 0, false
	p.InCallAt = nil // Re-admitted is not yet back in the call.
	if x.o.CallID != "" {
		p.CallID = x.o.CallID
	}
	if e := x.save(&p); e != nil {
		return e
	}
	var grants []CommunicationCallGrant
	if x.o.CallID != "" {
		if e := lockCommunicationRow(x.tx, "UPDATE").Where("company_id=? AND call_id=? AND user_id=? AND active=?", x.a.CompanyID, x.o.CallID, t.id, true).Order("id").Find(&grants).Error; e != nil {
			return e
		}
	}
	for _, g := range grants {
		if e := x.tx.Model(&CommunicationCallGrant{}).Where("id=? AND active=?", g.ID, true).Update("active", false).Error; e != nil {
			return e
		}
		if e := enqueueProviderOp(x.tx, x.a.CompanyID, g.CallID, g.Identity, providerOpRemove, nil, x.now); e != nil {
			return e
		}
	}
	// T042: out of any breakout room in the same commit.
	if e := endBreakoutPlaces(x.tx, x.tx.Where("company_id=? AND occurrence_id=? AND principal_id=?", x.a.CompanyID, x.o.ID, t.id), x.a.UserID, x.now); e != nil {
		return e
	}
	x.changed, x.event = true, true
	if e := x.audit("participant_removed", nil, map[string]any{"targetKind": targetMember, "targetId": t.id, "grants": len(grants)}); e != nil {
		return e
	}
	return x.notify("removed", t.id)
}

func (x *moderation) readmit(t moderationTarget) error {
	p, e := x.participant(principalMember, t.id)
	if e != nil {
		return e
	}
	if !p.Removed {
		return nil
	}
	p.Removed, p.RemovedBy, p.RemovedAt = false, "", nil
	if e := x.save(&p); e != nil {
		return e
	}
	x.changed, x.event = true, true
	if e := x.audit("participant_readmitted", nil, map[string]any{"targetKind": targetMember, "targetId": t.id}); e != nil {
		return e
	}
	return x.notify("readmitted", t.id)
}

func (x *moderation) lock(locked bool) error {
	if x.c.Locked == locked {
		return nil
	}
	if e := x.touchControls(map[string]any{"locked": locked}); e != nil {
		return e
	}
	return x.audit("lock_changed", map[string]any{"locked": !locked}, map[string]any{"locked": locked})
}

// endForAll ends the occurrence's call for everyone (host only) and keeps
// the occurrence closed to new calls.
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
	callID, e := endMeetingCallLocked(x.tx, x.a, x.o)
	if e != nil {
		return e
	}
	if e := x.touchControls(map[string]any{"ended_at": x.now, "ended_by": x.a.UserID}); e != nil {
		return e
	}
	if e := x.audit("ended_for_all", nil, map[string]any{"callId": callID}); e != nil {
		return e
	}
	return x.notify("ended_for_all", users...)
}

// lobby is the moderators' lobby admit / turn away. T038 SEAM: it calls the
// T037 lobby admission (admitMeetingGuestLocked / removeMeetingGuestLocked)
// today; rewire to T038's admission state machine at merge.
func (x *moderation) lobby(t moderationTarget, admit bool, expectedVersion int64) error {
	if admit {
		if t.guest.State == guestAdmitted {
			return nil
		}
		if _, e := admitMeetingGuestLocked(x.tx, x.a, x.m, t.id, expectedVersion, x.now); e != nil {
			return e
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
		if _, e := removeMeetingGuestLocked(x.tx, x.a, x.m, t.id, expectedVersion, x.now); e != nil {
			return e
		}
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
		if !canSelfUnmute(x.role, x.c, p) {
			return moderationDenied("unmute_locked", "The host has not allowed participants to unmute.")
		}
		p.AudioMuted, p.UnmuteAllowed, p.UnmuteRequestedAt = false, false, nil
	} else {
		if !p.VideoStopped {
			return nil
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
			admin := a.canManage() || in(a.CompanyRole, "owner", "admin")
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
		// follow the new organizer; an explicit host stays.
		if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_organizer_transferred", map[string]any{"organizerId": previous}, map[string]any{"organizerId": input.UserID, "reason": reason}); e != nil {
			return e
		}
		if e := appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0); e != nil {
			return e
		}
		if e := tx.First(&current, "id=?", current.ID).Error; e != nil {
			return e
		}
		out, e = loadMeetingView(tx, a, current, nil)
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
	UnmuteRequested bool `json:"unmuteRequested"`
	Locked          bool `json:"locked"`
	Ended           bool `json:"ended"`
}

func loadGuestModerationView(tx *gorm.DB, gc *guestContext) (guestModerationView, error) {
	c, e := readMeetingControl(tx, gc.Meeting, gc.Occurrence)
	if e != nil {
		return guestModerationView{}, e
	}
	p, e := readParticipant(tx, gc.Guest.CompanyID, gc.Occurrence.ID, gc.Guest.ID, false)
	if e != nil {
		return guestModerationView{}, e
	}
	return guestModerationView{AudioMuted: p.AudioMuted, CanUnmute: canSelfUnmute(meetingRoleParticipant, c, p), VideoStopped: p.VideoStopped, UnmuteRequested: p.AudioMuted && p.UnmuteRequestedAt != nil,
		Locked: c.Locked, Ended: c.EndedAt != nil}, nil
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
				if !canSelfUnmute(meetingRoleParticipant, c, p) {
					return moderationDenied("unmute_locked", "The host has not allowed participants to unmute.")
				}
				p.AudioMuted, p.UnmuteAllowed, p.UnmuteRequestedAt, changed = false, false, nil, true
			}
			if input.Action == "start_video" && p.VideoStopped {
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
