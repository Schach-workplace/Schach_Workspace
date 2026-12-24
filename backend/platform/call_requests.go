package platform

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// What people in a call may ask of the call and of each other (M8-T15):
//
//   - who was invited and whose phone shows the call (GET /calls/{call},
//     "invited");
//   - busy: a direct call to a person who is in another call ends at once
//     (createCall, 409 user_busy) and is a missed call for them;
//   - POST /calls/{call}/kind: a voice call becomes a video call. Nobody's
//     camera is turned on by it;
//   - POST /calls/{call}/ask-unmute: ask one person to turn their microphone
//     on. Only that person can turn it on;
//   - POST /calls/{call}/present: one presenter at a time, with take over.
//
// Every route needs the room's call right and a caller who is in the call on
// this session's device. An app that knows none of this keeps working: call
// objects keep their shape and nothing is asked of it.

const (
	callReasonBusy = "busy"
	// callBusyAnswer: the same retry key gets the same busy answer this long.
	// After it, "Try again" starts a new call.
	callBusyAnswer = 10 * time.Second
	// callAskUnmuteEvery: one person is asked at most once in this time,
	// whoever asks; callAskUnmuteShown is how long the question is shown.
	callAskUnmuteEvery = 10 * time.Second
	callAskUnmuteShown = 30 * time.Second
	// callInvitedLimit bounds the invited people a call answer lists.
	callInvitedLimit = 200
)

// CommunicationCallPerson is one person of one call (migration 120): invited
// when an ordinary call started, rung when a device of theirs first showed
// it, and last asked to turn their microphone on. Who joined, declined or
// left is a CommunicationCallParticipant.
type CommunicationCallPerson struct {
	CallID        string `gorm:"primaryKey;size:80"`
	UserID        string `gorm:"primaryKey;size:80"`
	CompanyID     string `gorm:"size:80;not null"`
	Invited       bool   `gorm:"not null;default:false"`
	RungAt        *time.Time
	UnmuteAskedBy string `gorm:"size:80;not null;default:''"`
	UnmuteAskedAt *time.Time
	CreatedAt     time.Time `gorm:"not null"`
}

func (CommunicationCallPerson) TableName() string { return "communication_call_people" }

func userBusy() error {
	return &apiError{409, "user_busy", "This person is in another call. They will see your missed call.", nil}
}
func notInCall() error {
	return &apiError{409, "not_in_call", "Join the call on this device first.", nil}
}
func callKindFixed() error {
	return &apiError{409, "call_kind_fixed", "This call stays a voice call.", nil}
}
func callNotAnswered() error {
	return &apiError{409, "call_not_answered", "Turn on video after someone answers.", nil}
}
func alreadyPresenting() error {
	return &apiError{409, "already_presenting", "Someone else is presenting now.", nil}
}

// inviteCallPeople saves who a new ringing call invites: the active members
// of the room who may take part in its calls, without the caller.
func inviteCallPeople(tx *gorm.DB, a *conversationScope, call CommunicationCall, now time.Time) error {
	q := tx.Table("conversation_members AS cm").
		Joins("JOIN memberships m ON m.company_id=cm.company_id AND m.user_id=cm.user_id AND m.active=? AND m.role<>?", true, "viewer").
		Joins("JOIN users u ON u.id=cm.user_id AND u.suspended=?", false).
		Where("cm.company_id=? AND cm.conversation_id=? AND cm.active=? AND cm.user_id<>?", a.CompanyID, a.Conversation.ID, true, a.UserID)
	if a.Conversation.PostingPolicy == postingAnnouncement {
		q = q.Where("cm.role IN ?", []string{"owner", "moderator"})
	}
	var users []string
	if e := q.Order("cm.user_id").Pluck("cm.user_id", &users).Error; e != nil || len(users) == 0 {
		return e
	}
	rows := make([]CommunicationCallPerson, 0, len(users))
	for _, user := range users {
		rows = append(rows, CommunicationCallPerson{CallID: call.ID, UserID: user, CompanyID: a.CompanyID, Invited: true, CreatedAt: now})
	}
	return tx.Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(&rows, 200).Error
}

// markCallsRung records the first time a device of the person showed the
// calls. It only informs the caller, so a failure never fails the ring.
func (s *Server) markCallsRung(ctx context.Context, userID string, callIDs []string, now time.Time) {
	if len(callIDs) == 0 {
		return
	}
	if e := s.db.WithContext(ctx).Model(&CommunicationCallPerson{}).Where("user_id=? AND call_id IN ? AND rung_at IS NULL", userID, callIDs).Update("rung_at", now).Error; e != nil {
		slog.Warn("call ring was not recorded", "class", workerErrorClass(e, "database"))
	}
}

// otherPersonBusy: the other person of a direct chat is in a call of another
// room of this company. Calls of other companies are never told apart from
// "does not answer".
func otherPersonBusy(tx *gorm.DB, a *conversationScope, now time.Time) (bool, error) {
	if a.Conversation.Kind != "dm" {
		return false, nil
	}
	present, args := participantPresentSQL(now)
	var n int64
	e := tx.Table("communication_call_participants AS q").
		Joins("JOIN communication_calls c ON c.id=q.call_id AND c.state=? AND c.conversation_id<>?", "active", a.Conversation.ID).
		Joins("JOIN conversation_members cm ON cm.company_id=q.company_id AND cm.conversation_id=? AND cm.user_id=q.user_id AND cm.active=?", a.Conversation.ID, true).
		Where("q.company_id=? AND q.user_id<>?", a.CompanyID, a.UserID).
		Where(present, args...).Count(&n).Error
	return n > 0, e
}

// busyAnswerStands: the busy call is so new that the same retry key is the
// same request sent twice.
func busyAnswerStands(call CommunicationCall, now time.Time) bool {
	ended, e := time.Parse(time.RFC3339Nano, call.EndedAt)
	return e == nil && now.Sub(ended) < callBusyAnswer
}

// callKindChangeable: an ordinary voice call or huddle. A meeting, a stage
// and a voice room keep the kind they were set up with.
func callKindChangeable(call CommunicationCall, meeting bool) bool {
	return call.Kind == "audio" && !meeting && !call.Stage && call.Mode != callModeVoiceRoom
}

// ringingAsVoice: the call may still ring somewhere as the voice call it
// began as. A person who answers now must not send their picture unasked.
func ringingAsVoice(call CommunicationCall, now time.Time) bool {
	return call.KindChangedAt != nil && call.Mode == "" && callRingRemaining(call, now) > 0
}

func onlyMicrophone(sources []string) []string {
	if in(callSourceMicrophone, sources...) {
		return []string{callSourceMicrophone}
	}
	return []string{}
}

func withoutScreen(sources []string) []string {
	out := []string{}
	for _, source := range sources {
		if !in(source, callSourceScreenShare, callSourceScreenShareAudio) {
			out = append(out, source)
		}
	}
	return out
}

// queueCallRights tells the provider what the call's connected members may
// publish now (userID "": everyone). A device that connects later gets it
// through requeueCallPermission.
func queueCallRights(tx *gorm.DB, call CommunicationCall, userID string, screen bool, now time.Time) error {
	q := tx.Where("company_id=? AND call_id=? AND active=?", call.CompanyID, call.ID, true)
	if userID != "" {
		q = q.Where("user_id=?", userID)
	}
	var grants []CommunicationCallGrant
	if e := q.Order("id").Find(&grants).Error; e != nil {
		return e
	}
	for _, grant := range grants {
		sources, e := memberSourcesNow(tx, call, grant.UserID)
		if e != nil {
			return e
		}
		if !screen {
			sources = withoutScreen(sources)
		}
		if e := enqueueProviderOp(tx, call.CompanyID, call.ID, grant.Identity, providerOpUpdate, sources, now); e != nil {
			return e
		}
	}
	return nil
}

// memberSourcesNow is callGrantSources for another person of the call; a
// person without access to the room publishes nothing.
func memberSourcesNow(tx *gorm.DB, call CommunicationCall, userID string) ([]string, error) {
	scope, e := conversationAccess(tx, userID, call.CompanyID, call.ConversationID)
	var refused *apiError
	if errors.As(e, &refused) {
		return []string{}, nil
	}
	if e != nil {
		return nil, e
	}
	return callGrantSources(tx, scope, call, userID)
}

// restoreScreenRights gives the screen back to the people a take over took it
// from, once nobody presents: an app that never asks /present can share again.
// Only what they may publish anyway comes back.
func restoreScreenRights(tx *gorm.DB, call CommunicationCall, now time.Time) error {
	var narrowed []string
	if e := tx.Model(&ConnectMeetingProviderOp{}).Where("call_id=? AND operation=? AND sources<>'' AND sources NOT LIKE ?", call.ID, providerOpUpdate, "%"+callSourceScreenShare+"%").Pluck("identity", &narrowed).Error; e != nil || len(narrowed) == 0 {
		return e
	}
	var grants []CommunicationCallGrant
	if e := tx.Where("company_id=? AND call_id=? AND active=? AND identity IN ?", call.CompanyID, call.ID, true, narrowed).Order("id").Find(&grants).Error; e != nil {
		return e
	}
	for _, grant := range grants {
		sources, e := memberSourcesNow(tx, call, grant.UserID)
		if e != nil {
			return e
		}
		if !in(callSourceScreenShare, sources...) {
			continue
		}
		if e := enqueueProviderOp(tx, call.CompanyID, call.ID, grant.Identity, providerOpUpdate, sources, now); e != nil {
			return e
		}
	}
	return nil
}

// presenterLeft ends the presenting of a person who leaves a running call.
// moveParticipant calls it for every leave, so it does nothing else then.
func presenterLeft(tx *gorm.DB, callID, userID string, now time.Time) error {
	ended := tx.Model(&CommunicationCall{}).Where("id=? AND presenter_id=? AND state=?", callID, userID, "active").Updates(map[string]any{"presenter_id": "", "presenter_reservation": ""})
	if ended.Error != nil || ended.RowsAffected == 0 {
		return ended.Error
	}
	var call CommunicationCall
	if e := tx.First(&call, "id=?", callID).Error; e != nil {
		return e
	}
	return restoreScreenRights(tx, call, now)
}

// callPresenter is who presents now, or "". It ends by itself when the person
// leaves the call (the reservation) or may not present any more (a host
// stopped it).
func callPresenter(tx *gorm.DB, call CommunicationCall, now time.Time) (string, error) {
	if call.PresenterID == "" || !meetingCallLive(call) {
		return "", nil
	}
	var p CommunicationCallParticipant
	if e := tx.Where("call_id=? AND user_id=?", call.ID, call.PresenterID).Limit(1).Find(&p).Error; e != nil {
		return "", e
	}
	if p.UserID == "" || p.ReservationID != call.PresenterReservation || !participantPresent(p, now) {
		return "", nil
	}
	sources, e := memberSourcesNow(tx, call, p.UserID)
	if e != nil || !in(callSourceScreenShare, sources...) {
		return "", e
	}
	return p.UserID, nil
}

// callRequestView is the part of GET /calls/{call} this file adds, for a live
// call only:
//
//	can            what the viewer may ask for; an app shows no button without it
//	publish        what the viewer may publish now
//	presenterId    who presents ("" for nobody)
//	invited        people of an ordinary call who did not answer yet: invited,
//	               ringing (a device showed the call), then missed
//	unmuteRequest  who asked the viewer to turn the microphone on, and when
func callRequestView(tx *gorm.DB, a *conversationScope, call CommunicationCall, now time.Time) (map[string]any, error) {
	out := map[string]any{}
	if !meetingCallLive(call) {
		return out, nil
	}
	_, meeting, e := meetingCallBinding(tx, call.CompanyID, call.ID)
	if e != nil {
		return nil, e
	}
	sources, e := callGrantSources(tx, a, call, a.UserID)
	if e != nil {
		return nil, e
	}
	presenter, e := callPresenter(tx, call, now)
	if e != nil {
		return nil, e
	}
	video := callKindChangeable(call, meeting) && callPhase(call) != callPhaseRinging
	out["publish"] = map[string]any{"sources": sources}
	out["presenterId"] = presenter
	out["can"] = map[string]any{
		"video":     video,
		"present":   in(callSourceScreenShare, sources...) || (video && callMayShareScreen(a)),
		"askUnmute": !meeting && !call.Stage,
	}
	if meeting || call.Stage {
		return out, nil
	}
	var asked CommunicationCallPerson
	if e := tx.Where("call_id=? AND user_id=? AND unmute_asked_at>?", call.ID, a.UserID, now.Add(-callAskUnmuteShown)).Limit(1).Find(&asked).Error; e != nil {
		return nil, e
	}
	if asked.UserID != "" {
		out["unmuteRequest"] = map[string]any{"userId": asked.UnmuteAskedBy, "at": asked.UnmuteAskedAt}
	}
	if callSession(call) {
		return out, nil
	}
	var people []CommunicationCallPerson
	if e := tx.Where("call_id=? AND invited=?", call.ID, true).
		Where("user_id NOT IN (SELECT p.user_id FROM communication_call_participants p WHERE p.call_id=?)", call.ID).
		Order("user_id").Limit(callInvitedLimit).Find(&people).Error; e != nil {
		return nil, e
	}
	invited := make([]map[string]any, 0, len(people))
	for _, p := range people {
		state := participantInvited
		if callRingRemaining(call, now) <= 0 {
			state = participantMissed
		} else if p.RungAt != nil {
			state = participantRinging
		}
		invited = append(invited, map[string]any{"userId": p.UserID, "state": state, "rungAt": p.RungAt})
	}
	out["invited"] = invited
	return out, nil
}

// callAsker is the person who asks something of a running call they are in.
type callAsker struct {
	tx      *gorm.DB
	a       *conversationScope
	call    CommunicationCall
	p       CommunicationCallParticipant
	meeting bool
	now     time.Time
}

// askCall runs one request of a person in a call, in one transaction under
// the room lock: a stranger to the room gets 404, a viewer 403, an ended call
// 410, and a person who is not in the call on this session's device 409.
func (s *Server) askCall(w http.ResponseWriter, r *http.Request, input any, valid func() error, fn func(*callAsker) error) (callAsker, error) {
	var asker callAsker
	if e := s.requireCalls(r); e != nil {
		return asker, e
	}
	call, e := s.callScope(r)
	if e != nil {
		return asker, e
	}
	if e := decode(w, r, input); e != nil {
		return asker, e
	}
	if e := valid(); e != nil {
		return asker, e
	}
	release, e := s.enterCallRoom(w, r, call.CompanyID, call.ConversationID, false)
	if e != nil {
		return asker, e
	}
	defer release()
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		asker = callAsker{tx: tx, a: a, now: time.Now().UTC()}
		if e := lockCommunicationRow(tx, "UPDATE").First(&asker.call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil {
			return missing()
		}
		if !meetingCallLive(asker.call) {
			return callEnded()
		}
		if e := tx.Where("call_id=? AND user_id=?", call.ID, a.UserID).Limit(1).Find(&asker.p).Error; e != nil {
			return e
		}
		if asker.p.UserID == "" || asker.p.ReservationEpoch != a.Epoch || !participantPresent(asker.p, asker.now) {
			return notInCall()
		}
		if _, e := callDevice(tx, a, asker.p.DeviceID); e != nil {
			return notInCall()
		}
		if allowed, e := meetingCallMediaAllowed(tx, a, asker.call); e != nil {
			return e
		} else if !allowed {
			return denied()
		}
		var e error
		if _, asker.meeting, e = meetingCallBinding(tx, a.CompanyID, call.ID); e != nil {
			return e
		}
		return fn(&asker)
	})
	return asker, e
}

// changed tells the room that the call must be read again.
func (x *callAsker) changed() error {
	return appendCommunicationEventWithCall(x.tx, x.a, eventCallStateChanged, "", 0, x.call.ID)
}

func (x *callAsker) audit(action string, before, after map[string]any) error {
	return connectAudit(x.tx, x.a.CompanyID, x.a.UserID, "call:"+x.call.ID, action, before, after)
}

// toVideo turns a voice call into a video call for everyone in it. Version
// stays: it is what an older app sends to end the call.
func (x *callAsker) toVideo() error {
	if x.call.Kind == "video" {
		return nil
	}
	if !callKindChangeable(x.call, x.meeting) {
		return callKindFixed()
	}
	if callPhase(x.call) == callPhaseRinging {
		return callNotAnswered()
	}
	x.call.Kind, x.call.KindChangedAt = "video", &x.now
	x.call.LifecycleVersion++
	if e := x.tx.Model(&CommunicationCall{}).Where("id=?", x.call.ID).Updates(map[string]any{
		"kind": x.call.Kind, "kind_changed_at": x.now, "lifecycle_version": x.call.LifecycleVersion,
	}).Error; e != nil {
		return e
	}
	if e := queueCallRights(x.tx, x.call, "", true, x.now); e != nil {
		return e
	}
	if e := x.audit("connect_call_video_enabled", map[string]any{"kind": "audio"}, map[string]any{"kind": "video"}); e != nil {
		return e
	}
	return x.changed()
}

// changeCallKind is POST /calls/{call}/kind {"kind":"video"}. A video call
// answers 200 without a change.
func (s *Server) changeCallKind(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Kind string `json:"kind"`
	}
	var sources []string
	x, e := s.askCall(w, r, &input, func() error {
		if input.Kind != "video" {
			return invalid("A call can only change to video.")
		}
		return nil
	}, func(x *callAsker) error {
		if e := x.toVideo(); e != nil {
			return e
		}
		var e error
		sources, e = callGrantSources(x.tx, x.a, x.call, x.a.UserID)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"call": x.call, "publish": map[string]any{"sources": sources}})
}

// askUnmute is POST /calls/{call}/ask-unmute {"userId":...}. It only asks.
// The question reaches the person's own devices (a personal event) and is
// read from GET /calls/{call} for callAskUnmuteShown.
func (s *Server) askUnmute(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		UserID string `json:"userId"`
	}
	_, e := s.askCall(w, r, &input, func() error {
		if !clean(input.UserID, 80) {
			return invalid("Name the person to ask.")
		}
		return nil
	}, func(x *callAsker) error {
		if input.UserID == x.a.UserID {
			return invalid("You can turn on your own microphone.")
		}
		if x.meeting || x.call.Stage {
			// A meeting has request_unmute, a stage its invitations.
			return &apiError{409, "ask_unmute_unavailable", "Ask through the people list of this meeting.", nil}
		}
		var target CommunicationCallParticipant
		if e := x.tx.Where("call_id=? AND user_id=?", x.call.ID, input.UserID).Limit(1).Find(&target).Error; e != nil {
			return e
		}
		if target.UserID == "" || !participantPresent(target, x.now) {
			return &apiError{409, "person_not_in_call", "This person is not in the call.", nil}
		}
		var person CommunicationCallPerson
		if e := x.tx.Where("call_id=? AND user_id=?", x.call.ID, input.UserID).Limit(1).Find(&person).Error; e != nil {
			return e
		}
		if person.UnmuteAskedAt != nil && x.now.Sub(*person.UnmuteAskedAt) < callAskUnmuteEvery {
			w.Header().Set("Retry-After", "10")
			return &apiError{429, "unmute_asked", "This person was asked a moment ago. Wait a few seconds.", nil}
		}
		if e := x.tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "call_id"}, {Name: "user_id"}},
			DoUpdates: clause.Assignments(map[string]any{"unmute_asked_by": x.a.UserID, "unmute_asked_at": x.now}),
		}).Create(&CommunicationCallPerson{CallID: x.call.ID, UserID: input.UserID, CompanyID: x.a.CompanyID, UnmuteAskedBy: x.a.UserID, UnmuteAskedAt: &x.now, CreatedAt: x.now}).Error; e != nil {
			return e
		}
		return appendCommunicationEventFor(x.tx, x.a, eventCallInvitationChanged, x.call.ID, input.UserID)
	})
	if e != nil {
		return e
	}
	return ok(w, "")
}

// presentInCall is POST /calls/{call}/present. "start" makes the caller the
// presenter, before their screen is shown; in a voice call it turns video on
// first. While someone else presents it answers 409 already_presenting,
// unless replaces names that person: then their screen stops at the provider
// and the caller presents. "stop" ends the caller's own presenting.
//
// An app that does not know this route shares its screen as before, without
// being the presenter.
func (s *Server) presentInCall(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Action   string `json:"action"`
		Replaces string `json:"replaces"`
	}
	presenter := ""
	x, e := s.askCall(w, r, &input, func() error {
		if !in(input.Action, "start", "stop") || len(input.Replaces) > 80 {
			return invalid("Start or stop presenting.")
		}
		return nil
	}, func(x *callAsker) error {
		current, e := callPresenter(x.tx, x.call, x.now)
		if e != nil {
			return e
		}
		presenter = current
		if input.Action == "stop" {
			if current != x.a.UserID {
				return nil
			}
			presenter = ""
			if e := restoreScreenRights(x.tx, x.call, x.now); e != nil {
				return e
			}
			return x.setPresenter(current, "", "")
		}
		if current == x.a.UserID {
			return nil
		}
		if current != "" && current != input.Replaces {
			return alreadyPresenting()
		}
		if x.call.Kind != "video" {
			if !callMayShareScreen(x.a) {
				return denied()
			}
			if e := x.toVideo(); e != nil {
				return e
			}
		}
		sources, e := callGrantSources(x.tx, x.a, x.call, x.a.UserID)
		if e != nil {
			return e
		}
		if !in(callSourceScreenShare, sources...) {
			return denied()
		}
		if current != "" {
			if e := queueCallRights(x.tx, x.call, current, false, x.now); e != nil {
				return e
			}
		}
		// A person who was replaced earlier gets the right back here.
		if e := queueCallRights(x.tx, x.call, x.a.UserID, true, x.now); e != nil {
			return e
		}
		presenter = x.a.UserID
		return x.setPresenter(current, x.a.UserID, x.p.ReservationID)
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"call": x.call, "presenterId": presenter})
}

func (x *callAsker) setPresenter(from, to, reservation string) error {
	x.call.PresenterID, x.call.PresenterReservation = to, reservation
	if e := x.tx.Model(&CommunicationCall{}).Where("id=?", x.call.ID).Updates(map[string]any{"presenter_id": to, "presenter_reservation": reservation}).Error; e != nil {
		return e
	}
	if e := x.audit("connect_call_presenter_changed", map[string]any{"presenterId": from}, map[string]any{"presenterId": to}); e != nil {
		return e
	}
	return x.changed()
}
