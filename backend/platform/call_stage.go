package platform

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"gorm.io/gorm"
)

// Stage channels (Connect 2.0 T043.01, T043.02).
//
// A stage is a T034 voice room with stage set; its sessions (T028 calls with
// call.Stage, fixed when the session starts) have an audience:
//
//   - Everyone joins as a listener, who may only subscribe. A room owner or
//     moderator joins as a speaker.
//   - A listener asks to speak (request) and a moderator approves or declines,
//     or a moderator invites a listener, who accepts or declines. A speaker
//     steps down, or a moderator demotes them.
//   - Nobody is unmuted by someone else. Becoming a speaker only grants the
//     permission to publish; the microphone stays off until the person turns
//     it on. No action here opens a microphone, and a person becomes a
//     speaker only after they asked or accepted (take_stage is a moderator's
//     own click).
//
// The server enforces publishing, not the client:
//
//   - A listener's join token has canPublish false and no sources.
//   - A role change raises the row's revision and, in the same commit, queues
//     the provider permission of every live grant of the person (seam:
//     enqueueProviderOp, latest revision wins). The media server then drops
//     the tracks of a demoted speaker, whatever their client does.
//   - The transport gateway refuses a token whose sources exceed what the
//     person may publish now (callGrantSources), so an older token never
//     restores the right, and it queues the permission again when a grant
//     connects after a role change.
//   - A demotion the provider has not confirmed within stageDemotionGrace
//     fails closed: the per-second grant check ends the transport and the
//     revocation sweep removes the participant.
//
// A stage role is per session, bound to the room membership epoch it was
// given in, and gives no other access: every call is authorized by the room.
// Guests (T002.02) have no room access, so they can never join a stage.
const (
	stageSpeaker  = "speaker"
	stageListener = "listener"

	stageRequested = "requested"
	stageInvited   = "invited"

	defaultStageAudienceCap = maxStageAudienceCap
	// maxStageAudienceCap is the largest audience a moderator can choose and
	// the default. The product owner's stage audience limit is 100
	// (HANDOFF.md section 6), but the code stays at 39, the largest LOCAL
	// stage_audience run that passed, until a lab run passes 100. Listeners
	// are not counted against the 50-person call cap (T041, callSeatCapped);
	// speakers are. Migration 95 allows up to 1,000.
	// shared/communication/stage.ts repeats it.
	maxStageAudienceCap = 39
	maxStageSpeakers    = 20
	// maxStageListed bounds the listeners inside the stage view; the rest are
	// reached by page or by name (stageListeners).
	maxStageListed    = 50
	stageListenerPage = 50

	stageDemotionGrace = 10 * time.Second
	// stageRequestGap is the shortest time between two requests of a person.
	stageRequestGap = 5 * time.Second
)

// ConnectStageParticipant is one person's role in one stage session.
type ConnectStageParticipant struct {
	CallID         string     `gorm:"primaryKey;size:80"`
	UserID         string     `gorm:"primaryKey;size:80"`
	CompanyID      string     `gorm:"size:80;not null"`
	ConversationID string     `gorm:"size:80;not null"`
	Role           string     `gorm:"size:16;not null;check:connect_stage_participants_role_check,role IN ('speaker','listener')"`
	Request        string     `gorm:"size:16;not null;default:'';check:connect_stage_participants_request_check,request IN ('','requested','invited') AND (request = '' OR role = 'listener')"`
	RoleEpoch      int64      `gorm:"not null;default:0"`
	Revision       int64      `gorm:"not null;default:1"`
	RequestedAt    *time.Time `gorm:""`
	ChangedBy      string     `gorm:"size:80;not null;default:''"`
	// UnconfirmedSince: the provider has stageDemotionGrace from here to
	// confirm that a listener may not publish. A role change sets it, and so
	// does a connection that queues the permission again after the provider had
	// confirmed it; never a reconnect while it is still unconfirmed.
	UnconfirmedSince time.Time `gorm:"not null"`
	UpdatedAt        time.Time `gorm:"not null"`
}

func (ConnectStageParticipant) TableName() string { return "connect_stage_participants" }

// speaks: the role is speaker and still valid for this membership epoch.
func (p ConnectStageParticipant) speaks(epoch int64) bool {
	return p.Role == stageSpeaker && p.RoleEpoch == epoch
}

func migrateStageWebinar(db *gorm.DB) error {
	if e := db.AutoMigrate(&ConnectStageParticipant{}, &ConnectMeetingProviderOp{}, &ConnectWebinar{}, &ConnectWebinarRegistration{}, &ConnectWebinarQuestion{}); e != nil {
		return e
	}
	return db.Exec("CREATE UNIQUE INDEX IF NOT EXISTS connect_webinars_open ON connect_webinars(company_id,conversation_id) WHERE state = 'open'").Error
}

// --- Errors ------------------------------------------------------------------

// stageClientUnsupported refuses a client that does not declare stage support
// (an older build opens the microphone on join). Nothing is reserved.
func stageClientUnsupported() error {
	return &apiError{409, "stage_client_unsupported", "This is a stage with an audience. Update the app to join it.", nil}
}
func stageNotStarted() error {
	return &apiError{409, "stage_not_started", "This stage has not started yet. A moderator starts it.", nil}
}
func stageAudienceFull() error {
	return &apiError{409, "stage_full", "This stage has reached its audience limit.", nil}
}
func stageSpeakersFull() error {
	return &apiError{409, "stage_speakers_full", "The stage already has the maximum number of speakers.", nil}
}

// stageSeatLapsed refuses a connection whose seat is no longer counted: the
// token outlives the reservation. The client asks again and is admitted anew.
func stageSeatLapsed() error {
	return &apiError{403, "call_seat_lapsed", "Your place on the stage expired. Join again.", nil}
}

// joinedInAnotherTab refuses an automatic rejoin of a tab whose place another
// tab of the same browser (one device) has taken.
func joinedInAnotherTab() error {
	return &apiError{409, "joined_in_another_tab", "You joined this stage in another tab.", nil}
}
func stageNotJoined() error {
	return &apiError{409, "stage_not_joined", "Join the stage first.", nil}
}
func stageTargetAbsent() error {
	return &apiError{409, "stage_participant_absent", "This person is not in the stage now.", nil}
}
func stageNoRequest() error {
	return &apiError{409, "stage_no_request", "This request or invitation is no longer open.", nil}
}

func audienceCapInvalid() error {
	return invalid(fmt.Sprintf("Choose an audience limit between 1 and %d for a stage.", maxStageAudienceCap))
}

func validAudienceCap(n int) bool { return n >= 1 && n <= maxStageAudienceCap }

// changeStageSettings applies a voice room's stage switch and audience cap.
// The switch is refused while a session runs (its people joined under the
// other rules) or while a webinar depends on the stage. A lower cap removes
// nobody; it only stops new listeners.
func changeStageSettings(tx *gorm.DB, a *conversationScope, room *CommunicationVoiceRoom, stage *bool, audienceCap *int) error {
	if stage != nil && *stage != room.Stage {
		session, e := activeSession(tx, a, "UPDATE")
		if e != nil {
			return e
		}
		if session != nil {
			return &apiError{409, "stage_session_active", "End the running session before you change this.", nil}
		}
		webinar, e := openWebinar(tx, a, "UPDATE")
		if e != nil {
			return e
		}
		if webinar != nil {
			return &apiError{409, "webinar_open", "Close the webinar before you change this.", nil}
		}
		room.Stage, room.AudienceCap = *stage, 0
		if *stage {
			room.AudienceCap = defaultStageAudienceCap
		}
	}
	if audienceCap != nil {
		if !room.Stage {
			return audienceCapInvalid()
		}
		room.AudienceCap = *audienceCap
	}
	return nil
}

// --- Authority -----------------------------------------------------------------

// callModerator reports whether the actor moderates this call.
//
// It is the one place that decides "who moderates" for a stage: a room owner
// or moderator who may take part in the room's calls (the T034 rule). A stage
// session is never a meeting occurrence's call, so T039's meeting roles
// (meetingRoleOf) never apply here.
func callModerator(_ *gorm.DB, a *conversationScope, _ CommunicationCall) (bool, error) {
	return a.can(roomCall) && a.canManage(), nil
}

// roomModeratorIDs lists the room's owners and moderators (bounded): the
// people woken by a request or a question.
func roomModeratorIDs(tx *gorm.DB, a *conversationScope) ([]string, error) {
	ids := []string{}
	e := tx.Model(&ConversationMember{}).Where("company_id=? AND conversation_id=? AND active=? AND role IN ?", a.CompanyID, a.Conversation.ID, true, []string{"owner", "moderator"}).
		Order("user_id").Limit(50).Pluck("user_id", &ids).Error
	return ids, e
}

// wakeStage tells only the moderators and the named people that something on
// the stage or in the webinar changed, so a raised hand never makes the whole
// audience reload.
func wakeStage(tx *gorm.DB, a *conversationScope, callID string, users ...string) error {
	ids, e := roomModeratorIDs(tx, a)
	if e != nil {
		return e
	}
	people := []string{}
	for _, id := range append(ids, users...) {
		if id != "" && !in(id, people...) {
			people = append(people, id)
		}
	}
	if len(people) == 0 {
		return nil // nobody to wake; a personal event needs its audience
	}
	_, e = appendCommunicationEventTo(tx, a, eventCallStageChanged, "", 0, callID, people...)
	return e
}

// --- Call seams (T028 grant path) --------------------------------------------------

func readStageParticipant(tx *gorm.DB, callID, userID, lock string) (ConnectStageParticipant, error) {
	var rows []ConnectStageParticipant
	e := lockCommunicationRow(tx, lock).Where("call_id=? AND user_id=?", callID, userID).Limit(1).Find(&rows).Error
	if e != nil || len(rows) == 0 {
		return ConnectStageParticipant{}, e
	}
	return rows[0], nil
}

func stagePresent(tx *gorm.DB, callID, userID string, now time.Time) (bool, error) {
	var rows []CommunicationCallParticipant
	if e := tx.Where("call_id=? AND user_id=?", callID, userID).Limit(1).Find(&rows).Error; e != nil {
		return false, e
	}
	return len(rows) == 1 && participantPresent(rows[0], now), nil
}

// stageCount counts the people present in the session with the given role,
// leaving one person out. A person without a role row counts as a listener.
func stageCount(tx *gorm.DB, callID, role, except string, now time.Time) (int64, error) {
	present, args := participantPresentSQL(now)
	speaker := "EXISTS (SELECT 1 FROM connect_stage_participants sp WHERE sp.call_id=q.call_id AND sp.user_id=q.user_id AND sp.role='speaker')"
	if role == stageListener {
		speaker = "NOT " + speaker
	}
	var n int64
	e := tx.Table("communication_call_participants AS q").Where("q.call_id=? AND q.user_id<>?", callID, except).Where(present, args...).Where(speaker).Count(&n).Error
	return n, e
}

// admitToStage is the stage gate of a join. answerCall and callToken call it
// under the room and call row locks, before the answer reservation, so the
// audience count and the seat it gives are one atomic step. It is a no-op for
// a call that is not a stage. It:
//   - refuses a client that did not declare stage support;
//   - gives a moderator the speaker role and everyone else the listener role
//     on their first join, and drops a role from an older membership epoch;
//   - refuses a new listener when the webinar needs a registration they do
//     not have, or when the audience is full. A person who is already present
//     (a token refresh or a reconnect) keeps their seat;
//   - gives a returning speaker a listener seat when the stage is full.
func admitToStage(tx *gorm.DB, a *conversationScope, call CommunicationCall, deviceID string, supported bool, now time.Time) (ConnectStageParticipant, error) {
	var p ConnectStageParticipant
	if !call.Stage {
		return p, nil
	}
	if !supported {
		return p, stageClientUnsupported()
	}
	moderator, e := callModerator(tx, a, call)
	if e != nil {
		return p, e
	}
	present, e := stagePresent(tx, call.ID, a.UserID, now)
	if e != nil {
		return p, e
	}
	if !present {
		if e := endLapsedSeat(tx, call.ID, a.UserID, deviceID, now); e != nil {
			return p, e
		}
	}
	if p, e = readStageParticipant(tx, call.ID, a.UserID, "UPDATE"); e != nil {
		return p, e
	}
	created, before := p.CallID == "", p
	if created {
		p = ConnectStageParticipant{CallID: call.ID, UserID: a.UserID, CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, Role: stageListener, RoleEpoch: a.Epoch, Revision: 1, UnconfirmedSince: now}
		if moderator {
			p.Role = stageSpeaker
		}
	} else if p.RoleEpoch != a.Epoch {
		p.Role, p.Request, p.RoleEpoch, p.UnconfirmedSince = stageListener, "", a.Epoch, now
	} else if !present {
		p.Request = "" // a request or invitation ends when the person leaves
	}
	if p.Role == stageSpeaker && !present {
		speakers, e := stageCount(tx, call.ID, stageSpeaker, a.UserID, now)
		if e != nil {
			return p, e
		}
		if speakers >= maxStageSpeakers {
			p.Role, p.UnconfirmedSince = stageListener, now
		}
	}
	if p.Role == stageListener && !moderator && !present {
		if e := webinarAdmission(tx, a, call); e != nil {
			return p, e
		}
		var room CommunicationVoiceRoom
		if e := tx.First(&room, "company_id=? AND id=?", a.CompanyID, call.VoiceRoomID).Error; e != nil {
			return p, e
		}
		audience, e := stageCount(tx, call.ID, stageListener, a.UserID, now)
		if e != nil {
			return p, e
		}
		if audience >= int64(room.AudienceCap) {
			return p, stageAudienceFull()
		}
	}
	p.UpdatedAt = now
	if created {
		return p, tx.Create(&p).Error
	}
	if p.Role == before.Role && p.Request == before.Request && p.RoleEpoch == before.RoleEpoch {
		return before, nil
	}
	p.Revision++
	return p, tx.Save(&p).Error
}

// endLapsedSeat marks this device's lapsed reservation as left (the sweeper
// would do so within a second), so that asking again makes a new reservation
// with its own full connect window. Another device's lapsed reservation is
// taken over by reserveCallParticipant.
func endLapsedSeat(tx *gorm.DB, callID, userID, deviceID string, now time.Time) error {
	var rows []CommunicationCallParticipant
	if e := lockCommunicationRow(tx, "UPDATE").Where("call_id=? AND user_id=?", callID, userID).Limit(1).Find(&rows).Error; e != nil {
		return e
	}
	if len(rows) == 0 || rows[0].DeviceID != deviceID || !in(rows[0].State, liveParticipantStates...) || participantPresent(rows[0], now) {
		return nil
	}
	_, e := moveParticipant(tx, &rows[0], participantLeft, "", "connect_timeout", "server", now)
	return e
}

// stageCallSources limits a join grant's sources to the stage role: all of
// the room policy's for a speaker, none for a listener.
func stageCallSources(a *conversationScope, call CommunicationCall, p ConnectStageParticipant, base []string) []string {
	if call.Stage && !p.speaks(a.Epoch) {
		return []string{}
	}
	return base
}

// stageRosterEvent is the event a join or leave appends to the room. A stage
// announces only its speakers: a listener coming or going is a count that
// clients poll, so an audience of N never causes N x N reloads.
func stageRosterEvent(call CommunicationCall, p ConnectStageParticipant, epoch int64, kind string) string {
	if call.Stage && !p.speaks(epoch) {
		return ""
	}
	return kind
}

// stageGrantAllowed is the stage part of the transport check (on joining and
// every second while connected). What a token may publish is compared with
// callGrantSources by the caller.
func stageGrantAllowed(tx *gorm.DB, scope *conversationScope, call CommunicationCall, grant CommunicationCallGrant, now time.Time) error {
	if !call.Stage {
		return nil
	}
	p, e := readStageParticipant(tx, call.ID, grant.UserID, "")
	if e != nil {
		return e
	}
	if p.CallID == "" {
		return denied()
	}
	if p.speaks(scope.Epoch) {
		return nil
	}
	// The person may not publish. If the provider has not confirmed that in
	// time, the connection ends, and no new one starts with this grant.
	if now.Sub(p.UnconfirmedSince) < stageDemotionGrace {
		return nil
	}
	var pending int64
	if e := tx.Model(&ConnectMeetingProviderOp{}).Where("call_id=? AND identity=? AND done=?", call.ID, grant.Identity, false).Count(&pending).Error; e != nil {
		return e
	}
	if pending > 0 {
		return denied()
	}
	return nil
}

// --- Reads ---------------------------------------------------------------------

type stagePersonView struct {
	UserID      string     `json:"userId"`
	Revision    int64      `json:"revision"`
	RequestedAt *time.Time `json:"requestedAt,omitempty"`
}

type stageMeView struct {
	Joined    bool   `json:"joined"`
	Role      string `json:"role"`
	Request   string `json:"request"`
	Revision  int64  `json:"revision"`
	Moderator bool   `json:"moderator"`
	// Sources is what the person may publish now (the token vocabulary).
	Sources []string `json:"sources"`
	// Applied: the media server confirmed the current role of this device.
	Applied bool `json:"applied"`
}

// stageView is the stage as one person may see it. The audience is a count;
// only moderators see who is listening, asking or invited.
type stageView struct {
	CallID      string            `json:"callId"`
	Me          stageMeView       `json:"me"`
	Speakers    []stagePersonView `json:"speakers"`
	Audience    int64             `json:"audience"`
	AudienceCap int               `json:"audienceCap"`
	Requests    []stagePersonView `json:"requests,omitempty"`
	Invited     []stagePersonView `json:"invited,omitempty"`
	// Moderators only: the first listeners, whether there are more
	// (stageListeners), and how many are over the limit. Moderation and a
	// lower limit may take the audience over it; nobody is removed, and new
	// listeners wait until it has room again.
	Listeners     []string `json:"listeners,omitempty"`
	MoreListeners bool     `json:"moreListeners,omitempty"`
	OverLimit     int64    `json:"overLimit,omitempty"`
}

func loadStageView(tx *gorm.DB, a *conversationScope, call CommunicationCall, now time.Time) (stageView, error) {
	v := stageView{CallID: call.ID, Speakers: []stagePersonView{}}
	var e error
	if v.Me.Moderator, e = callModerator(tx, a, call); e != nil {
		return v, e
	}
	var room CommunicationVoiceRoom
	if e := tx.First(&room, "company_id=? AND id=?", a.CompanyID, call.VoiceRoomID).Error; e != nil {
		return v, e
	}
	v.AudienceCap = room.AudienceCap
	if v.Audience, e = stageCount(tx, call.ID, stageListener, "", now); e != nil {
		return v, e
	}
	if v.Me.Joined, e = stagePresent(tx, call.ID, a.UserID, now); e != nil {
		return v, e
	}
	me, e := readStageParticipant(tx, call.ID, a.UserID, "")
	if e != nil {
		return v, e
	}
	v.Me.Role, v.Me.Request, v.Me.Revision = stageListener, me.Request, me.Revision
	v.Me.Sources = stageCallSources(a, call, me, callPublishSources(call.Kind, a))
	if me.speaks(a.Epoch) {
		v.Me.Role = stageSpeaker
	}
	var pending int64
	if e := tx.Table(ConnectMeetingProviderOp{}.TableName()+" AS o").Joins("JOIN communication_call_grants g ON g.call_id=o.call_id AND g.identity=o.identity").
		Where("o.call_id=? AND o.done=? AND g.user_id=? AND g.active=?", call.ID, false, a.UserID, true).Count(&pending).Error; e != nil {
		return v, e
	}
	v.Me.Applied = pending == 0
	present, args := participantPresentSQL(now)
	var rows []ConnectStageParticipant
	if e := tx.Where("call_id=? AND (role=? OR request<>'')", call.ID, stageSpeaker).
		Where("EXISTS (SELECT 1 FROM communication_call_participants q WHERE q.call_id=connect_stage_participants.call_id AND q.user_id=connect_stage_participants.user_id AND "+present+")", args...).
		Order("requested_at,user_id").Limit(1000).Find(&rows).Error; e != nil {
		return v, e
	}
	for _, p := range rows {
		person := stagePersonView{UserID: p.UserID, Revision: p.Revision}
		switch {
		case p.Role == stageSpeaker:
			v.Speakers = append(v.Speakers, person)
		case !v.Me.Moderator:
		case p.Request == stageRequested:
			person.RequestedAt = p.RequestedAt
			v.Requests = append(v.Requests, person)
		case p.Request == stageInvited:
			v.Invited = append(v.Invited, person)
		}
	}
	if v.Me.Moderator {
		v.OverLimit = max(0, v.Audience-int64(room.AudienceCap))
		if e := tx.Table("communication_call_participants AS q").Where("q.call_id=?", call.ID).Where(present, args...).
			Where("NOT EXISTS (SELECT 1 FROM connect_stage_participants sp WHERE sp.call_id=q.call_id AND sp.user_id=q.user_id AND sp.role='speaker')").
			Order("q.user_id").Limit(maxStageListed+1).Pluck("q.user_id", &v.Listeners).Error; e != nil {
			return v, e
		}
		if len(v.Listeners) > maxStageListed {
			v.Listeners, v.MoreListeners = v.Listeners[:maxStageListed], true
		}
	}
	return v, nil
}

// stageRoster is the session roster of a stage (GET .../huddle, GET the
// call): the speakers and the reader; the audience is a number.
func stageRoster(rows []CommunicationCallParticipant, view stageView, reader string) []CommunicationCallParticipant {
	shown := map[string]bool{reader: true}
	for _, p := range view.Speakers {
		shown[p.UserID] = true
	}
	out := []CommunicationCallParticipant{}
	for _, p := range rows {
		if shown[p.UserID] {
			out = append(out, p)
		}
	}
	return out
}

func (s *Server) stageRoutes() {
	s.route("GET /api/companies/{cid}/calls/{call}/stage", s.getStage)
	s.route("POST /api/companies/{cid}/calls/{call}/stage", s.postStageAction)
	s.route("GET /api/companies/{cid}/calls/{call}/stage/listeners", s.stageListeners)
	s.webinarRoutes()
}

// getStage returns the stage to a person who may take part in the call (the
// getCall rule).
func (s *Server) getStage(w http.ResponseWriter, r *http.Request) error {
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var view stageView
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		if e := tx.First(&call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil || !call.Stage {
			return missing()
		}
		if call.State != "active" {
			return callEnded()
		}
		var e error
		view, e = loadStageView(tx, a, call, time.Now().UTC())
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"stage": view})
}

// stageListeners pages through the people listening now, for moderators:
// after is the last user id of the previous page, q a part of the name.
func (s *Server) stageListeners(w http.ResponseWriter, r *http.Request) error {
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	after, q := r.URL.Query().Get("after"), strings.TrimSpace(r.URL.Query().Get("q"))
	if len(after) > 80 || !validLine(q, 80, true) {
		return invalid("Search with up to 80 characters of a name.")
	}
	type listener struct {
		UserID string `json:"userId"`
		Name   string `json:"name"`
	}
	rows := []listener{}
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		if e := tx.First(&call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil || !call.Stage {
			return missing()
		}
		moderator, e := callModerator(tx, a, call)
		if e != nil {
			return e
		}
		if !moderator {
			return denied()
		}
		present, args := participantPresentSQL(time.Now().UTC())
		query := tx.Table("communication_call_participants AS q").Select("q.user_id AS user_id, u.name AS name").Joins("JOIN users u ON u.id=q.user_id").
			Where("q.call_id=? AND q.user_id>?", call.ID, after).Where(present, args...).
			Where("NOT EXISTS (SELECT 1 FROM connect_stage_participants sp WHERE sp.call_id=q.call_id AND sp.user_id=q.user_id AND sp.role='speaker')")
		if q != "" {
			literal := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(strings.ToLower(q))
			query = query.Where(`LOWER(u.name) LIKE ? ESCAPE '\'`, "%"+literal+"%")
		}
		return query.Order("q.user_id").Limit(stageListenerPage + 1).Scan(&rows).Error
	})
	if e != nil {
		return e
	}
	next := ""
	if len(rows) > stageListenerPage {
		rows = rows[:stageListenerPage]
		next = rows[len(rows)-1].UserID
	}
	return respond(w, 200, map[string]any{"listeners": rows, "next": next})
}

// --- Actions -------------------------------------------------------------------

type stageActionSpec struct{ moderator, target bool }

// stageActions is the whole vocabulary. There is no mute or unmute here.
var stageActions = map[string]stageActionSpec{
	"request":         {},
	"cancel_request":  {},
	"accept_invite":   {},
	"decline_invite":  {},
	"step_down":       {},
	"take_stage":      {moderator: true},
	"approve":         {moderator: true, target: true},
	"decline":         {moderator: true, target: true},
	"invite":          {moderator: true, target: true},
	"withdraw_invite": {moderator: true, target: true},
	"demote":          {moderator: true, target: true},
}

// stageChange is one action under the room and call row locks.
type stageChange struct {
	tx     *gorm.DB
	a      *conversationScope
	call   CommunicationCall
	p      ConnectStageParticipant
	action string
	now    time.Time
	// speakerSeat is the T041 call cap check of a promotion (a speaker
	// counts against it, a listener does not): requireStageSpeakerSeat.
	speakerSeat func(userID string) error
}

// setRequest records a request, an invitation or its end.
func (x *stageChange) setRequest(request string) error {
	before := x.p.Request
	if request == stageRequested {
		x.p.RequestedAt = &x.now
	}
	x.p.Request = request
	if e := x.save(map[string]any{"request": before}, map[string]any{"request": request}); e != nil {
		return e
	}
	return wakeStage(x.tx, x.a, x.call.ID, x.p.UserID)
}

// setRole changes the role, and with it, in this commit, what every live
// grant of the person may publish at the provider. The next token reads the
// same row.
func (x *stageChange) setRole(role string) error {
	before := map[string]any{"role": x.p.Role, "request": x.p.Request}
	sources := []string{}
	if role == stageSpeaker {
		scope := x.a
		if x.p.UserID != x.a.UserID {
			var e error
			if scope, e = conversationAccess(x.tx, x.p.UserID, x.a.CompanyID, x.a.Conversation.ID); e != nil {
				var refused *apiError
				if errors.As(e, &refused) {
					return stageTargetAbsent()
				}
				return e
			}
		}
		if !scope.can(roomCall) {
			return stageTargetAbsent()
		}
		// T044: a listener's media is not captured; a speaker's is. Nobody
		// starts speaking in a call whose recording is pending or running
		// without having consented to it (recording_consent_required).
		if e := recordingSpeakerRefusal(x.tx, x.a.CompanyID, x.call.ID, x.p.UserID); e != nil {
			return e
		}
		if e := markRecordingJoined(x.tx, x.a.CompanyID, x.call.ID, x.p.UserID, true); e != nil {
			return e
		}
		speakers, e := stageCount(x.tx, x.call.ID, stageSpeaker, x.p.UserID, x.now)
		if e != nil {
			return e
		}
		if speakers >= maxStageSpeakers {
			return stageSpeakersFull()
		}
		if x.speakerSeat != nil {
			if e := x.speakerSeat(x.p.UserID); e != nil {
				return e
			}
		}
		sources, x.p.RoleEpoch = callPublishSources(x.call.Kind, scope), scope.Epoch
	}
	x.p.Role, x.p.Request, x.p.UnconfirmedSince = role, "", x.now
	if e := x.save(before, map[string]any{"role": role}); e != nil {
		return e
	}
	var grants []CommunicationCallGrant
	if e := x.tx.Where("call_id=? AND user_id=? AND active=?", x.call.ID, x.p.UserID, true).Order("id").Find(&grants).Error; e != nil {
		return e
	}
	for _, g := range grants {
		if e := enqueueProviderOp(x.tx, x.a.CompanyID, x.call.ID, g.Identity, providerOpUpdate, sources, x.now); e != nil {
			return e
		}
	}
	return appendCallEvent(x.tx, x.a, eventCallSessionChanged, x.call.ID)
}

func (x *stageChange) save(before, after map[string]any) error {
	x.p.Revision++
	x.p.ChangedBy, x.p.UpdatedAt = x.a.UserID, x.now
	if e := x.tx.Save(&x.p).Error; e != nil {
		return e
	}
	after["userId"], after["revision"] = x.p.UserID, x.p.Revision
	return connectAudit(x.tx, x.a.CompanyID, x.a.UserID, "call:"+x.call.ID, "connect_stage_"+x.action, before, after)
}

// run applies the action. It is idempotent by state: an action whose result
// already holds reports no change and writes nothing.
func (x *stageChange) run(present bool) (bool, error) {
	speaker := x.p.Role == stageSpeaker
	switch x.action {
	case "request", "accept_invite", "take_stage", "approve", "invite":
		if speaker {
			return false, nil
		}
		if !present {
			if x.p.UserID == x.a.UserID {
				return false, stageNotJoined()
			}
			return false, stageTargetAbsent()
		}
	}
	switch x.action {
	case "request":
		switch x.p.Request {
		case stageRequested:
			return false, nil
		case stageInvited: // both sides agreed
			return true, x.setRole(stageSpeaker)
		}
		if x.p.RequestedAt != nil && x.now.Sub(*x.p.RequestedAt) < stageRequestGap {
			return false, &apiError{429, "stage_request_rate", "Wait a few seconds before you ask again.", nil}
		}
		return true, x.setRequest(stageRequested)
	case "accept_invite":
		if x.p.Request != stageInvited {
			return false, stageNoRequest()
		}
		return true, x.setRole(stageSpeaker)
	case "approve":
		if x.p.Request != stageRequested {
			return false, stageNoRequest()
		}
		return true, x.setRole(stageSpeaker)
	case "take_stage":
		return true, x.setRole(stageSpeaker)
	case "invite":
		switch x.p.Request {
		case stageInvited:
			return false, nil
		case stageRequested: // they already asked
			return true, x.setRole(stageSpeaker)
		}
		return true, x.setRequest(stageInvited)
	case "cancel_request", "decline":
		if x.p.Request != stageRequested {
			return false, nil
		}
		return true, x.setRequest("")
	case "decline_invite", "withdraw_invite":
		if x.p.Request != stageInvited {
			return false, nil
		}
		return true, x.setRequest("")
	case "step_down", "demote":
		if !speaker {
			return false, nil
		}
		return true, x.setRole(stageListener)
	}
	return false, invalid("Choose a known stage action.")
}

// postStageAction applies one stage action (T043.01). expectedRevision, when
// given, must be the target's current revision: a moderator who decided on an
// outdated list gets version_conflict.
func (s *Server) postStageAction(w http.ResponseWriter, r *http.Request) error {
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var input struct {
		Action           string `json:"action"`
		UserID           string `json:"userId"`
		ExpectedRevision int64  `json:"expectedRevision"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	spec, known := stageActions[input.Action]
	if !known || spec.target != (input.UserID != "") || len(input.UserID) > 80 || input.ExpectedRevision < 0 {
		return invalid("Choose a known stage action, and name a person only for an action on someone else.")
	}
	release, e := s.enterCallRoom(w, r, call.CompanyID, call.ConversationID, false)
	if e != nil {
		return e
	}
	defer release()
	var view stageView
	changed := false
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil || !call.Stage {
			return missing()
		}
		if call.State != "active" || callPhaseTerminal(callPhase(call)) {
			return callEnded()
		}
		moderator, e := callModerator(tx, a, call)
		if e != nil {
			return e
		}
		if spec.moderator && !moderator {
			return denied()
		}
		target := a.UserID
		if spec.target {
			target = input.UserID
		}
		now := time.Now().UTC()
		p, e := readStageParticipant(tx, call.ID, target, "UPDATE")
		if e != nil {
			return e
		}
		if p.CallID == "" {
			if target == a.UserID {
				return stageNotJoined()
			}
			return stageTargetAbsent()
		}
		if input.ExpectedRevision != 0 && input.ExpectedRevision != p.Revision {
			return conflict()
		}
		if input.Action == "demote" && target != a.UserID && a.Role != "owner" {
			// A moderator does not take an owner off the stage.
			var owner int64
			if e := tx.Model(&ConversationMember{}).Where("company_id=? AND conversation_id=? AND user_id=? AND active=? AND role=?", a.CompanyID, a.Conversation.ID, target, true, "owner").Count(&owner).Error; e != nil {
				return e
			}
			if owner > 0 {
				return denied()
			}
		}
		present, e := stagePresent(tx, call.ID, target, now)
		if e != nil {
			return e
		}
		x := &stageChange{tx: tx, a: a, call: call, p: p, action: input.Action, now: now,
			speakerSeat: func(userID string) error { return s.requireStageSpeakerSeat(tx, call, userID, now) }}
		if changed, e = x.run(present); e != nil {
			return e
		}
		view, e = loadStageView(tx, a, call, now)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"changed": changed, "stage": view})
}
