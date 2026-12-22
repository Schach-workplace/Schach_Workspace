package platform

import (
	"net/http"
	"strings"
	"time"

	"gorm.io/gorm"
)

// Huddles and persistent voice rooms (Connect 2.0 T034).
//
// A session is a T028 call with a mode: "huddle" (ad hoc, in a text channel,
// group or DM) or "voice_room" (one on-demand RTC generation of a persistent
// voice room definition attached to a channel). Sessions reuse the T028 call,
// grant, reservation, report, expiry and LiveKit token path unchanged; what
// differs is listed here:
//
//   - A session rings nobody. It has no call_started event, so there is no
//     invitation, incoming-call row, push, notification-center row or missed
//     call. Joining and leaving append call_session_changed (room audience,
//     control only), which wakes the roster and the occupied badge.
//   - A session starts in phase "connecting" and is never swept as missed
//     (RunMissedCalls skips sessions). It ends when nobody is present: at once
//     after the last explicit leave (settleCallPhase), and after the T028
//     grace through RunCallParticipantExpiry when the last device dropped,
//     never connected or lost access (grant revocation releases it).
//   - At most one session is active per room. The first joiner creates it
//     (POST .../huddle) under the room row lock; later joiners get the same
//     call, then use the ordinary /answer and /token.
//   - Only room owners and moderators end a session for everyone.
//   - A voice room definition persists across sessions: each session
//     allocates the next generation. Archiving or deleting the definition
//     ends its active session (finishCall: grants end, provider room deleted).
//     Its notes live in the thread of the channel message created with it.
const (
	callModeHuddle    = "huddle"
	callModeVoiceRoom = "voice_room"

	voiceRoomOpen     = "open"
	voiceRoomArchived = "archived"
	voiceRoomDeleted  = "deleted"
)

// CommunicationVoiceRoom is a persistent voice room definition (migration 85).
// It grants nothing: every read and join is authorized against its channel.
type CommunicationVoiceRoom struct {
	ID             string    `json:"id" gorm:"primaryKey;size:80"`
	CompanyID      string    `json:"-" gorm:"size:80;not null"`
	ConversationID string    `json:"conversationId" gorm:"size:80;not null"`
	Name           string    `json:"name" gorm:"size:80;not null"`
	Kind           string    `json:"kind" gorm:"size:20;not null;default:audio"`
	State          string    `json:"state" gorm:"size:20;not null;default:open"`
	ThreadRootID   string    `json:"threadRootId" gorm:"size:80;not null;default:''"`
	Generation     int64     `json:"generation" gorm:"not null;default:0"`
	Version        int64     `json:"version" gorm:"not null;default:1"`
	CreatedBy      string    `json:"createdBy" gorm:"size:80;not null"`
	CreatedAt      time.Time `json:"createdAt" gorm:"not null"`
	UpdatedAt      time.Time `json:"updatedAt" gorm:"not null"`
	// T043 (migration 95): a stage has an audience of at most AudienceCap
	// listeners (see call_stage.go). Omitted for a plain voice room.
	Stage       bool `json:"stage,omitempty" gorm:"not null;default:false"`
	AudienceCap int  `json:"audienceCap,omitempty" gorm:"not null;default:0"`
}

func voiceRoomClosed() error {
	return &apiError{410, "voice_room_closed", "This voice room is archived.", nil}
}
func voiceRoomArchivedError() error {
	return &apiError{409, "voice_room_archived", "Restore this voice room before changing it.", nil}
}
func voiceRoomExists() error {
	return &apiError{409, "voice_room_exists", "This channel already has a voice room.", nil}
}

// callSession reports whether the call is a huddle or voice room session.
func callSession(call CommunicationCall) bool { return call.Mode != "" }

// sessionsVisible: the reader may see the room's sessions, roster and voice
// room. Like the call history (listCalls), a channel that shows history only
// from the join shows nothing to a non-member.
func sessionsVisible(a *conversationScope) bool {
	return a.Joined || a.Conversation.fullPublic()
}

// canManageVoiceRoom: owners and moderators of a channel that still accepts
// contributions (not archived, not a viewer).
func canManageVoiceRoom(a *conversationScope) bool {
	return a.Conversation.Kind == "channel" && a.canManage() && a.canParticipate()
}

// activeSession is the room's active session, or nil. Callers that start or
// end a session hold the room row lock and pass "UPDATE".
func activeSession(tx *gorm.DB, a *conversationScope, lock string) (*CommunicationCall, error) {
	var rows []CommunicationCall
	if e := lockCommunicationRow(tx, lock).Where("company_id=? AND conversation_id=? AND state=? AND mode<>?", a.CompanyID, a.Conversation.ID, "active", "").
		Order("created_at DESC,id").Limit(1).Find(&rows).Error; e != nil {
		return nil, e
	}
	if len(rows) == 0 {
		return nil, nil
	}
	return &rows[0], nil
}

// currentVoiceRoom is the channel's definition that is not deleted, or nil.
func currentVoiceRoom(tx *gorm.DB, a *conversationScope, lock string) (*CommunicationVoiceRoom, error) {
	var rows []CommunicationVoiceRoom
	if e := lockCommunicationRow(tx, lock).Where("company_id=? AND conversation_id=? AND state<>?", a.CompanyID, a.Conversation.ID, voiceRoomDeleted).
		Order("created_at,id").Limit(1).Find(&rows).Error; e != nil {
		return nil, e
	}
	if len(rows) == 0 {
		return nil, nil
	}
	return &rows[0], nil
}

// sessionView is the roster and occupied badge of one session: only people
// present now (T028 presence: media, or joining or reconnecting inside the
// grace), never device ids of others.
func sessionView(tx *gorm.DB, a *conversationScope, call CommunicationCall, now time.Time) (map[string]any, error) {
	var rows []CommunicationCallParticipant
	if e := tx.Where("call_id=?", call.ID).Order("created_at,user_id").Find(&rows).Error; e != nil {
		return nil, e
	}
	var stage stageView
	if call.Stage {
		// T043: the roster names the speakers and the reader; occupied
		// still counts everyone.
		var e error
		if stage, e = loadStageView(tx, a, call, now); e != nil {
			return nil, e
		}
		rows = stageRoster(rows, stage, a.UserID)
	}
	roster := []map[string]any{}
	joined := false
	for _, p := range rows {
		if !participantPresent(p, now) {
			continue
		}
		roster = append(roster, map[string]any{"userId": p.UserID, "state": p.State, "since": p.ReservedAt})
		if p.UserID == a.UserID {
			joined = true
		}
	}
	if call.Phase == "" {
		call.Phase = callPhase(call)
	}
	if call.Stage {
		return map[string]any{"call": call, "roster": roster, "occupied": stage.Audience + int64(len(stage.Speakers)), "joined": joined, "audience": stage.Audience}, nil
	}
	return map[string]any{"call": call, "roster": roster, "occupied": len(roster), "joined": joined}, nil
}

// settleSession ends a session nobody is present in (T028 presence). A
// session nobody ever reserved is kept for the connect window after it was
// created, so the starter's answer can follow its creation. It reports
// whether the session ended.
func settleSession(tx *gorm.DB, scope *conversationScope, call *CommunicationCall, source string, now time.Time) (bool, error) {
	if !callSession(*call) || call.State != "active" || callPhaseTerminal(callPhase(*call)) {
		return false, nil
	}
	var rows []CommunicationCallParticipant
	if e := tx.Where("call_id=?", call.ID).Find(&rows).Error; e != nil {
		return false, e
	}
	reserved := false
	for _, p := range rows {
		if participantPresent(p, now) {
			return false, nil
		}
		if p.DeviceID != "" {
			reserved = true
		}
	}
	reason := "last_leave"
	if !reserved {
		created, e := time.Parse(time.RFC3339Nano, call.CreatedAt)
		if e == nil && now.Sub(created) < callConnectWindow {
			return false, nil
		}
		reason = "empty_after_grace"
	}
	return finishCall(tx, scope, call, callPhaseEnded, reason, source, now)
}

// postRoomMessage posts a plain text message as the actor (the voice room's
// notes thread root, or a huddle's optional thread message). It follows
// sendMessage's sequence, T022 thread and event rules. clientID makes it
// idempotent.
func postRoomMessage(tx *gorm.DB, a *conversationScope, clientID, body string) (Message, error) {
	var old Message
	e := tx.Where("company_id=? AND conversation_id=? AND sender_id=? AND client_message_id=?", a.CompanyID, a.Conversation.ID, a.UserID, clientID).First(&old).Error
	if e == nil {
		return old, nil
	}
	if e != gorm.ErrRecordNotFound {
		return old, e
	}
	input := SendMessageInput{ClientMessageID: clientID, Body: body, MentionIDs: []string{}, MediaIDs: []string{}}
	now := nowString()
	m := Message{MentionIDs: []string{}, MediaIDs: []string{}, ID: newID("msg"), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, SenderID: a.UserID,
		ClientMessageID: clientID, RequestHash: payloadHash(input), Body: body, Sequence: a.Conversation.NextSequence + 1, Revision: 1, CreatedAt: now, UpdatedAt: now}
	if e := tx.Create(&m).Error; e != nil {
		return m, e
	}
	if e := tx.Create(&MessageRevision{CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, MessageID: m.ID, Revision: 1, Body: m.Body, Format: m.Format, CreatedAt: m.CreatedAt}).Error; e != nil {
		return m, e
	}
	a.Conversation.NextSequence = m.Sequence
	// T022: a new root (no parent), as in sendMessage: in a forum room it
	// becomes a topic with its thread summary, in the same commit.
	if e := recordThreadMessage(tx, a, m, nil); e != nil {
		return m, e
	}
	return m, appendCommunicationEvent(tx, a, eventMessageCreated, m.ID, m.Sequence)
}

// appendCallEvent appends a call event kind with its audience: person-scoped
// kinds reach only the actor, every other kind the room.
func appendCallEvent(tx *gorm.DB, a *conversationScope, kind, callID string) error {
	if in(kind, communicationPersonalEventKinds...) {
		return appendCommunicationEventFor(tx, a, kind, callID, a.UserID)
	}
	return appendCommunicationEventWithCall(tx, a, kind, "", 0, callID)
}

func (s *Server) callSessionRoutes() {
	s.route("GET /api/companies/{cid}/conversations/{id}/huddle", s.getHuddle)
	s.route("POST /api/companies/{cid}/conversations/{id}/huddle", s.startHuddle)
	s.route("POST /api/companies/{cid}/conversations/{id}/voice-room", s.createVoiceRoom)
	s.route("PATCH /api/companies/{cid}/conversations/{id}/voice-room", s.patchVoiceRoom)
	s.route("DELETE /api/companies/{cid}/conversations/{id}/voice-room", s.deleteVoiceRoom)
	s.stageRoutes()
}

// getHuddle returns the room's voice room definition and active session
// (roster and occupied count) to a person who can read the room.
func (s *Server) getHuddle(w http.ResponseWriter, r *http.Request) error {
	out := map[string]any{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !sessionsVisible(a) {
			return missing()
		}
		room, e := currentVoiceRoom(tx, a, "")
		if e != nil {
			return e
		}
		call, e := activeSession(tx, a, "")
		if e != nil {
			return e
		}
		out["voiceRoom"], out["session"] = nil, nil
		if room != nil {
			out["voiceRoom"] = room
		}
		if call != nil {
			view, e := sessionView(tx, a, *call, time.Now().UTC())
			if e != nil {
				return e
			}
			out["session"] = view
		}
		out["canJoin"] = s.callsConfigured() && a.can(roomCall) && (room == nil || room.State == voiceRoomOpen || call != nil) &&
			// T043: a moderator starts a stage; others join it.
			(call != nil || room == nil || !room.Stage || a.canManage())
		out["canManage"] = canManageVoiceRoom(a)
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// startHuddle returns the room's active session, creating it for the first
// joiner. The caller then answers and joins it with the T028 /answer and
// /token of the returned call. Nobody is rung.
func (s *Server) startHuddle(w http.ResponseWriter, r *http.Request) error {
	if !s.callsConfigured() {
		return &apiError{503, "calls_unconfigured", "Calling is not configured.", nil}
	}
	var input struct {
		Kind        string `json:"kind"`
		StartThread bool   `json:"startThread"`
		// T043: the client knows stages (see callToken).
		Stage bool `json:"stage"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.Kind == "" {
		input.Kind = "audio"
	}
	if !in(input.Kind, "audio", "video") {
		return invalid("Choose an audio or video huddle.")
	}
	release, e := s.enterCallRoom(w, r, r.PathValue("cid"), r.PathValue("id"), input.Stage)
	if e != nil {
		return e
	}
	defer release()
	var call CommunicationCall
	var room *CommunicationVoiceRoom
	created := false
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !sessionsVisible(a) {
			return missing()
		}
		if !a.can(roomCall) {
			return denied()
		}
		var e error
		if room, e = currentVoiceRoom(tx, a, "UPDATE"); e != nil {
			return e
		}
		existing, e := activeSession(tx, a, "UPDATE")
		if e != nil {
			return e
		}
		if !input.Stage && (existing != nil && existing.Stage || existing == nil && room != nil && room.Stage) {
			return stageClientUnsupported()
		}
		if existing != nil {
			call = *existing
			return nil
		}
		if room != nil && room.State != voiceRoomOpen {
			return voiceRoomClosed()
		}
		if room != nil && room.Stage && !a.canManage() {
			return stageNotStarted()
		}
		now := time.Now().UTC()
		id := newID("call")
		call = CommunicationCall{ID: id, CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, CreatedBy: a.UserID, RetryKey: "session:" + id, Kind: input.Kind,
			Room: newID("room"), State: "active", Version: 1, CreatedAt: now.Format(time.RFC3339Nano), Phase: callPhaseConnecting, LifecycleVersion: 1, Mode: callModeHuddle}
		if room != nil {
			room.Generation++
			room.UpdatedAt = now
			if e := tx.Model(&CommunicationVoiceRoom{}).Where("id=?", room.ID).UpdateColumns(map[string]any{"generation": room.Generation, "updated_at": now}).Error; e != nil {
				return e
			}
			call.Mode, call.VoiceRoomID, call.SessionGeneration, call.Kind = callModeVoiceRoom, room.ID, room.Generation, room.Kind
			call.Stage = room.Stage
		} else if input.StartThread && a.canPost() {
			m, e := postRoomMessage(tx, a, "huddle:"+id, "Started a huddle.")
			if e != nil {
				return e
			}
			call.ThreadRootID = m.ID
			if e := markNotice(tx, a.CompanyID, m.ID, noticeHuddle); e != nil {
				return e
			}
		}
		if e := tx.Create(&call).Error; e != nil {
			return e
		}
		created = true
		if e := connectAudit(tx, a.CompanyID, a.UserID, "call:"+call.ID, "connect_huddle_started", nil, map[string]any{"mode": call.Mode, "voiceRoomId": call.VoiceRoomID, "generation": call.SessionGeneration, "kind": call.Kind, "stage": call.Stage}); e != nil {
			return e
		}
		return appendCallEvent(tx, a, eventCallSessionChanged, call.ID)
	})
	if e != nil {
		return e
	}
	out := map[string]any{"call": call, "created": created, "voiceRoom": nil}
	if room != nil {
		out["voiceRoom"] = room
	}
	return respond(w, 200, out)
}

func (s *Server) createVoiceRoom(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Name string `json:"name"`
		Kind string `json:"kind"`
		// T043
		Stage       bool `json:"stage"`
		AudienceCap *int `json:"audienceCap"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.Kind == "" {
		input.Kind = "audio"
	}
	name := strings.TrimSpace(input.Name)
	if !validLine(input.Name, 80, false) || !in(input.Kind, "audio", "video") {
		return invalid("Name the voice room (up to 80 characters) and choose audio or video.")
	}
	audienceCap := 0
	if input.Stage {
		audienceCap = defaultStageAudienceCap
	}
	if input.AudienceCap != nil {
		audienceCap = *input.AudienceCap
		if !input.Stage || !validAudienceCap(audienceCap) {
			return audienceCapInvalid()
		}
	}
	var room CommunicationVoiceRoom
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !canManageVoiceRoom(a) {
			return denied()
		}
		existing, e := currentVoiceRoom(tx, a, "UPDATE")
		if e != nil {
			return e
		}
		if existing != nil {
			return voiceRoomExists()
		}
		now := time.Now().UTC()
		room = CommunicationVoiceRoom{ID: newID("vroom"), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, Name: name, Kind: input.Kind, State: voiceRoomOpen,
			Version: 1, CreatedBy: a.UserID, CreatedAt: now, UpdatedAt: now, Stage: input.Stage, AudienceCap: audienceCap}
		// The room's notes thread: a channel message that outlives every
		// session (and the definition).
		if a.canPost() {
			m, e := postRoomMessage(tx, a, "voice-room:"+room.ID, "Voice room \""+name+"\": notes and links for this room go in this thread.")
			if e != nil {
				return e
			}
			room.ThreadRootID = m.ID
			if e := markNotice(tx, a.CompanyID, m.ID, noticeVoiceRoom); e != nil {
				return e
			}
		}
		if e := tx.Create(&room).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "voice_room:"+room.ID, "connect_voice_room_created", nil, map[string]any{"name": room.Name, "kind": room.Kind, "conversationId": room.ConversationID, "threadRootId": room.ThreadRootID, "stage": room.Stage, "audienceCap": room.AudienceCap}); e != nil {
			return e
		}
		return appendCallEvent(tx, a, eventCallSessionChanged, "")
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"voiceRoom": room})
}

// endVoiceRoomSession ends the definition's active session for everyone
// (archive, delete). finishCall deactivates every grant and queues the
// provider room deletion in this commit.
func endVoiceRoomSession(tx *gorm.DB, a *conversationScope, room CommunicationVoiceRoom, now time.Time) (string, error) {
	var calls []CommunicationCall
	if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND voice_room_id=? AND state=?", a.CompanyID, room.ID, "active").Order("id").Find(&calls).Error; e != nil {
		return "", e
	}
	ended := ""
	for i := range calls {
		before := callPhase(calls[i])
		done, e := finishCall(tx, a, &calls[i], callPhaseEnded, "voice_room_closed", "server", now)
		if e != nil {
			return "", e
		}
		if done {
			ended = calls[i].ID
			if e := connectAudit(tx, a.CompanyID, a.UserID, "call:"+calls[i].ID, "connect_call_ended", map[string]any{"phase": before}, map[string]any{"phase": callPhaseEnded, "reason": "voice_room_closed"}); e != nil {
				return "", e
			}
		}
	}
	return ended, nil
}

func (s *Server) patchVoiceRoom(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedRoomID  string  `json:"expectedRoomId"`
		ExpectedVersion int64   `json:"expectedVersion"`
		Name            *string `json:"name"`
		Archived        *bool   `json:"archived"`
		// T043
		Stage       *bool `json:"stage"`
		AudienceCap *int  `json:"audienceCap"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.Name != nil && !validLine(*input.Name, 80, false) {
		return invalid("Name the voice room (up to 80 characters).")
	}
	if input.AudienceCap != nil && !validAudienceCap(*input.AudienceCap) {
		return audienceCapInvalid()
	}
	var room *CommunicationVoiceRoom
	ended := ""
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !canManageVoiceRoom(a) {
			return denied()
		}
		var e error
		if room, e = currentVoiceRoom(tx, a, "UPDATE"); e != nil {
			return e
		}
		if room == nil {
			return missing()
		}
		if room.Version != input.ExpectedVersion || (input.ExpectedRoomID != "" && room.ID != input.ExpectedRoomID) {
			return conflict()
		}
		before := map[string]any{"name": room.Name, "state": room.State, "stage": room.Stage, "audienceCap": room.AudienceCap}
		now := time.Now().UTC()
		oldStage, oldCap := room.Stage, room.AudienceCap
		if e := changeStageSettings(tx, a, room, input.Stage, input.AudienceCap); e != nil {
			return e
		}
		stageChanged := room.Stage != oldStage || room.AudienceCap != oldCap
		action := "connect_voice_room_updated"
		name := room.Name
		if input.Name != nil {
			name = strings.TrimSpace(*input.Name)
		}
		restore := input.Archived != nil && !*input.Archived && room.State == voiceRoomArchived
		// An archived voice room is read-only: the only change it accepts is
		// being restored (a rename may come with the restore).
		if room.State == voiceRoomArchived && !restore && (name != room.Name || stageChanged) {
			return voiceRoomArchivedError()
		}
		archive := input.Archived != nil && *input.Archived && room.State == voiceRoomOpen
		// A request that changes nothing writes nothing: no version bump, no
		// audit row, no event.
		if name == room.Name && !restore && !archive && !stageChanged {
			return nil
		}
		room.Name = name
		if input.Archived != nil {
			switch {
			case *input.Archived && room.State == voiceRoomOpen:
				room.State, action = voiceRoomArchived, "connect_voice_room_archived"
				if ended, e = endVoiceRoomSession(tx, a, *room, now); e != nil {
					return e
				}
				if e := closeWebinarLocked(tx, a, now); e != nil {
					return e
				}
			case !*input.Archived && room.State == voiceRoomArchived:
				room.State, action = voiceRoomOpen, "connect_voice_room_restored"
			}
		}
		room.Version++
		room.UpdatedAt = now
		if e := tx.Model(&CommunicationVoiceRoom{}).Where("id=?", room.ID).UpdateColumns(map[string]any{"name": room.Name, "state": room.State, "version": room.Version, "updated_at": now, "stage": room.Stage, "audience_cap": room.AudienceCap}).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "voice_room:"+room.ID, action, before, map[string]any{"name": room.Name, "state": room.State, "endedCallId": ended, "stage": room.Stage, "audienceCap": room.AudienceCap}); e != nil {
			return e
		}
		return appendCallEvent(tx, a, eventCallSessionChanged, ended)
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"voiceRoom": room, "endedCallId": ended})
}

func (s *Server) deleteVoiceRoom(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedRoomID  string `json:"expectedRoomId"`
		ExpectedVersion int64  `json:"expectedVersion"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	ended := ""
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !canManageVoiceRoom(a) {
			return denied()
		}
		room, e := currentVoiceRoom(tx, a, "UPDATE")
		if e != nil {
			return e
		}
		if room == nil {
			return missing()
		}
		if room.Version != input.ExpectedVersion || (input.ExpectedRoomID != "" && room.ID != input.ExpectedRoomID) {
			return conflict()
		}
		now := time.Now().UTC()
		if ended, e = endVoiceRoomSession(tx, a, *room, now); e != nil {
			return e
		}
		if e := closeWebinarLocked(tx, a, now); e != nil {
			return e
		}
		if e := tx.Model(&CommunicationVoiceRoom{}).Where("id=?", room.ID).UpdateColumns(map[string]any{"state": voiceRoomDeleted, "version": room.Version + 1, "updated_at": now}).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "voice_room:"+room.ID, "connect_voice_room_deleted", map[string]any{"name": room.Name, "state": room.State}, map[string]any{"state": voiceRoomDeleted, "endedCallId": ended}); e != nil {
			return e
		}
		return appendCallEvent(tx, a, eventCallSessionChanged, ended)
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"deleted": true, "endedCallId": ended})
}
