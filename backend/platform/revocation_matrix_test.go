package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T018.01: the revocation matrix. Each row applies one transition to an
// actor that holds every kind of credential and live subscription the
// platform issues (session cookie, v2 socket, v1 room stream, signed replay
// cursor, call grant, push registration, device), then probes every surface.
// A surface is "allow" when it still returns the private content or accepts
// the write, and "deny" otherwise. Every deny of a live surface also records
// how long after the committed transition it took effect.
//
// Guest principals have their own rows: meeting guests (T037) in
// TestRevocationMatrixGuest below, external channel guests (T052) in
// TestRevocationMatrixExternal (connect_external_matrix_test.go).

// matrixLiveKit is a fake LiveKit RoomService that records every provider
// operation with its arrival time. Real LiveKit eviction is lab-only.
type matrixLiveKit struct {
	server *httptest.Server
	mu     sync.Mutex
	ops    []matrixProviderCall
	// occupied makes ListParticipants report one participant, so the
	// occupancy worker never ends the call during a timing run.
	occupied atomic.Bool
	// fail answers every operation with a 500 that echoes the request's
	// bearer token (the redaction test checks it goes nowhere).
	fail    atomic.Bool
	bearers []string
	// transports counts proxied call-transport requests (/rtc). The fake
	// answers them with a body cut short, so the reverse proxy reaches its
	// own error logging (the redaction test checks that path).
	transports atomic.Int64
	// only, when set, makes ListParticipants report exactly these
	// identities (for example only meeting guests: "guest.*").
	only atomic.Pointer[[]string]
}

// listOnly makes the provider room report exactly these participants.
func (f *matrixLiveKit) listOnly(identities ...string) { f.only.Store(&identities) }

type matrixProviderCall struct {
	op, room, identity string
	at                 time.Time
}

func newMatrixLiveKit(t *testing.T) *matrixLiveKit {
	t.Helper()
	f := &matrixLiveKit{}
	f.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/rtc" {
			f.transports.Add(1)
			w.Header().Set("Content-Length", "4096")
			w.WriteHeader(200)
			_, _ = w.Write([]byte("partial"))
			if flusher, ok := w.(http.Flusher); ok {
				flusher.Flush()
			}
			if conn, _, e := http.NewResponseController(w).Hijack(); e == nil {
				_ = conn.Close()
			}
			return
		}
		op := strings.TrimPrefix(r.URL.Path, "/twirp/livekit.RoomService/")
		if op == r.URL.Path || !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
			http.Error(w, "unexpected provider call", 400)
			return
		}
		body := map[string]string{}
		_ = json.NewDecoder(r.Body).Decode(&body)
		f.mu.Lock()
		f.bearers = append(f.bearers, strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
		f.mu.Unlock()
		if f.fail.Load() {
			http.Error(w, "provider refused "+r.Header.Get("Authorization"), 500)
			return
		}
		f.mu.Lock()
		f.ops = append(f.ops, matrixProviderCall{op: op, room: body["room"], identity: body["identity"], at: time.Now()})
		f.mu.Unlock()
		if op == "ListParticipants" {
			if only := f.only.Load(); only != nil {
				listed := []map[string]string{}
				for _, identity := range *only {
					listed = append(listed, map[string]string{"identity": identity})
				}
				_ = json.NewEncoder(w).Encode(map[string]any{"participants": listed})
				return
			}
			if f.occupied.Load() {
				_, _ = w.Write([]byte(`{"participants":[{"identity":"present"}]}`))
				return
			}
			_, _ = w.Write([]byte(`{"participants":[]}`))
			return
		}
		_, _ = w.Write([]byte(`{}`))
	}))
	t.Cleanup(f.server.Close)
	return f
}

// T039 helpers.
func (f *matrixFixture) moderationPath() string {
	return "/api/companies/" + f.cid + "/meetings/" + f.meeting + "/occurrences/" + f.meetingOccurrence + "/moderation"
}

func meOfMatrix(b map[string]any) map[string]any {
	if m, ok := b["moderation"].(map[string]any); ok {
		if me, ok := m["me"].(map[string]any); ok {
			return me
		}
	}
	return map[string]any{}
}

// matrixNewMembership lists the transitions after which the actor holds a
// new room membership (a new epoch): a co-host role granted under the old
// one is gone (T039). Observed: removal and re-add, and the three rejoins.
var matrixNewMembership = map[string]bool{
	"room_epoch":       true,
	"invite_rejoin":    true,
	"public_rejoin":    true,
	"from_join_rejoin": true,
}

// removedAt reports when the provider first received RemoveParticipant for identity.
func (f *matrixLiveKit) removedAt(identity string) (time.Time, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, op := range f.ops {
		if op.op == "RemoveParticipant" && op.identity == identity {
			return op.at, true
		}
	}
	return time.Time{}, false
}

// matrixPush records the events the provider was asked to push, per device.
type matrixPush struct {
	mu   sync.Mutex
	sent map[string][]PushHint
}

func (p *matrixPush) Send(_ context.Context, d CommunicationDevice, hint PushHint) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.sent == nil {
		p.sent = map[string][]PushHint{}
	}
	p.sent[d.ID] = append(p.sent[d.ID], hint)
	return nil
}

func (p *matrixPush) hints(device string) []PushHint {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]PushHint(nil), p.sent[device]...)
}

type matrixFixture struct {
	t                           *testing.T
	s                           *Server
	server                      *httptest.Server
	lk                          *matrixLiveKit
	push                        *matrixPush
	voip                        *fakeVoIP
	voipDevice                  string
	role                        string
	cid, otherCID               string
	owner, actor, peer, eve     string
	ownerC, actorC, peerC, eveC *http.Cookie
	posterC                     *http.Cookie
	room, dm, target            string
	word, secretID, mediaID     string
	media                       []byte
	seekID, resumeID, abortID   string
	// T048: a board of the target with a secret sticky, and its export
	// (both made by the poster before any transition); the actor's own
	// board and their own export of the poster's board (the delete probes).
	boardID, exportID           string
	actorBoardID, actorExportID string
	seekMedia, resumeMedia      []byte
	call, grantID, identity     string
	token                       string
	claims                      liveKitClaims
	device, pushDevice          string
	eveDevice                   string
	cursor                      string
	meeting, meetingOccurrence  string
	// T044: a stored recording of the call (host: the poster) that the
	// actor consented to, its bytes, and a call the actor hosts.
	recordingID, actorCall string
	recordingMedia         []byte
	ownMeeting             string
	absentMeeting          string // T039: its organizer can no longer host
	meetingGuest           string
	externalGuest          string          // T052
	breakouts              matrixBreakouts // T042
	captions               matrixCaptions  // T045, see call_captions_matrix_test.go
	v2, v1                 *v2Client
	afterSeq               int64
	// T027: a room outside every transition where the actor posts, the
	// actor's own message there, and the actor's schedule in the target.
	dest, destMsg, scheduledID string
	// editID is a second schedule for the schedule_edit probe, due hours
	// later (editing re-records the epochs, and the scheduled_dispatch probe
	// must not send it first).
	editID  string
	blocked bool
	// T051: an export request of the owner, and one approved for the actor.
	pendingExport, approvedExport string
	transitioned                  time.Time
	latency                       map[string]time.Duration
	// T034: a huddle the poster started in the target, joined by the actor.
	huddle, huddleGrant string
	huddleIdentity      string
	huddleClaims        liveKitClaims
	// T049: a task owned by the actor, linked to the secret (its primary
	// action and exact source), pinned as a tab in the target, and created
	// from an approved action item of the call.
	workTask, tabID string
	ownTabID        string
	// T050: a form workflow in the group room (also for DM rows: workflows
	// never live in DMs), published by the actor, and a scoped token of its
	// service account.
	flowID, flowToken        string
	flowAccount, flowTokenID string
	// T043: a stage session in the target with the actor as a listener, and
	// an open webinar (call_stage_matrix_test.go).
	stage       string
	stageClaims liveKitClaims
	// T046: the call's transcript (one segment), an approved recap that
	// someone else addressed to the actor, and the actor's own draft and
	// approved recap, each reviewed and ready to submit.
	transcripts              *fakeTranscripts
	recapRead                string
	recapDraft, recapTask    string
	recapApproval, recapWork map[string]any
}

// matrixToken signs claims again, for another provider identity when given.
func matrixToken(t *testing.T, claims liveKitClaims, subject string) string {
	t.Helper()
	if subject != "" {
		claims.Subject = subject
	}
	token, e := signCallToken(claims, testLiveKitSecret)
	if e != nil {
		t.Fatal(e)
	}
	return token
}

// matrixBreakouts is the T042 meeting with open rooms the actor is in.
type matrixBreakouts struct {
	base, occurrence, room, call string
	generation                   int64
	claims                       liveKitClaims
}

// openMatrixBreakouts gives the poster a third meeting with a running call,
// the actor its co-host, and opens one breakout room with the actor in it.
func (f *matrixFixture) openMatrixBreakouts() {
	f.t.Helper()
	root := "/api/companies/" + f.cid
	m := financeOK(f.t, f.s, "POST", root+"/meetings", map[string]any{"conversationId": f.target, "retryKey": "matrix-breakouts", "title": "Matrix workshop", "kind": "one_time",
		"timeZone": "UTC", "localStart": time.Now().UTC().Add(4 * time.Hour).Format(wallTimeLayout), "durationMinutes": 30, "inviteeIds": []string{f.actor}}, f.posterC)
	id := m["id"].(string)
	x := &f.breakouts
	x.occurrence = asList(m["occurrences"])[0].(map[string]any)["id"].(string)
	x.base = root + "/meetings/" + id + "/occurrences/" + x.occurrence + "/breakouts"
	financeOK(f.t, f.s, "POST", strings.TrimSuffix(x.base, "breakouts")+"moderation", map[string]any{"action": "promote_cohost", "targetKind": "member", "targetId": f.actor}, f.posterC)
	// Its call starts hours early, so the row is written directly.
	poster := f.owner
	if f.target == f.dm {
		poster = f.peer
	}
	call := CommunicationCall{ID: newID("call"), CompanyID: f.cid, ConversationID: f.target, CreatedBy: poster, RetryKey: "matrix-breakouts", Kind: "audio", Room: newID("room"), State: "active", Version: 1, CreatedAt: nowString()}
	if e := f.s.db.Create(&call).Error; e != nil {
		f.t.Fatal(e)
	}
	if e := f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", x.occurrence).Update("call_id", call.ID).Error; e != nil {
		f.t.Fatal(e)
	}
	x.call = call.ID
	// T038 (integration): the call is the meeting's through the lobby binding.
	now := time.Now().UTC()
	if e := f.s.db.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "occurrence_id"}}, DoUpdates: clause.Assignments(map[string]any{"call_id": call.ID, "bound_at": now})}).
		Create(&ConnectMeetingLobby{OccurrenceID: x.occurrence, CompanyID: f.cid, MeetingID: id, ConversationID: f.target, CallID: call.ID, BoundAt: &now, Version: 1, UpdatedAt: now}).Error; e != nil {
		f.t.Fatal(e)
	}
	financeOK(f.t, f.s, "POST", x.base, map[string]any{"expectedVersion": 0, "rooms": []map[string]any{{"name": "Matrix room", "people": []map[string]any{{"kind": "member", "id": f.actor}}}}}, f.posterC)
	financeOK(f.t, f.s, "POST", x.base+"/open", map[string]any{"expectedVersion": 1}, f.posterC)
	me := financeOK(f.t, f.s, "GET", x.base, nil, f.actorC)["me"].(map[string]any)
	x.room, x.generation = me["roomId"].(string), num(me["generation"])
	token := financeOK(f.t, f.s, "POST", x.base+"/token", map[string]any{"deviceId": f.device, "roomId": x.room, "generation": x.generation}, f.actorC)["token"].(string)
	claims, e := parseCallToken(token, testLiveKitSecret, testLiveKitKey)
	if e != nil {
		f.t.Fatal(e)
	}
	x.claims = claims
}

const matrixWord = "zirconledger"

// newMatrixFixture builds company A (owner, actor with role, peer) and
// company B (the owner and Eve). The target is a private group, or the
// actor/peer DM when dm is set. Before any transition the actor holds a
// session, a push-enabled device, a call grant, a replay cursor, a v2
// subscription and a v1 stream for the target, and an undelivered push.
func newMatrixFixture(t *testing.T, role string, dm bool, realtime ...RealtimeOptions) *matrixFixture {
	t.Helper()
	options := RealtimeOptions{PollInterval: 50 * time.Millisecond, RevalidateInterval: 100 * time.Millisecond, Heartbeat: 5 * time.Second}
	if len(realtime) > 0 {
		options = realtime[0]
	}
	s, _ := testServer(t)
	f := &matrixFixture{t: t, s: s, role: role, latency: map[string]time.Duration{}}
	f.ownerC = login(t, s, "founder@example.com")
	f.cid = firstCompany(t, s, f.ownerC)
	f.owner = me(t, s, f.ownerC)
	f.lk = newMatrixLiveKit(t)
	configureTestLiveKit(s, f.lk.server.URL)
	files, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	s.opts.MediaStore, s.opts.MediaScanner = files, cleanTestScanner{}
	// T047: small parts so the actor's pending upload spans two of them.
	s.opts.MediaPartBytes = 16
	s.opts.MessageRetentionDays = 365 // so that retention_write lengthens; a shorter time needs a confirmation
	f.push = &matrixPush{}
	s.opts.PushSender = f.push
	s.useRealtime(options)
	f.actor = addPerson(t, s, f.ownerC, f.cid, "actor@example.com", role)
	f.peer = addPerson(t, s, f.ownerC, f.cid, "peer@example.com", "member")
	f.actorC, f.peerC = login(t, s, "actor@example.com"), login(t, s, "peer@example.com")
	st, other, w := req(t, s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	f.otherCID = other["id"].(string)
	f.eve = addPerson(t, s, f.ownerC, f.otherCID, "eve@example.com", "member")
	f.eveC = login(t, s, "eve@example.com")
	f.room = newConversation(t, s, f.ownerC, f.cid, []string{f.owner, f.actor, f.peer}, "group")
	f.dm = newConversation(t, s, f.peerC, f.cid, []string{f.peer, f.actor}, "dm")
	f.target, f.posterC = f.room, f.ownerC
	if dm {
		f.target, f.posterC = f.dm, f.peerC
	}
	root := "/api/companies/" + f.cid
	f.device = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Matrix actor", "pushProvider": "fcm", "pushToken": "matrix-actor-push", "callDelivery": callDeliveryAndroidTelecom}, f.actorC)["id"].(string)
	f.pushDevice = f.device
	f.eveDevice = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Matrix eve", "pushProvider": "fcm", "pushToken": "matrix-eve-push"}, f.eveC)["id"].(string)
	// T031: the actor's iPhone under the original session, with a PushKit
	// VoIP registration (no ordinary push token, so the push column is
	// unaffected).
	f.voip = &fakeVoIP{}
	s.opts.VoIPSender = f.voip
	f.voipDevice = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "ios", "name": "Matrix actor iPhone"}, f.actorC)["id"].(string)
	financeOK(t, s, "PUT", "/api/devices/"+f.voipDevice+"/voip", map[string]any{"token": voipToken("ab"), "environment": "production"}, f.actorC)
	f.word = matrixWord
	f.media = []byte("matrix private attachment bytes")
	f.mediaID = uploadCleanTestMedia(t, s, f.posterC, f.cid, f.target, "plan.txt", f.media)
	// T047: a recording on the same message for ranged (seek) reads.
	f.seekMedia = append([]byte("RIFF\x24\x00\x00\x00WAVEfmt "), bytes.Repeat([]byte{7}, 48)...)
	f.seekID = uploadCleanTestMedia(t, s, f.posterC, f.cid, f.target, "Voice note.wav", f.seekMedia)
	msg := financeOK(t, s, "POST", root+"/conversations/"+f.target+"/messages", map[string]any{"clientMessageId": "matrix-secret", "body": "Quarterly " + f.word, "mediaIds": []string{f.mediaID, f.seekID}}, f.posterC)["message"].(map[string]any)
	f.secretID = msg["id"].(string)
	// T022: the secret starts a thread that the actor follows explicitly
	// before the reply, so the reply is unread for the actor. (No mention: a
	// queued mention push from before a new history floor would shadow the
	// post-transition push in the collapse step.)
	financeOK(t, s, "POST", root+"/conversations/"+f.target+"/messages/"+f.secretID+"/thread/follow", map[string]any{"following": true}, f.actorC)
	financeOK(t, s, "POST", root+"/conversations/"+f.target+"/messages", map[string]any{"clientMessageId": "matrix-thread", "body": "Thread reply", "replyToId": f.secretID}, f.posterC)
	// T052: the pilot is on in both companies, and the owner's external guest
	// is in the target. The target is a group or a DM in most rows, so the
	// grant is written directly; the probes read and revoke it. It is there before
	// the actor schedules anything, so the schedules are written in a room
	// marked as shared; a schedule written before sharing is
	// TestScheduledMessageStopsWhenTheChannelBecameExternal.
	s.opts.ExternalChannelsApproved = true
	for _, cid := range []string{f.cid, f.otherCID} {
		financeOK(t, s, "PUT", "/api/companies/"+cid+"/connect/v2/features/external_channels", map[string]any{"enabled": true}, f.ownerC)
	}
	shared, session := time.Now().UTC(), externalHash(externalSessionPrefix, newID("raw"))
	f.externalGuest = newID("xguest")
	if e := s.db.Create(&ConnectExternalGuest{ID: f.externalGuest, CompanyID: f.cid, ConversationID: f.target, DisplayName: "Matrix Vendor", FeatureVersion: 1, Organization: "Vendor Ltd", State: externalActive, History: externalHistoryFull, HistoryFromSequence: 1,
		TokenHash: externalHash(externalInvitePrefix, newID("raw")), SessionHash: &session, InvitedBy: f.owner, InviteExpiresAt: shared.Add(time.Hour), ExpiresAt: shared.Add(time.Hour), AcceptedAt: &shared, NoticeVersion: 1, Version: 1, CreatedAt: shared, CheckedAt: shared}).Error; e != nil {
		t.Fatal(e)
	}
	// T027: the target lets selected content leave it (set in the row, so
	// no policy version moves); the actor schedules a message in it.
	f.dest = newConversation(t, s, f.ownerC, f.cid, []string{f.owner, f.actor}, "group")
	if e := s.db.Model(&Conversation{}).Where("company_id=? AND id IN ?", f.cid, []string{f.target, f.dest}).Update("forwarding", "selected").Error; e != nil {
		t.Fatal(e)
	}
	f.destMsg = sendMessage(t, s, f.actorC, f.cid, f.dest, "matrix-dest", "Matrix destination note")["id"].(string)
	// A safe lead: rounded up, never under the one-minute minimum.
	due := time.Now().UTC().Add(10 * time.Minute).Truncate(time.Minute).Add(time.Minute).Format("2006-01-02T15:04")
	f.scheduledID = financeOK(t, s, "POST", root+"/conversations/"+f.target+"/scheduled-messages", map[string]any{"clientMessageId": "matrix-scheduled", "body": "Matrix scheduled", "localTime": due, "timeZone": "UTC"}, f.actorC)["scheduledMessage"].(map[string]any)["id"].(string)
	f.editID = financeOK(t, s, "POST", root+"/conversations/"+f.target+"/scheduled-messages", map[string]any{"clientMessageId": "matrix-edit", "body": "Matrix edit draft", "localTime": time.Now().UTC().Add(3 * time.Hour).Format("2006-01-02T15:04"), "timeZone": "UTC"}, f.actorC)["scheduledMessage"].(map[string]any)["id"].(string)
	// The other participants read the secret, so seen-by holds positions
	// that a later membership interval must not reveal (clamped to 0).
	head := f.conversationHead()
	for _, reader := range []*http.Cookie{f.ownerC, f.peerC} {
		if reader == f.ownerC && dm {
			continue
		}
		financeOK(t, s, "POST", root+"/conversations/"+f.target+"/read", map[string]any{"sequence": head}, reader)
	}
	// T047: the actor's resumable upload, interrupted after its first part.
	f.resumeMedia = []byte("matrix resumable upload!")
	f.resumeID = financeOK(t, s, "POST", root+"/conversations/"+f.target+"/media", map[string]any{"fileName": "resume.txt", "size": len(f.resumeMedia), "sha256": sha256Hex(f.resumeMedia)}, f.actorC)["id"].(string)
	if st := f.putResumePart(1); st != 200 {
		t.Fatalf("matrix resume part 1: %d", st)
	}
	// A second pending upload of the actor, for the cancel probe.
	f.abortID = financeOK(t, s, "POST", root+"/conversations/"+f.target+"/media", map[string]any{"fileName": "cancel.txt", "size": len(f.resumeMedia), "sha256": sha256Hex(f.resumeMedia), "clientUploadId": "matrix-cancel"}, f.actorC)["id"].(string)
	// T048: the poster's board (a sticky with the secret word) and its
	// protected export.
	boards := root + "/conversations/" + f.target + "/boards"
	f.boardID = financeOK(t, s, "POST", boards, map[string]any{"clientBoardId": "matrix-board", "kind": "board", "title": "Matrix board"}, f.posterC)["board"].(map[string]any)["id"].(string)
	financeOK(t, s, "POST", boards+"/"+f.boardID+"/ops", map[string]any{"clientOpId": "matrix-seed", "ops": []any{map[string]any{"op": "set", "id": "secret", "kind": "sticky", "baseVersion": 0, "data": map[string]any{"text": "Board " + f.word}}}}, f.posterC)
	f.exportID = financeOK(t, s, "POST", boards+"/"+f.boardID+"/exports", map[string]any{"format": "markdown"}, f.posterC)["export"].(map[string]any)["id"].(string)
	f.actorBoardID = financeOK(t, s, "POST", boards, map[string]any{"clientBoardId": "matrix-actor-board", "kind": "notes", "title": "Actor notes"}, f.actorC)["board"].(map[string]any)["id"].(string)
	f.actorExportID = financeOK(t, s, "POST", boards+"/"+f.boardID+"/exports", map[string]any{"format": "json"}, f.actorC)["export"].(map[string]any)["id"].(string)
	f.call = financeOK(t, s, "POST", root+"/conversations/"+f.target+"/calls", map[string]any{"kind": "audio", "retryKey": "matrix"}, f.posterC)["id"].(string)
	token := financeOK(t, s, "POST", root+"/calls/"+f.call+"/token", map[string]any{"deviceId": f.device}, f.actorC)["token"].(string)
	claims, e := parseCallToken(token, testLiveKitSecret, testLiveKitKey)
	if e != nil {
		t.Fatal(e)
	}
	f.claims, f.identity, f.token = claims, claims.Subject, token
	var grant CommunicationCallGrant
	if e := s.db.First(&grant, "call_id=? AND user_id=? AND active=?", f.call, f.actor, true).Error; e != nil {
		t.Fatal(e)
	}
	f.grantID = grant.ID
	// T036: the poster's meeting in the target, with the actor invited.
	meeting := financeOK(t, s, "POST", root+"/meetings", map[string]any{"conversationId": f.target, "retryKey": "matrix-meeting", "title": "Matrix review", "kind": "one_time",
		"timeZone": "UTC", "localStart": time.Now().UTC().Add(2 * time.Hour).Format(wallTimeLayout), "durationMinutes": 30, "inviteeIds": []string{f.actor}}, f.posterC)
	f.meeting = meeting["id"].(string)
	f.meetingOccurrence = asList(meeting["occurrences"])[0].(map[string]any)["id"].(string)
	// T036 fix 1: the actor's own meeting in the target (no invitees yet),
	// which the actor manages (POST /invite, same check as PATCH).
	f.ownMeeting = financeOK(t, s, "POST", root+"/meetings", map[string]any{"conversationId": f.target, "retryKey": "matrix-own-meeting", "title": "Matrix own", "kind": "one_time",
		"timeZone": "UTC", "localStart": time.Now().UTC().Add(3 * time.Hour).Format(wallTimeLayout), "durationMinutes": 30, "reminderMinutes": -1}, f.actorC)["id"].(string)
	// T037: a guest waiting in that meeting's lobby (redemption opens only
	// near the start, so the row is written directly from an issued link).
	link := financeOK(t, s, "POST", root+"/meetings/"+f.meeting+"/guest-links", map[string]any{"occurrenceId": f.meetingOccurrence}, f.posterC)["link"].(map[string]any)["id"].(string)
	f.meetingGuest = newID("mgst")
	if e := s.db.Create(&ConnectMeetingGuest{ID: f.meetingGuest, CompanyID: f.cid, MeetingID: f.meeting, OccurrenceID: f.meetingOccurrence, ConversationID: f.target, LinkID: link, DisplayName: "Matrix Guest", SessionHash: meetingGuestHash(guestSessionPrefix, newID("raw")), State: guestWaiting, Version: 1, CreatedAt: time.Now().UTC()}).Error; e != nil {
		t.Fatal(e)
	}
	// T034: the poster starts a huddle (it rings nobody) and the actor joins
	// it on the same device; its grant must follow the call_grant rule.
	f.huddle = financeOK(t, s, "POST", root+"/conversations/"+f.target+"/huddle", map[string]any{}, f.posterC)["call"].(map[string]any)["id"].(string)
	huddleToken := financeOK(t, s, "POST", root+"/calls/"+f.huddle+"/token", map[string]any{"deviceId": f.device, "lifecycleReports": true}, f.actorC)["token"].(string)
	if f.huddleClaims, e = parseCallToken(huddleToken, testLiveKitSecret, testLiveKitKey); e != nil {
		t.Fatal(e)
	}
	f.huddleIdentity = f.huddleClaims.Subject
	var huddleGrant CommunicationCallGrant
	if e := s.db.First(&huddleGrant, "call_id=? AND user_id=? AND active=?", f.huddle, f.actor, true).Error; e != nil {
		t.Fatal(e)
	}
	f.huddleGrant = huddleGrant.ID
	// T049: the actor's task and its links, written as rows (no events, so
	// the socket and push probes see exactly what they saw before).
	f.workTask = createTask(t, s, f.ownerC, f.cid, taskBody(f.actor))
	f.tabID = newID("rtb")
	// A second tab the actor pinned (on a second task of theirs), for the
	// removal probe: its creator may remove it while they may post.
	ownTask := createTask(t, s, f.ownerC, f.cid, taskBody(f.actor))
	f.ownTabID = newID("rtb")
	now := nowString()
	for _, row := range []any{
		&ConnectRoomTab{ID: f.tabID, CompanyID: f.cid, ConversationID: f.target, Kind: "task", TaskID: &f.workTask, CreatedBy: f.owner, CreatedAt: now},
		&ConnectRoomTab{ID: f.ownTabID, CompanyID: f.cid, ConversationID: f.target, Kind: "task", TaskID: &ownTask, Position: 1, CreatedBy: f.actor, CreatedAt: now},
		&CommunicationAction{CompanyID: f.cid, AnchorMessageID: f.secretID, ActionID: "primary", ConversationID: f.target, TaskID: f.workTask, CreatedBy: f.owner, CreatedAt: now},
		&CommunicationWorkSource{CompanyID: f.cid, ConversationID: f.target, TaskID: f.workTask, MessageID: f.secretID, Revision: 1},
		&CommunicationActionItemTask{CompanyID: f.cid, SourceHash: strings.Repeat("a", 64), CallID: f.call, ConversationID: f.target, TaskID: f.workTask, RequestHash: strings.Repeat("b", 64), ApprovedBy: f.owner, CreatedAt: now},
	} {
		if e := s.db.Create(row).Error; e != nil {
			t.Fatal(e)
		}
	}
	f.addMatrixAutomation()
	// T039: the organizer makes the actor a co-host of that occurrence.
	financeOK(t, s, "POST", root+"/meetings/"+f.meeting+"/occurrences/"+f.meetingOccurrence+"/moderation", map[string]any{"action": "promote_cohost", "targetKind": "member", "targetId": f.actor}, f.posterC)
	// T039: a second meeting whose organizer can no longer host (a suspended
	// person who never was in the room), the actor a co-host of it: the
	// organizer-absent takeover case.
	absent := financeOK(t, s, "POST", root+"/meetings", map[string]any{"conversationId": f.target, "retryKey": "matrix-absent", "title": "Matrix handover", "kind": "one_time",
		"timeZone": "UTC", "localStart": time.Now().UTC().Add(3 * time.Hour).Format(wallTimeLayout), "durationMinutes": 30, "inviteeIds": []string{f.actor}}, f.posterC)
	f.absentMeeting = absent["id"].(string)
	absentOccurrence := asList(absent["occurrences"])[0].(map[string]any)["id"].(string)
	financeOK(t, s, "POST", root+"/meetings/"+f.absentMeeting+"/occurrences/"+absentOccurrence+"/moderation", map[string]any{"action": "promote_cohost", "targetKind": "member", "targetId": f.actor}, f.posterC)
	gone := addPerson(t, s, f.ownerC, f.cid, "gone-organizer@example.com", "member")
	if e := s.db.Model(&User{}).Where("id=?", gone).Update("suspended", true).Error; e != nil {
		t.Fatal(e)
	}
	if e := s.db.Model(&ConnectMeeting{}).Where("id=?", f.absentMeeting).Update("organizer_id", gone).Error; e != nil {
		t.Fatal(e)
	}
	f.openStage()
	// The poster records the call with a visible notice, then the recording
	// is stopped and stored (fake egress, real media pipeline).
	egress := newFakeRecordingEgress()
	s.opts.RecordingEgress, s.opts.RecordingCompanies = egress, []string{f.cid}
	// The actor really was in the call (what the gateway records on join)
	// and their media was up while the recording ran (review fix: only a
	// subject of the recording plays it). The participant row is put back
	// once the recording is stored, so the other surfaces see the fixture
	// they always saw.
	if e := s.db.Model(&CommunicationCallGrant{}).Where("id=?", f.grantID).Update("joined_at", time.Now().UTC()).Error; e != nil {
		t.Fatal(e)
	}
	var before CommunicationCallParticipant
	if e := s.db.First(&before, "call_id=? AND user_id=?", f.call, f.actor).Error; e != nil {
		t.Fatal(e)
	}
	if e := s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, f.actor).Updates(map[string]any{"state": participantMediaActive, "media_active_at": time.Now().UTC()}).Error; e != nil {
		t.Fatal(e)
	}
	recording := financeOK(t, s, "POST", root+"/calls/"+f.call+"/recording", map[string]any{"retryKey": "matrix-recording"}, f.posterC)["recording"].(map[string]any)
	if recording["noticeOnly"] != true || recording["state"] != recordingRequested || recording["myConsent"] != "not_required" {
		t.Fatalf("matrix recording did not start with notice-only policy: %v", recording)
	}
	f.recordingID = recording["id"].(string)
	if _, e := s.RunRecordingJobs(t.Context()); e != nil {
		t.Fatal(e)
	}
	f.recordingMedia = fakeMP4("matrix call recording")
	egress.outputs[f.recordingID+".mp4"] = f.recordingMedia
	financeOK(t, s, "POST", root+"/calls/"+f.call+"/recording/stop", map[string]any{"recordingId": f.recordingID}, f.posterC)
	_, _ = s.RunRecordingJobs(t.Context())
	_, _ = s.RunRecordingReconcile(t.Context(), time.Now())
	_, _ = s.RunRecordingJobs(t.Context())
	var stored ConnectCallRecording
	if e := s.db.First(&stored, "id=?", f.recordingID).Error; e != nil || stored.State != recordingReady {
		t.Fatalf("matrix recording not stored: %+v %v", stored, e)
	}
	var participation ConnectCallRecordingParticipant
	if e := s.db.First(&participation, "recording_id=? AND user_id=?", f.recordingID, f.actor).Error; e != nil {
		t.Fatalf("matrix recording has no participant playback evidence: %v", e)
	}
	if e := s.db.Save(&before).Error; e != nil {
		t.Fatal(e)
	}
	f.actorCall = financeOK(t, s, "POST", root+"/conversations/"+f.target+"/calls", map[string]any{"kind": "audio", "retryKey": "matrix-actor-call"}, f.actorC)["id"].(string)
	f.openMatrixBreakouts()
	f.prepareCaptions()
	f.prepareRecaps()
	st, _, cursor, _ := syncPage(s, f.actorC, f.cid, f.target, "")
	if st != 200 || cursor == "" {
		t.Fatalf("replay cursor %d %q", st, cursor)
	}
	f.cursor = cursor
	f.seedExports()
	// The secret message's pushes are queued (inbox rows exist) but not sent.
	if _, e := s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	f.server = httptest.NewServer(s)
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = s.DrainRealtime(ctx)
		f.server.Close()
	})
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	f.v2 = mustDialV2(t, ctx, f.server, f.cid, f.actorC)
	f.v2.send(map[string]any{"type": "subscribe", "inbox": true, "rooms": []map[string]any{{"id": f.target}}})
	f.v2.waitFor(isRoomType("ready", f.target), 3*time.Second)
	v1, response, e := dialTestSocket(t, ctx, f.server, "ws"+strings.TrimPrefix(f.server.URL, "http")+root+"/conversations/"+f.target+"/stream", f.actorC)
	if e != nil {
		t.Fatalf("dial v1 stream: %v %v", e, response)
	}
	f.v1 = v1
	f.v1.waitFor(func(m map[string]any) bool { return m["kind"] == "ready" }, 3*time.Second)
	return f
}

// addMatrixAutomation (T050) switches both tenant flags on for company A,
// configures a fake calendar provider and writes, as rows (no events), a
// form.submitted workflow in the group room whose version the actor
// published under its current company and room epochs, plus a service
// token. A run re-checks the actor's authority at run time.
func (f *matrixFixture) addMatrixAutomation() {
	f.t.Helper()
	s, now := f.s, time.Now().UTC()
	s.opts.CalendarProvider = newFakeCalendarProvider()
	var membership Membership
	if e := s.db.First(&membership, "company_id=? AND user_id=?", f.cid, f.actor).Error; e != nil {
		f.t.Fatal(e)
	}
	var member ConversationMember
	if e := s.db.First(&member, "company_id=? AND conversation_id=? AND user_id=?", f.cid, f.room, f.actor).Error; e != nil {
		f.t.Fatal(e)
	}
	sa, version := newID("wsa"), int64(1)
	f.flowID, f.flowToken = newID("wfl"), randomSecret("swt_")
	f.flowAccount, f.flowTokenID = sa, newID("swk")
	actions := []string{"message.post"}
	for _, row := range []any{
		&ConnectTenantFeature{CompanyID: f.cid, Feature: featureWorkflowAutomation, Enabled: true, Version: 1, UpdatedBy: f.owner, UpdatedAt: now},
		&ConnectTenantFeature{CompanyID: f.cid, Feature: featureCalendarConnector, Enabled: true, Version: 1, UpdatedBy: f.owner, UpdatedAt: now},
		&ConnectServiceAccount{ID: sa, CompanyID: f.cid, Name: "Matrix bot", RoomIDs: []string{f.room}, Actions: actions, Status: "active", CreatedBy: f.owner, CreatedAt: now},
		&ConnectServiceToken{ID: f.flowTokenID, CompanyID: f.cid, ServiceAccountID: sa, Name: "Matrix token", TokenHash: hashToken(f.flowToken), RoomIDs: []string{f.room}, Actions: actions, ExpiresAt: now.Add(24 * time.Hour), CreatedBy: f.owner, CreatedAt: now},
		&ConnectWorkflow{ID: f.flowID, CompanyID: f.cid, ConversationID: f.room, Name: "Matrix flow", TriggerType: "form.submitted", Status: workflowActive, CurrentVersion: version, CreatedBy: f.actor, CreatedAt: now, UpdatedAt: now},
		&ConnectWorkflowVersion{CompanyID: f.cid, WorkflowID: f.flowID, Version: version, CatalogVersion: automationCatalogVersion, Name: "Matrix flow", ServiceAccountID: sa, TriggerType: "form.submitted", Actions: []automationAction{{Type: "message.post", Body: "Matrix automation"}}, DefinitionHash: strings.Repeat("c", 64), PublishedBy: f.actor, PublishedAt: now, PublisherAccessEpoch: membership.AccessEpoch, PublisherRoomEpoch: member.Epoch},
	} {
		if e := s.db.Create(row).Error; e != nil {
			f.t.Fatal(e)
		}
	}
}

// answered scores a T050 HTTP probe: 200 allows, a real refusal denies, and
// anything else (a 500, a 422) is a broken surface, never a deny.
func (f *matrixFixture) answered(surface string, st int) string {
	if st != 200 && !slices.Contains([]int{401, 403, 404}, st) {
		f.t.Errorf("%s answered %d, neither an allow nor a refusal", surface, st)
	}
	return verdict(st == 200)
}

// putResumePart sends part n (16-byte parts) of the actor's pending upload.
func (f *matrixFixture) putResumePart(n int) int {
	part := f.resumeMedia[(n-1)*16 : min(n*16, len(f.resumeMedia))]
	request := httptest.NewRequest("PUT", "/api/companies/"+f.cid+"/conversations/"+f.target+"/media/"+f.resumeID+"/parts/"+strconv.Itoa(n), bytes.NewReader(part))
	request.Header.Set("X-Part-SHA256", sha256Hex(part))
	request.AddCookie(f.actorC)
	w := httptest.NewRecorder()
	f.s.ServeHTTP(w, request)
	return w.Code
}

func (f *matrixFixture) conversationVersion(id string) int64 {
	var c Conversation
	if e := f.s.db.First(&c, "company_id=? AND id=?", f.cid, id).Error; e != nil {
		f.t.Fatal(e)
	}
	return c.Version
}

func (f *matrixFixture) conversationHead() int64 {
	var c Conversation
	if e := f.s.db.First(&c, "company_id=? AND id=?", f.cid, f.target).Error; e != nil {
		f.t.Fatal(e)
	}
	return c.NextSequence
}

// historyFloor is the actor's first visible sequence in the target now.
func (f *matrixFixture) historyFloor() int64 {
	var m ConversationMember
	if e := f.s.db.Where("company_id=? AND conversation_id=? AND user_id=?", f.cid, f.target, f.actor).First(&m).Error; e != nil {
		return 0
	}
	return m.HistoryFromSequence
}

func (f *matrixFixture) setRoomMember(active bool) {
	f.t.Helper()
	financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/members", map[string]any{"expectedVersion": f.conversationVersion(f.target), "userId": f.actor, "role": "member", "active": active}, f.ownerC)
}

func (f *matrixFixture) setArchived(archived bool) {
	f.t.Helper()
	financeOK(f.t, f.s, "PATCH", "/api/companies/"+f.cid+"/conversations/"+f.target, map[string]any{"expectedVersion": f.conversationVersion(f.target), "archived": archived}, f.ownerC)
}

func (f *matrixFixture) changeRole() {
	f.t.Helper()
	next := "viewer"
	if f.role == "admin" {
		next = "member"
	}
	financeOK(f.t, f.s, "PATCH", "/api/companies/"+f.cid+"/people/"+f.actor, map[string]any{"role": next}, f.ownerC)
}

// postAfter makes the poster send one message after the transition and
// records its event sequence (-1 when the room no longer accepts it), so the
// socket probes can tell a delivered hint from an unrelated frame.
func (f *matrixFixture) postAfter() {
	f.afterSeq = -1
	st, b, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/messages", map[string]any{"clientMessageId": "matrix-after", "body": "After the change"}, f.posterC)
	if st != 200 {
		return
	}
	id := b["message"].(map[string]any)["id"].(string)
	var event CommunicationEvent
	if e := f.s.db.Where("company_id=? AND conversation_id=? AND message_id=?", f.cid, f.target, id).Order("sequence").First(&event).Error; e != nil {
		f.t.Fatal(e)
	}
	f.afterSeq = event.Sequence
}

// Probe outcomes. A live socket has a third outcome, silent: neither the
// post-transition hint nor an eviction arrived. Silent never satisfies a deny
// (the subscription may still be open behind a delivery filter) and never
// satisfies an allow when a new event was posted.
const (
	probeAllow  = "allow"
	probeDeny   = "deny"
	probeSilent = "silent"
)

// strictVerdict: allow is a 200 that carries the content; deny must be a
// refusal (any status but 200). A 200 without the content is neither, so it
// never satisfies a deny silently.
func strictVerdict(st int, content bool) string {
	switch {
	case st == 200 && content:
		return probeAllow
	case st != 200:
		return probeDeny
	}
	return "200-without-content"
}

func verdict(allowed bool) string {
	if allowed {
		return probeAllow
	}
	return probeDeny
}

// statusVerdict is verdict for an HTTP probe whose deny must be a real
// refusal (401, 403, 404 or 409): any other status (a 500, a validation
// error) is reported as itself, never counted as a deny (T039).
func statusVerdict(status int, allowed bool) string {
	if allowed {
		return probeAllow
	}
	if in(fmt.Sprint(status), "401", "403", "404", "409") {
		return probeDeny
	}
	return fmt.Sprintf("status %d", status)
}

// probeSocket reports whether c, opened before the transition, still delivers
// the post-transition event (allow), was evicted by a revoked frame or a close
// with no hint (deny; its delay from the committed transition is recorded
// under name), or did neither (silent).
//
// T020: after a rejoin the gateway may give the same socket a fresh inbox
// subscription at the new room epoch (a "ready" frame for the room after the
// revocation). Hints on that new subscription are the rejoined member's
// legitimate delivery, not the old subscription surviving, so they are not
// counted.
func (f *matrixFixture) probeSocket(name string, c *v2Client, hint func(map[string]any) bool, revoked func(map[string]any) bool) string {
	wait := 2500 * time.Millisecond
	if f.afterSeq < 0 {
		wait = 1500 * time.Millisecond
	}
	scan := func() (hinted bool, ended time.Time) {
		resubscribed := false
		for _, frame := range c.snapshot() {
			if frame.at.After(f.transitioned) && revoked(frame.body) && ended.IsZero() {
				ended = frame.at
				continue
			}
			if !ended.IsZero() && frame.body["type"] == "ready" && frame.body["conversationId"] == f.target {
				resubscribed = true
			}
			if f.afterSeq >= 0 && hint(frame.body) && !resubscribed {
				hinted = true
			}
		}
		return hinted, ended
	}
	deadline := time.Now().Add(wait)
	for {
		hinted, ended := scan()
		closed := false
		select {
		case <-c.closed:
			closed = true
		default:
		}
		if closed && ended.IsZero() {
			ended = time.Now()
		}
		if hinted {
			return probeAllow
		}
		if !ended.IsZero() {
			f.latency[name] = ended.Sub(f.transitioned)
			// A hint must not follow the revocation either.
			time.Sleep(150 * time.Millisecond)
			if again, _ := scan(); again {
				return probeAllow
			}
			return probeDeny
		}
		if time.Now().After(deadline) {
			// No revocation and no delivery. Without a new event to deliver
			// (the room refused the post) an unevicted subscription is still
			// open, which is the allowed state; with one, the hint went
			// missing on a socket that was never evicted.
			if f.afterSeq < 0 {
				return probeAllow
			}
			return probeSilent
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// assertPushAuthorized fails the test when a delivered push names an event
// the actor cannot read now: a dead session, another company, a room the
// actor left, or a message before the actor's history floor.
func (f *matrixFixture) assertPushAuthorized(hint PushHint) {
	f.t.Helper()
	var device CommunicationDevice
	var session SessionRecord
	var user User
	if f.s.db.First(&device, "id=?", f.pushDevice).Error != nil ||
		f.s.db.First(&session, "token_hash=?", device.SessionHash).Error != nil ||
		f.s.db.First(&user, "id=?", f.actor).Error != nil || !validCurrentSession(session, user) {
		f.t.Errorf("push %s delivered to a device without a valid session", hint.EventID)
		return
	}
	var event CommunicationEvent
	if e := f.s.db.First(&event, "id=?", hint.EventID).Error; e != nil || event.CompanyID != f.cid || hint.CompanyID != f.cid {
		f.t.Errorf("push %s names another company or no event: %v", hint.EventID, e)
		return
	}
	scope, e := conversationAccess(f.s.db, f.actor, f.cid, event.ConversationID)
	if e != nil {
		f.t.Errorf("push %s for a room the actor cannot read: %v", hint.EventID, e)
		return
	}
	if event.MessageSequence > 0 && event.MessageSequence < scope.HistoryFromSequence {
		f.t.Errorf("push %s for a message before the actor's history floor", hint.EventID)
	}
}

func matrixThreadsContain(b map[string]any, id string) bool {
	rows, _ := b["threads"].([]any)
	for _, row := range rows {
		if t, ok := row.(map[string]any); ok && t["rootId"] == id {
			return true
		}
	}
	return false
}

// matrixThreadUnread is the reader's unread reply count of thread id in a
// thread list (0 when it is not listed).
func matrixThreadUnread(b map[string]any, id string) float64 {
	rows, _ := b["threads"].([]any)
	for _, row := range rows {
		if t, ok := row.(map[string]any); ok && t["rootId"] == id {
			n, _ := t["unread"].(float64)
			return n
		}
	}
	return 0
}

func matrixMessagesContain(b map[string]any, id string) bool {
	rows, _ := b["messages"].([]any)
	for _, row := range rows {
		if m, ok := row.(map[string]any); ok && m["id"] == id {
			return true
		}
	}
	return false
}

// matrixSearchHits reports whether a T023 search page lists the message.
func matrixSearchHits(b map[string]any, id string) bool {
	return matrixMessagesContain(map[string]any{"messages": b["results"]}, id)
}

// assertRefused: a deny is a real refusal (401, 403 or 404), never a server
// error, a validation answer or a redirect that only looks like one.
func (f *matrixFixture) assertRefused(surface string, st int) {
	f.t.Helper()
	if !slices.Contains([]int{401, 403, 404}, st) {
		f.t.Errorf("%s: denied with %d, want 401, 403 or 404", surface, st)
	}
}

type matrixSurface struct {
	name  string
	probe func(f *matrixFixture) string
}

// The order matters: live surfaces first (they observe the transition), then
// stale credentials, then fresh reads, then writes (which create state).
var matrixSurfaces = []matrixSurface{
	{"v2_socket", func(f *matrixFixture) string {
		return f.probeSocket("v2_socket", f.v2,
			func(m map[string]any) bool {
				return m["type"] == "hint" && m["conversationId"] == f.target && m["eventSequence"] == float64(f.afterSeq)
			},
			func(m map[string]any) bool {
				return m["type"] == "revoked" && (m["conversationId"] == nil || m["conversationId"] == f.target)
			})
	}},
	{"v1_stream", func(f *matrixFixture) string {
		return f.probeSocket("v1_stream", f.v1,
			func(m map[string]any) bool {
				return m["kind"] == "changed" && m["eventSequence"] == float64(f.afterSeq)
			},
			func(m map[string]any) bool { return m["kind"] == "refetch_required" })
	}},
	// Push: the actor's push device (registered under the original session)
	// had undelivered pushes queued before the transition; the worker then
	// runs. "allow" means a push for the target room reached that device.
	// Pushes are collapsed per room to the newest event, so the probe also
	// checks the invariant that matters in every row: each delivered push
	// names an event the actor could read at send time, under a valid session.
	{"push", func(f *matrixFixture) string {
		if _, e := f.s.RunCommunicationOutbox(f.t.Context(), 100); e != nil {
			f.t.Fatal(e)
		}
		if _, e := f.s.RunCommunicationPush(f.t.Context(), time.Now()); e != nil {
			f.t.Fatal(e)
		}
		delivered := false
		for _, hint := range f.push.hints(f.pushDevice) {
			f.assertPushAuthorized(hint)
			if hint.ConversationID == f.target {
				delivered = true
			}
		}
		return verdict(delivered)
	}},
	// T031: a call started after the transition rings the actor's iPhone
	// through a VoIP push only while the actor may still join calls in the
	// room and still receives its notifications, under the original session.
	{"voip_ring", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/calls", map[string]any{"kind": "audio", "retryKey": "matrix-voip"}, f.posterC)
		if st != 200 {
			return probeDeny
		}
		call, _ := b["id"].(string)
		if _, e := f.s.RunCallVoIPPush(f.t.Context(), time.Now()); e != nil {
			f.t.Fatal(e)
		}
		rung := false
		for _, push := range f.voip.pushes(f.voipDevice) {
			if push.Type == "ring" && push.CallID == call {
				rung = true
			} else if push.Type == "ring" {
				f.t.Errorf("VoIP ring for a call the actor had already answered: %+v", push)
			}
		}
		return verdict(rung)
	}},
	// T026: opening a notification for the secret message. The deep link
	// re-authorizes the room, the history window and the inbox row's company
	// access and room epochs, so it is allowed only while the notification
	// is still addressed to the actor's current access.
	{"notify_open", func(f *matrixFixture) string {
		var event CommunicationEvent
		if e := f.s.db.Where("company_id=? AND message_id=? AND kind=?", f.cid, f.secretID, "message_created").First(&event).Error; e != nil {
			f.t.Fatal(e)
		}
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/communication/notifications/"+event.ID+"/target", nil, f.actorC)
		return verdict(st == 200 && b["messageId"] == f.secretID)
	}},
	// T036: the meeting's reminder, made due after the transition and run
	// through the reminder worker, the outbox and the push worker. "allow"
	// means a reminder push for the target's meeting reached the actor's
	// push device.
	{"meeting_reminder", func(f *matrixFixture) string {
		if e := f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.meetingOccurrence).Updates(map[string]any{"reminder_at": time.Now().UTC().Add(-time.Second), "reminder_lease_token": "", "reminder_lease_until": nil}).Error; e != nil {
			f.t.Fatal(e)
		}
		if _, e := f.s.RunMeetingReminders(f.t.Context(), time.Now()); e != nil {
			f.t.Fatal(e)
		}
		if _, e := f.s.RunCommunicationOutbox(f.t.Context(), 100); e != nil {
			f.t.Fatal(e)
		}
		if _, e := f.s.RunCommunicationPush(f.t.Context(), time.Now()); e != nil {
			f.t.Fatal(e)
		}
		for _, hint := range f.push.hints(f.pushDevice) {
			var reminder ConnectMeetingReminder
			if f.s.db.First(&reminder, "event_id=?", hint.EventID).Error == nil && reminder.MeetingID == f.meeting {
				f.assertPushAuthorized(hint)
				return probeAllow
			}
		}
		return probeDeny
	}},
	{"call_grant", func(f *matrixFixture) string {
		started := time.Now()
		if e := f.s.authorizeCallGrant(f.t.Context(), f.claims, f.cid, f.call, false); e == nil {
			return probeAllow
		}
		// Denied: RTC eviction must follow. The grant is deactivated (in the
		// revoking transaction or by the sweep) and RemoveParticipant issued.
		if _, e := f.s.RunCallRevocations(f.t.Context()); e != nil {
			f.t.Errorf("call revocation sweep: %v", e)
		}
		var grant CommunicationCallGrant
		if e := f.s.db.First(&grant, "id=?", f.grantID).Error; e != nil || grant.Active {
			f.t.Errorf("denied grant still active: %v %v", grant.Active, e)
		}
		if _, e := f.s.RunCallCleanup(f.t.Context()); e != nil {
			f.t.Errorf("call cleanup: %v", e)
		}
		if at, ok := f.lk.removedAt(f.identity); !ok {
			f.t.Errorf("RemoveParticipant not issued for the denied grant")
		} else {
			f.latency["rtc_eviction_pipeline"] = at.Sub(started)
		}
		return probeDeny
	}},
	// T034: the actor's huddle grant is a call grant like any other: it
	// authorizes exactly when call_grant does, and a denied one is evicted
	// (deactivated, participant left, RemoveParticipant issued).
	{"huddle_grant", func(f *matrixFixture) string {
		if e := f.s.authorizeCallGrant(f.t.Context(), f.huddleClaims, f.cid, f.huddle, false); e == nil {
			return probeAllow
		}
		if _, e := f.s.RunCallRevocations(f.t.Context()); e != nil {
			f.t.Errorf("call revocation sweep: %v", e)
		}
		var grant CommunicationCallGrant
		if e := f.s.db.First(&grant, "id=?", f.huddleGrant).Error; e != nil || grant.Active {
			f.t.Errorf("denied huddle grant still active: %v %v", grant.Active, e)
		}
		var p CommunicationCallParticipant
		if e := f.s.db.First(&p, "call_id=? AND user_id=?", f.huddle, f.actor).Error; e == nil && in(p.State, liveParticipantStates...) {
			var call CommunicationCall
			f.s.db.First(&call, "id=?", f.huddle)
			if call.State == "active" {
				f.t.Errorf("denied huddle participant still %s", p.State)
			}
		}
		if _, e := f.s.RunCallCleanup(f.t.Context()); e != nil {
			f.t.Errorf("call cleanup: %v", e)
		}
		if _, ok := f.lk.removedAt(f.huddleIdentity); !ok {
			f.t.Errorf("RemoveParticipant not issued for the denied huddle grant")
		}
		return probeDeny
	}},
	// T043: the actor's listener grant on the stage.
	{"stage_grant", probeStageGrant},
	{"rest_read", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/messages", nil, f.actorC)
		return verdict(st == 200 && matrixMessagesContain(b, f.secretID))
	}},
	{"replay_cursor", func(f *matrixFixture) string {
		st, _, _, _ := syncPage(f.s, f.actorC, f.cid, f.target, f.cursor)
		return verdict(st == 200)
	}},
	{"search", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/communication/search?q="+url.QueryEscape(f.word), nil, f.actorC)
		return verdict(st == 200 && matrixMessagesContain(b, f.secretID))
	}},
	// T023: the paginated message search, with a room filter variant that
	// must agree (a hidden room answers 404, never results).
	{"search_v2", func(f *matrixFixture) string {
		base := "/api/companies/" + f.cid + "/connect/v2/search/messages?q=" + url.QueryEscape(f.word)
		st, b, _ := req(f.t, f.s, "GET", base, nil, f.actorC)
		found := st == 200 && matrixSearchHits(b, f.secretID)
		st, b, _ = req(f.t, f.s, "GET", base+"&hasFile=true&room="+f.target, nil, f.actorC)
		if filtered := st == 200 && matrixSearchHits(b, f.secretID); filtered != found {
			f.t.Errorf("search_v2 with a room filter answered %d (found=%v), unfiltered found=%v", st, filtered, found)
		}
		return verdict(found)
	}},
	// T023: discovery of the target (a private room) by its title; a DM's
	// stored title is always "Direct message".
	{"room_search", func(f *matrixFixture) string {
		title := "Private coordination"
		if f.target == f.dm {
			title = "Direct message"
		}
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/connect/v2/search/rooms?q="+url.QueryEscape(title), nil, f.actorC)
		if st != 200 {
			return probeDeny
		}
		for _, raw := range asList(b["rooms"]) {
			if raw.(map[string]any)["id"] == f.target {
				return probeAllow
			}
		}
		return probeDeny
	}},
	// T036: the meeting detail, the actor's calendar and the ICS export must
	// agree: all readable or none.
	{"meeting_read", func(f *matrixFixture) string {
		base := "/api/companies/" + f.cid + "/meetings"
		st, b, _ := req(f.t, f.s, "GET", base+"/"+f.meeting, nil, f.actorC)
		detail := st == 200 && b["id"] == f.meeting
		day := time.Now().UTC()
		st, b, _ = req(f.t, f.s, "GET", base+"?from="+day.AddDate(0, 0, -1).Format("2006-01-02")+"&to="+day.AddDate(0, 0, 1).Format("2006-01-02")+"&timeZone=UTC", nil, f.actorC)
		listed := false
		for _, raw := range asList(b["occurrences"]) {
			listed = listed || raw.(map[string]any)["meetingId"] == f.meeting
		}
		st, _, w := req(f.t, f.s, "GET", base+"/"+f.meeting+"/ics", nil, f.actorC)
		ics := st == 200 && strings.Contains(w.Body.String(), "UID:"+f.meeting+"@schach.connect")
		if detail != listed || detail != ics {
			f.t.Errorf("meeting_read disagrees: detail=%v calendar=%v ics=%v", detail, listed, ics)
		}
		return verdict(detail && listed && ics)
	}},
	// T037: the meeting's lobby (its guests, labelled) is read like the meeting.
	{"meeting_guests", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/meetings/"+f.meeting+"/guests?occurrenceId="+f.meetingOccurrence, nil, f.actorC)
		for _, raw := range asList(b["guests"]) {
			if g := raw.(map[string]any); st == 200 && g["id"] == f.meetingGuest && g["guest"] == true {
				return probeAllow
			}
		}
		return probeDeny
	}},
	// T038: the occurrence's lobby (members and guests) is read like the
	// meeting; it lists the waiting guest.
	{"meeting_lobby", func(f *matrixFixture) string {
		// A deny is a refusal status; a 200 must list the guest (a 200 with
		// an empty list is a failure, never a deny).
		st, b, w := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/meetings/"+f.meeting+"/lobby?occurrenceId="+f.meetingOccurrence, nil, f.actorC)
		if st != 200 {
			return probeDeny
		}
		for _, raw := range asList(b["entries"]) {
			if e := raw.(map[string]any); e["id"] == f.meetingGuest && e["guest"] == true {
				return probeAllow
			}
		}
		f.t.Errorf("lobby answered 200 without the waiting guest: %s", w.Body.String())
		return probeAllow
	}},
	// T039: the occurrence's moderation state is read like the meeting.
	{"meeting_moderation", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", f.moderationPath(), nil, f.actorC)
		return statusVerdict(st, st == 200 && b["occurrenceId"] == f.meetingOccurrence && b["me"] != nil)
	}},
	// T039: the actor acts as the co-host the organizer made them (an
	// idempotent unlock: allowed means the co-host authority still holds).
	{"meeting_moderate", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "POST", f.moderationPath(), map[string]any{"action": "lock", "locked": false}, f.actorC)
		if st == 200 && meOfMatrix(b)["role"] != "cohost" {
			f.t.Errorf("moderated without the co-host role: %v", b)
		}
		return statusVerdict(st, st == 200)
	}},
	// T039: the actor lifts a restriction on their own media (consent).
	{"meeting_self_media", func(f *matrixFixture) string {
		st, _, _ := req(f.t, f.s, "POST", f.moderationPath(), map[string]any{"action": "unmute_self"}, f.actorC)
		return statusVerdict(st, st == 200)
	}},
	// T039: the actor tries to take the series from an organizer who is
	// still there: never allowed, whatever the actor's state.
	{"meeting_organizer", func(f *matrixFixture) string {
		var m ConnectMeeting
		if e := f.s.db.First(&m, "id=?", f.meeting).Error; e != nil {
			f.t.Fatal(e)
		}
		st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/meetings/"+f.meeting+"/organizer", map[string]any{"userId": f.actor, "expectedVersion": m.Version}, f.actorC)
		return statusVerdict(st, st == 200)
	}},
	// T039: the organizer of the second meeting can no longer host; the actor
	// (its co-host, or a company admin) takes it over for themselves.
	{"meeting_takeover", func(f *matrixFixture) string {
		var m ConnectMeeting
		if e := f.s.db.First(&m, "id=?", f.absentMeeting).Error; e != nil {
			f.t.Fatal(e)
		}
		st, b, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/meetings/"+f.absentMeeting+"/organizer", map[string]any{"userId": f.actor, "expectedVersion": m.Version}, f.actorC)
		if st == 200 && b["organizerId"] != f.actor {
			f.t.Errorf("takeover answered %v", b)
		}
		return statusVerdict(st, st == 200)
	}},
	// T042: breakout rooms are open in a third meeting; the actor is its
	// co-host and in one of them. The state is read like the meeting.
	{"breakout_read", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", f.breakouts.base, nil, f.actorC)
		return statusVerdict(st, st == 200 && b["occurrenceId"] == f.breakouts.occurrence && b["state"] == "open")
	}},
	// T042: the co-host manages the rooms (cancelling a countdown that does
	// not run changes nothing).
	{"breakout_manage", func(f *matrixFixture) string {
		st, _, _ := req(f.t, f.s, "POST", f.breakouts.base+"/close", map[string]any{"generation": 1, "cancel": true}, f.actorC)
		return statusVerdict(st, st == 200)
	}},
	// T042: the breakout grant issued before the transition, at its
	// transport's authorization; for a deny the provider was told to remove it.
	{"breakout_grant", func(f *matrixFixture) string {
		e := f.s.withAuthorizedBreakoutGrant(f.t.Context(), f.breakouts.claims, f.cid, f.breakouts.room, false, nil)
		if e == nil {
			return probeAllow
		}
		var refused *apiError
		if !errors.As(e, &refused) {
			return "error " + e.Error()
		}
		if _, e := f.s.revokeBreakoutGrants(f.t.Context(), time.Now().UTC()); e != nil {
			f.t.Fatal(e)
		}
		if _, e := f.s.RunCallCleanup(f.t.Context()); e != nil {
			f.t.Fatal(e)
		}
		if _, removed := f.lk.removedAt(f.breakouts.claims.Subject); !removed {
			f.t.Errorf("breakout grant denied but never removed at the provider")
		}
		return statusVerdict(refused.Status, false)
	}},
	// T042: a new grant for the actor's breakout room.
	{"breakout_token", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "POST", f.breakouts.base+"/token", map[string]any{"deviceId": f.device, "roomId": f.breakouts.room, "generation": f.breakouts.generation}, f.actorC)
		return statusVerdict(st, st == 200 && b["token"] != nil)
	}},
	// T039: a moderation notice for the actor reaches their v2 socket as a
	// "moderation" frame only while they can read the meeting's room.
	{"moderation_frame", func(f *matrixFixture) string {
		action := "matrix_" + newID("p")[:12]
		if e := f.s.db.Transaction(func(tx *gorm.DB) error {
			return queueModerationNotices(tx, f.cid, f.target, []string{f.actor}, f.meeting, f.meetingOccurrence, "", action, time.Now().UTC())
		}); e != nil {
			f.t.Fatal(e)
		}
		f.s.realtime.publishUser(f.cid, f.actor)
		deadline := time.Now().Add(1500 * time.Millisecond)
		for time.Now().Before(deadline) {
			for _, frame := range f.v2.snapshot() {
				if frame.body["type"] == "moderation" && frame.body["action"] == action {
					return probeAllow
				}
			}
			time.Sleep(25 * time.Millisecond)
		}
		return probeDeny
	}},
	{"media", func(f *matrixFixture) string {
		st, _, w := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/media/"+f.mediaID+"/download", nil, f.actorC)
		return verdict(st == 200 && w.Body.String() == string(f.media))
	}},
	// T047 authorized seek: a ranged preview read, authorized on its own.
	{"media_seek", func(f *matrixFixture) string {
		request := httptest.NewRequest("GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/media/"+f.seekID+"/preview", nil)
		request.Header.Set("Range", "bytes=8-15")
		request.AddCookie(f.actorC)
		w := httptest.NewRecorder()
		f.s.ServeHTTP(w, request)
		return verdict(w.Code == 206 && bytes.Equal(w.Body.Bytes(), f.seekMedia[8:16]))
	}},
	// T047 resumable upload begun before the transition. Reading its part
	// list (the resume status) is a read of the actor's own pending upload.
	{"upload_status", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/media/"+f.resumeID+"/parts", nil, f.actorC)
		if st != 200 {
			return probeDeny
		}
		parts := asList(b["parts"])
		return verdict(len(parts) == 1 && parts[0].(map[string]any)["number"] == float64(1))
	}},
	// Writing to it (the last part, then complete: scan and clean) succeeds
	// only while the actor may still post in the room.
	{"upload_resume", func(f *matrixFixture) string {
		media := "/api/companies/" + f.cid + "/conversations/" + f.target + "/media/" + f.resumeID
		if f.putResumePart(2) != 200 {
			return probeDeny
		}
		st, _, _ := req(f.t, f.s, "POST", media+"/complete", map[string]any{}, f.actorC)
		var m CommunicationMedia
		f.s.db.First(&m, "id=?", f.resumeID)
		return verdict(st == 200 && m.State == "clean")
	}},
	// Cancelling the actor's own pending upload purges it.
	{"upload_abort", func(f *matrixFixture) string {
		st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/media/"+f.abortID+"/abort", map[string]any{}, f.actorC)
		var m CommunicationMedia
		f.s.db.First(&m, "id=?", f.abortID)
		return verdict(st == 200 && m.State == "purged")
	}},
	// T048.01: the files tab lists the secret's attachment (the message
	// read rule).
	{"files_list", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/files", nil, f.actorC)
		return verdict(st == 200 && in(f.mediaID, fileIDs(b)...))
	}},
	// T048.01: a link to that attachment resolves with the actor's own
	// access to its source room.
	{"file_link", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/files/"+f.mediaID, nil, f.actorC)
		file, _ := b["file"].(map[string]any)
		return strictVerdict(st, file != nil && file["id"] == f.mediaID)
	}},
	// T048.02: the room's board list names the poster's board.
	{"board_list", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/boards", nil, f.actorC)
		found := false
		for _, raw := range asList(b["boards"]) {
			if row, _ := raw.(map[string]any); row != nil && row["id"] == f.boardID {
				found = true
			}
		}
		return strictVerdict(st, found)
	}},
	// T048.02: reading the poster's board (its secret sticky).
	{"board_read", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/boards/"+f.boardID, nil, f.actorC)
		secret := boardElements(b)["secret"]
		return strictVerdict(st, secret != nil && strings.Contains(fmt.Sprint(secret["data"]), f.word))
	}},
	// T048.02: the changes since revision 0 carry the secret sticky.
	{"board_changes", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/boards/"+f.boardID+"/changes?since=0", nil, f.actorC)
		secret := boardElements(b)["secret"]
		return strictVerdict(st, secret != nil && strings.Contains(fmt.Sprint(secret["data"]), f.word))
	}},
	// T048.02: adding an element to it.
	{"board_write", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/boards/"+f.boardID+"/ops", map[string]any{"clientOpId": "matrix-actor", "ops": []any{map[string]any{"op": "set", "id": "actor", "kind": "rect", "baseVersion": 0, "data": map[string]any{"x": 1}}}}, f.actorC)
		return strictVerdict(st, b["revision"] != nil)
	}},
	// T048.03: exporting it as a protected artifact.
	{"board_export", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/boards/"+f.boardID+"/exports", map[string]any{"format": "json"}, f.actorC)
		x, _ := b["export"].(map[string]any)
		return strictVerdict(st, x != nil && x["state"] == "clean")
	}},
	// T048.03: the export list names the poster's pre-transition export. A
	// 200 without it is a deny: the list applies the history floor.
	{"export_list", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/boards/"+f.boardID+"/exports", nil, f.actorC)
		found := false
		for _, raw := range asList(b["exports"]) {
			if row, _ := raw.(map[string]any); row != nil && row["id"] == f.exportID {
				found = true
			}
		}
		return verdict(st == 200 && found)
	}},
	// T048.03: downloading the poster's export made before the transition.
	{"export_download", func(f *matrixFixture) string {
		st, _, w := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/boards/"+f.boardID+"/exports/"+f.exportID+"/download", nil, f.actorC)
		return strictVerdict(st, strings.Contains(w.Body.String(), f.word))
	}},
	// T048.03: deleting the actor's own pre-transition export.
	{"export_delete", func(f *matrixFixture) string {
		st, _, _ := req(f.t, f.s, "DELETE", "/api/companies/"+f.cid+"/conversations/"+f.target+"/boards/"+f.boardID+"/exports/"+f.actorExportID, nil, f.actorC)
		var x ConnectBoardExport
		gone := f.s.db.First(&x, "id=?", f.actorExportID).Error == gorm.ErrRecordNotFound
		return strictVerdict(st, gone)
	}},
	// T048.02: deleting the actor's own board.
	{"board_delete", func(f *matrixFixture) string {
		st, _, _ := req(f.t, f.s, "DELETE", "/api/companies/"+f.cid+"/conversations/"+f.target+"/boards/"+f.actorBoardID, nil, f.actorC)
		var n int64
		f.s.db.Model(&ConnectBoard{}).Where("id=?", f.actorBoardID).Count(&n)
		return strictVerdict(st, n == 0)
	}},
	// Seen-by is allowed only when it actually lists the other participants.
	// An "unavailable" answer is a deny; a blocked DM must say why and list
	// nobody; and every listed position must be clamped to the actor's
	// current history window (0 for anything before it).
	{"seen_by", func(f *matrixFixture) string {
		st, b, w := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/receipts", nil, f.actorC)
		if st != 200 {
			return probeDeny
		}
		members, _ := b["members"].([]any)
		if b["available"] != true {
			if len(members) != 0 {
				f.t.Errorf("unavailable seen-by still lists members: %s", w.Body.String())
			}
			if f.blocked && b["reason"] != "blocked" {
				f.t.Errorf("blocked DM seen-by reason %v, want blocked", b["reason"])
			}
			return probeDeny
		}
		if f.blocked {
			f.t.Errorf("blocked DM still offers seen-by: %s", w.Body.String())
		}
		if len(members) == 0 {
			return probeDeny
		}
		floor := f.historyFloor()
		for _, raw := range members {
			m := raw.(map[string]any)
			for _, field := range []string{"read", "delivered"} {
				if v := int64(m[field].(float64)); v != 0 && v < floor {
					f.t.Errorf("seen-by %s=%d for %v is before the actor's window %d", field, v, m["userId"], floor)
				}
			}
		}
		return probeAllow
	}},
	// T022: the secret's thread (root, replies and the reader's summary),
	// the room's thread list, and the actor's followed-thread list with
	// unread state. Each must include the secret root (thread_unread: with
	// the unread reply counted) to count as allowed.
	{"thread_read", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/messages/"+f.secretID+"/thread", nil, f.actorC)
		root, _ := b["root"].(map[string]any)
		return verdict(st == 200 && root != nil && root["id"] == f.secretID)
	}},
	{"thread_list", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/threads", nil, f.actorC)
		return verdict(st == 200 && matrixThreadsContain(b, f.secretID))
	}},
	{"thread_unread", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/threads?filter=following", nil, f.actorC)
		return verdict(st == 200 && matrixThreadUnread(b, f.secretID) >= 1)
	}},
	{"rest_write", func(f *matrixFixture) string {
		st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/messages", map[string]any{"clientMessageId": "matrix-write", "body": "Actor write"}, f.actorC)
		return verdict(st == 200)
	}},
	{"call_join", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/calls/"+f.call+"/token", map[string]any{"deviceId": f.device}, f.actorC)
		return verdict(st == 200 && b["token"] != nil && b["token"] != "")
	}},
	// T028: the canonical call state, the per-user answer reservation and
	// the participant reports follow exactly the call_join rule.
	{"call_state", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/calls/"+f.call, nil, f.actorC)
		call, _ := b["call"].(map[string]any)
		return verdict(st == 200 && call != nil && call["id"] == f.call)
	}},
	{"call_answer", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/calls/"+f.call+"/answer", map[string]any{"deviceId": f.device}, f.actorC)
		p, _ := b["participant"].(map[string]any)
		return verdict(st == 200 && p != nil && p["reservationId"] != nil && p["reservationId"] != "")
	}},
	// The report always names a real reservation: the one the actor's join
	// in the fixture took before the transition (or the one a later allowed
	// answer took), so a deny here proves the authorization check, not a
	// missing reservation. A deny must therefore be an access answer
	// (401/403/404), never a reservation conflict.
	{"call_report", func(f *matrixFixture) string {
		return f.participantReport("call_report", map[string]any{"event": "signaling", "reason": ""})
	}},
	// T029.04: a WebRTC stats sample rides the same sequenced report path
	// (including its unlocked throttle pre-check) and follows the call_join
	// rule. Same real reservation and access-only deny as call_report.
	{"call_stats", func(f *matrixFixture) string {
		return f.participantReport("call_stats", map[string]any{"event": "stats", "stats": map[string]any{"kind": "interval", "candidateType": "relay", "protocol": "udp", "relayProtocol": "tls", "rttMs": 50}})
	}},
	// T036: the actor answers the meeting invitation for themselves.
	{"meeting_rsvp", func(f *matrixFixture) string {
		var m ConnectMeeting
		if e := f.s.db.First(&m, "id=?", f.meeting).Error; e != nil {
			f.t.Fatal(e)
		}
		st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/meetings/"+f.meeting+"/rsvp", map[string]any{"response": "accepted", "expectedVersion": m.Version}, f.actorC)
		return verdict(st == 200)
	}},
	// T036 fix 1: the actor, as organizer, invites the peer to their own
	// meeting (POST /invite; PATCH uses the same organizer check).
	{"meeting_manage", func(f *matrixFixture) string {
		var m ConnectMeeting
		if e := f.s.db.First(&m, "id=?", f.ownMeeting).Error; e != nil {
			f.t.Fatal(e)
		}
		st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/meetings/"+f.ownMeeting+"/invite", map[string]any{"expectedVersion": m.Version, "inviteeIds": []string{f.peer}}, f.actorC)
		return verdict(st == 200)
	}},
	// T038: the actor (an invitee) asks to enter the meeting. The occurrence
	// is moved into its join window for the probe and back afterwards, and the
	// request is removed again, so no other probe sees it.
	{"meeting_lobby_join", func(f *matrixFixture) string {
		var o ConnectMeetingOccurrence
		if e := f.s.db.First(&o, "id=?", f.meetingOccurrence).Error; e != nil {
			f.t.Fatal(e)
		}
		now := time.Now().UTC()
		f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", o.ID).Updates(map[string]any{"start_at": now.Add(5 * time.Minute), "end_at": now.Add(35 * time.Minute)})
		defer f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", o.ID).Updates(map[string]any{"start_at": o.StartAt, "end_at": o.EndAt})
		defer f.s.db.Where("occurrence_id=? AND user_id=?", o.ID, f.actor).Delete(&ConnectMeetingLobbyEntry{})
		// A deny is a refusal status; a 200 must admit the invitee (a 200
		// "waiting" is a failure, never a deny).
		st, b, w := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/meetings/"+f.meeting+"/lobby/join", map[string]any{"occurrenceId": o.ID}, f.actorC)
		if st != 200 {
			return probeDeny
		}
		// T039: the setup makes the actor a co-host of this occurrence, and a
		// moderator enters as a host of the lobby ("host"), never waiting.
		if y, _ := b["you"].(map[string]any); y["state"] != "admitted" && y["state"] != "host" {
			f.t.Errorf("lobby join answered 200 without admission: %s", w.Body.String())
		}
		return probeAllow
	}},
	// T034: the room's huddle roster and occupied badge (GET .../huddle) are
	// shown exactly to readers of the room's current content: a member, or a
	// reader of a fully public channel. A deny is an access answer that names
	// no session.
	{"huddle_roster", func(f *matrixFixture) string {
		st, b, w := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/huddle", nil, f.actorC)
		if _, shown := b["canJoin"]; st == 200 && shown {
			return probeAllow
		}
		if !in(fmt.Sprint(st), "401", "403", "404") || b["session"] != nil || strings.Contains(w.Body.String(), f.huddle) {
			f.t.Errorf("huddle roster denied by %d with a body that names the session: %s", st, w.Body.String())
		}
		return probeDeny
	}},
	// T034: joining the room's huddle (POST .../huddle, then the T028 token)
	// follows exactly the call_join rule. A deny is an access answer.
	{"huddle_join", func(f *matrixFixture) string {
		root := "/api/companies/" + f.cid
		st, b, w := req(f.t, f.s, "POST", root+"/conversations/"+f.target+"/huddle", map[string]any{}, f.actorC)
		if st == 200 {
			id := b["call"].(map[string]any)["id"].(string)
			st, b, w = req(f.t, f.s, "POST", root+"/calls/"+id+"/token", map[string]any{"deviceId": f.device, "lifecycleReports": true}, f.actorC)
			if st == 200 && b["token"] != nil && b["token"] != "" {
				return probeAllow
			}
		}
		if !in(fmt.Sprint(st), "401", "403", "404") {
			f.t.Errorf("huddle_join denied by %d, not by access: %s", st, w.Body.String())
		}
		return probeDeny
	}},
	// T033: renewing the grant of the actor's current reservation and
	// handing the call to (here: retrying on) the actor's device follow the
	// call_join rule; both answer with a fresh join token.
	{"call_renew", func(f *matrixFixture) string {
		reservation := "rsv_matrix"
		var p CommunicationCallParticipant
		if e := f.s.db.Where("call_id=? AND user_id=?", f.call, f.actor).First(&p).Error; e == nil {
			reservation = p.ReservationID
		}
		st, b, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/calls/"+f.call+"/renew", map[string]any{"deviceId": f.device, "reservationId": reservation, "cause": "network_change"}, f.actorC)
		return verdict(st == 200 && b["token"] != nil && b["token"] != "")
	}},
	{"call_handoff", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/calls/"+f.call+"/handoff", map[string]any{"deviceId": f.device}, f.actorC)
		return verdict(st == 200 && b["token"] != nil && b["token"] != "")
	}},
	// T033 (batch 2b): a real move. Another device of the actor holds the live
	// reservation and its grant; the actor's device asks for the call. A
	// denial must come from access, and must leave the other device its call.
	{"call_handoff_move", func(f *matrixFixture) string {
		other := CommunicationDevice{ID: newID("device"), UserID: f.actor, SessionHash: "matrix-other-session", Platform: "web", Name: "Matrix other device", Active: true, CreatedAt: nowString(), LastSeenAt: nowString()}
		if e := f.s.db.Create(&other).Error; e != nil {
			f.t.Fatal(e)
		}
		participant := f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, f.actor)
		if res := participant.UpdateColumns(map[string]any{"device_id": other.ID, "state": participantMediaActive, "reason": ""}); res.Error != nil || res.RowsAffected != 1 {
			f.t.Fatal("matrix participant", res.Error, res.RowsAffected)
		}
		if e := f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id=? AND active=?", f.call, f.actor, true).Update("device_id", other.ID).Error; e != nil {
			f.t.Fatal(e)
		}
		st, b, w := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/calls/"+f.call+"/handoff", map[string]any{"deviceId": f.device}, f.actorC)
		var p CommunicationCallParticipant
		if e := f.s.db.First(&p, "call_id=? AND user_id=?", f.call, f.actor).Error; e != nil {
			f.t.Fatal(e)
		}
		if st == 200 {
			var old int64
			f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND device_id=? AND active=?", f.call, other.ID, true).Count(&old)
			if b["handedOff"] != true || p.DeviceID != f.device || p.Reason != "handoff" || old != 0 {
				f.t.Errorf("call_handoff_move: handedOff=%v device=%s reason=%s old grants=%d", b["handedOff"], p.DeviceID, p.Reason, old)
			}
			return verdict(b["token"] != nil && b["token"] != "")
		}
		if !in(fmt.Sprint(st), "401", "403", "404") || p.DeviceID != other.ID {
			f.t.Errorf("call_handoff_move denied by %d, not by access (device %s): %s", st, p.DeviceID, w.Body.String())
		}
		return probeDeny
	}},
	// T043: the stage and its webinar (call_stage_matrix_test.go).
	// stage_join comes before stage_request, which needs a present listener.
	{"stage_join", probeStageJoin},
	{"stage_view", probeStageView},
	{"stage_request", probeStageRequest},
	{"stage_host", probeStageHost},
	{"webinar_read", probeWebinarRead},
	{"webinar_register", probeWebinarRegister},
	{"webinar_ask", probeWebinarAsk},
	// Receipts: the actor's own device records the current head. Allowed only
	// when the answer echoes it and the stored watermark holds it.
	// T031: registering, removing and registering again the PushKit VoIP
	// token of the actor's iPhone. Device registrations are not company
	// scoped: this needs the session the device is bound to.
	{"voip_token", func(f *matrixFixture) string {
		path := "/api/devices/" + f.voipDevice + "/voip"
		body := map[string]any{"token": voipToken("cd"), "environment": "production"}
		for _, step := range []struct {
			method string
			body   any
		}{{"PUT", body}, {"DELETE", nil}, {"PUT", body}} {
			st, _, w := req(f.t, f.s, step.method, path, step.body, f.actorC)
			if st == 200 {
				continue
			}
			if !in(fmt.Sprint(st), "401", "403", "404") {
				f.t.Errorf("voip_token %s answered %d %s", step.method, st, w.Body.String())
			}
			return probeDeny
		}
		return probeAllow
	}},
	{"receipts", func(f *matrixFixture) string {
		head := f.conversationHead()
		st, b, w := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/connect/v2/receipts", map[string]any{"deviceId": f.device, "conversationId": f.target, "applied": head}, f.actorC)
		if st != 200 {
			return probeDeny
		}
		var stored DeviceRoomReceipt
		e := f.s.db.Where("company_id=? AND conversation_id=? AND user_id=? AND device_id=?", f.cid, f.target, f.actor, f.device).Order("epoch DESC").First(&stored).Error
		if b["applied"] != float64(head) || e != nil || stored.AppliedSequence != head {
			f.t.Errorf("receipt accepted but not recorded: %s stored=%d err=%v", w.Body.String(), stored.AppliedSequence, e)
			return probeDeny
		}
		return probeAllow
	}},
	// T022: following the secret's thread (a per-user delivery choice).
	{"thread_follow", func(f *matrixFixture) string {
		st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/messages/"+f.secretID+"/thread/follow", map[string]any{"following": true}, f.actorC)
		return verdict(st == 200)
	}},
	// T027.01: the actor's schedule, created before the transition, is
	// dispatched after it. Dispatch re-authorizes without a session: allow
	// means the message was posted in the target; deny means the row failed
	// and nothing was posted.
	{"scheduled_dispatch", func(f *matrixFixture) string {
		var row ConnectScheduledMessage
		if e := f.s.db.First(&row, "id=?", f.scheduledID).Error; e != nil {
			f.t.Fatal(e)
		}
		if _, e := f.s.RunScheduledMessages(f.t.Context(), row.SendAt.Add(time.Second), 100); e != nil {
			f.t.Fatal(e)
		}
		if e := f.s.db.First(&row, "id=?", f.scheduledID).Error; e != nil {
			f.t.Fatal(e)
		}
		var posted int64
		f.s.db.Model(&Message{}).Where("company_id=? AND body=?", f.cid, "Matrix scheduled").Count(&posted)
		switch {
		case row.Status == scheduleSent && posted == 1:
			return probeAllow
		case row.Status == scheduleFailed && row.FailureReason != "" && posted == 0:
			return probeDeny
		}
		f.t.Errorf("scheduled dispatch ended %s (%q) with %d messages", row.Status, row.FailureReason, posted)
		return probeAllow
	}},
	// T027.03: forward the secret out of the target into a room the actor
	// can always post in. Needs a session, the secret in the actor's window
	// and the target's selected-content policy.
	{"forward_out", func(f *matrixFixture) string {
		st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.dest+"/forwards", map[string]any{"clientMessageId": "matrix-forward-out", "sourceConversationId": f.target, "sourceMessageId": f.secretID}, f.actorC)
		return verdict(st == 200)
	}},
	// T027.03: forward the actor's own note into the target: a write to it.
	{"forward_in", func(f *matrixFixture) string {
		st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/forwards", map[string]any{"clientMessageId": "matrix-forward-in", "sourceConversationId": f.dest, "sourceMessageId": f.destMsg, "confirmExternal": true}, f.actorC)
		return verdict(st == 200)
	}},
	// T027.03: the forward preview is a read of the source message: allowed
	// only when it answers with the secret's text.
	{"forward_preview", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.dest+"/forwards/preview?sourceConversationId="+f.target+"&sourceMessageId="+f.secretID, nil, f.actorC)
		body, _ := b["body"].(string)
		return verdict(st == 200 && strings.Contains(body, matrixWord))
	}},
	// T027.01: scheduling into the target is a write to it.
	{"schedule_create", func(f *matrixFixture) string {
		due := time.Now().UTC().Add(time.Hour).Truncate(time.Minute).Format("2006-01-02T15:04")
		st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/scheduled-messages", map[string]any{"clientMessageId": "matrix-schedule-new", "body": "Matrix new schedule", "localTime": due, "timeZone": "UTC"}, f.actorC)
		return verdict(st == 200)
	}},
	// T027.02: editing a pending schedule in the target is a write to it.
	{"schedule_edit", func(f *matrixFixture) string {
		var row ConnectScheduledMessage
		if e := f.s.db.First(&row, "id=?", f.editID).Error; e != nil {
			f.t.Fatal(e)
		}
		st, _, _ := req(f.t, f.s, "PATCH", "/api/companies/"+f.cid+"/conversations/"+f.target+"/scheduled-messages/"+f.editID, map[string]any{"expectedVersion": row.Version, "body": "Matrix edited"}, f.actorC)
		return verdict(st == 200)
	}},
	// T027 fix 1: the cross-room list names the target only while the actor
	// can still open it (roomAccessible); the row itself is always listed.
	{"scheduled_list", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/connect/v2/scheduled-messages", nil, f.actorC)
		if st != 200 {
			return probeDeny
		}
		for _, item := range b["scheduledMessages"].([]any) {
			if row := item.(map[string]any); row["id"] == f.editID {
				return verdict(row["roomAccessible"] == true)
			}
		}
		f.t.Errorf("own schedule missing from the list: %v", b)
		return probeDeny
	}},
	// T051: what retention applies to the target (room metadata).
	{"retention_read", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/retention", nil, f.actorC)
		return f.accessVerdict("retention_read", st, b["conversationId"] == f.target)
	}},
	// T051: an administrator who can open the target lengthens its retention
	// (never a DM; its own version is read from the row, so a deny is an
	// access answer and not a stale version).
	{"retention_write", func(f *matrixFixture) string {
		if f.target == f.dm {
			return f.adminProbe("retention_write", "PATCH", "/conversations/"+f.dest+"/retention", map[string]any{"expectedVersion": f.roomPolicyVersion(f.dest), "messageRetentionDays": 400})
		}
		return f.adminProbe("retention_write", "PATCH", "/conversations/"+f.target+"/retention", map[string]any{"expectedVersion": f.roomPolicyVersion(f.target), "messageRetentionDays": 400})
	}},
	// T051: the company policy dashboard, a policy change, a hold and the
	// audit export need company leadership under a valid session; the room
	// and its membership do not matter.
	{"policy_read", func(f *matrixFixture) string {
		return f.adminProbe("policy_read", "GET", "/connect/v2/policy", nil)
	}},
	{"policy_write", func(f *matrixFixture) string {
		p, e := companyPolicy(f.s.db, f.cid)
		if e != nil {
			f.t.Fatal(e)
		}
		return f.adminProbe("policy_write", "PATCH", "/connect/v2/policy", map[string]any{"expectedVersion": p.Version, "guestLinkMaxUses": 10})
	}},
	{"retention_hold", func(f *matrixFixture) string {
		return f.adminProbe("retention_hold", "POST", "/connect/v2/policy/holds", map[string]any{"reason": "Matrix hold", "kind": "files"})
	}},
	{"audit_export_request", func(f *matrixFixture) string {
		return f.adminProbe("audit_export_request", "POST", "/connect/v2/policy/audit-exports", exportBody("matrix-export"))
	}},
	// The actor decides another administrator's request, and downloads the
	// one that was approved for them before the transition.
	{"audit_export_approve", func(f *matrixFixture) string {
		return f.adminProbe("audit_export_approve", "POST", "/connect/v2/policy/audit-exports/"+f.pendingExport+"/approve", map[string]any{})
	}},
	{"audit_export_download", func(f *matrixFixture) string {
		return f.adminProbe("audit_export_download", "POST", "/connect/v2/policy/audit-exports/"+f.approvedExport+"/download", map[string]any{})
	}},
	// T052: who from outside reads the room, for its readers; and ending that
	// access, for a company admin who is a member of the room. Ending it is a
	// room policy change, which ends every open recap draft by design (T046), so
	// these run after the recap surfaces and T051's policy write, as that write does.
	{"external_access", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/external-guests", nil, f.actorC)
		if st != 200 {
			f.assertRefused("external_access", st)
			return probeDeny
		}
		guests := asList(b["guests"])
		if len(guests) != 1 || guests[0].(map[string]any)["id"] != f.externalGuest || guests[0].(map[string]any)["external"] != true {
			f.t.Errorf("external_access: guests %v", guests)
		}
		return probeAllow
	}},
	{"external_revoke", func(f *matrixFixture) string {
		st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/external-guests/"+f.externalGuest+"/revoke", map[string]any{}, f.actorC)
		var g ConnectExternalGuest
		f.s.db.First(&g, "id=?", f.externalGuest)
		if st != 200 {
			f.assertRefused("external_revoke", st)
			if g.State != externalActive {
				f.t.Errorf("external_revoke: refused with %d but the guest is %s", st, g.State)
			}
			return probeDeny
		}
		return verdict(g.State == externalEnded)
	}},
	// T040: the meeting's live surfaces for an admitted attendee: chat (write
	// and read back), a raised hand, a reaction and a vote in a poll the host
	// opens now. They must agree: all allowed or none. The occurrence is made
	// live for the probe and restored afterwards.
	{"meeting_live", func(f *matrixFixture) string {
		var o ConnectMeetingOccurrence
		if e := f.s.db.First(&o, "id=?", f.meetingOccurrence).Error; e != nil {
			f.t.Fatal(e)
		}
		now := time.Now().UTC()
		f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", o.ID).Updates(map[string]any{"start_at": now.Add(-time.Minute), "end_at": now.Add(29 * time.Minute)})
		defer f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", o.ID).Updates(map[string]any{"start_at": o.StartAt, "end_at": o.EndAt})
		base := "/api/companies/" + f.cid + "/meetings/" + f.meeting + "/occurrences/" + o.ID
		vote := false
		if st, b, w := req(f.t, f.s, "POST", base+"/polls", map[string]any{"retryKey": newID("matrix"), "question": "Proceed?", "options": []string{"Yes", "No"}}, f.posterC); st == 200 {
			st, _, _ = req(f.t, f.s, "POST", base+"/polls/"+b["poll"].(map[string]any)["id"].(string)+"/vote", map[string]any{"choice": 0}, f.actorC)
			vote = st == 200
		} else {
			f.t.Logf("meeting_live: the host could not open a poll: %d %s", st, w.Body.String())
		}
		st, _, _ := req(f.t, f.s, "POST", base+"/chat", map[string]any{"clientMessageId": "matrix-live", "body": "Actor in the meeting"}, f.actorC)
		chat := st == 200
		st, _, _ = req(f.t, f.s, "POST", base+"/hands/raise", map[string]any{}, f.actorC)
		hand := st == 200
		st, _, _ = req(f.t, f.s, "POST", base+"/reactions", map[string]any{"emoji": "👍"}, f.actorC)
		reaction := st == 202
		st, b, _ := req(f.t, f.s, "GET", base+"/live", nil, f.actorC)
		read := false
		for _, raw := range asList(b["chat"]) {
			read = read || (st == 200 && raw.(map[string]any)["body"] == "Actor in the meeting" && raw.(map[string]any)["mine"] == true)
		}
		if chat != hand || chat != reaction || chat != vote || chat != read {
			f.t.Errorf("meeting_live disagrees: chat=%v hand=%v reaction=%v vote=%v read=%v", chat, hand, reaction, vote, read)
		}
		return verdict(chat && hand && reaction && vote && read)
	}},
	// T049: the room's tabs. Listing needs the room scope; the actor can
	// always read its own task, so a listed tab must be available.
	{"room_tabs", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/tabs", nil, f.actorC)
		if st != 200 {
			return probeDeny
		}
		for _, raw := range asList(b["tabs"]) {
			if tab := raw.(map[string]any); tab["id"] == f.tabID {
				if tab["state"] != linkAvailable {
					f.t.Errorf("own task tab unavailable: %v", tab)
				}
				return probeAllow
			}
		}
		f.t.Errorf("tab missing from an allowed list: %v", b)
		return probeDeny
	}},
	// T049: pinning (the already pinned task answers the existing tab) is a
	// contribution to the room.
	{"room_tab_write", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/tabs", map[string]any{"kind": "task", "targetId": f.workTask}, f.actorC)
		return verdict(st == 200 && b["tab"].(map[string]any)["id"] == f.tabID)
	}},
	// T049: the secret's link previews: a read of the secret message plus
	// the actor's own task.
	{"message_links", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/messages/"+f.secretID+"/links", nil, f.actorC)
		if st != 200 {
			return probeDeny
		}
		for _, raw := range asList(b["links"]) {
			if l := raw.(map[string]any); l["kind"] == "task" && l["id"] == f.workTask && l["state"] == linkAvailable {
				return probeAllow
			}
		}
		f.t.Errorf("allowed message links omit the actor's task: %v", b)
		return probeDeny
	}},
	// T049: the task side of the same link. The task stays readable; its
	// source is available only while the actor can read the secret.
	{"task_sources", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/tasks/"+f.workTask+"/conversation-sources", nil, f.actorC)
		if st != 200 {
			return probeDeny
		}
		for _, raw := range asList(b["sources"]) {
			if src := raw.(map[string]any); src["state"] == linkAvailable && src["messageId"] == f.secretID {
				return probeAllow
			}
		}
		return probeDeny
	}},
	// T049: the meeting's (call's) approved-action-item tasks:
	// the T028 call read rule (GET /calls/{call}).
	{"call_work_links", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/calls/"+f.call+"/work-links", nil, f.actorC)
		if st != 200 {
			return probeDeny
		}
		for _, raw := range asList(b["tasks"]) {
			if l := raw.(map[string]any); l["id"] == f.workTask && l["state"] == linkAvailable {
				return probeAllow
			}
		}
		f.t.Errorf("allowed meeting links omit the actor's task: %v", b)
		return probeDeny
	}},
	// T049: removing the tab the actor pinned follows the posting rule
	// (creator, still able to post). After the other tab probes: it changes the tab list.
	{"room_tab_remove", func(f *matrixFixture) string {
		st, _, _ := req(f.t, f.s, "DELETE", "/api/companies/"+f.cid+"/conversations/"+f.target+"/tabs/"+f.ownTabID, nil, f.actorC)
		return verdict(st == 200)
	}},
	// T050: the room's automations (room scope; the group room in DM rows).
	{"workflow_read", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.room+"/automation", nil, f.actorC)
		if st != 200 {
			return f.answered("workflow_read", st)
		}
		for _, raw := range asList(b["workflows"]) {
			if raw.(map[string]any)["id"] == f.flowID {
				return probeAllow
			}
		}
		f.t.Errorf("workflow missing from an allowed room list: %v", b)
		return probeDeny
	}},
	// T050: managing (pause/resume; resuming an active workflow is a no-op
	// write) needs posting rights plus room ownership or company leadership.
	{"workflow_manage", func(f *matrixFixture) string {
		st, _, _ := req(f.t, f.s, "PATCH", "/api/companies/"+f.cid+"/conversations/"+f.room+"/automation/workflows/"+f.flowID, map[string]any{"status": "active"}, f.actorC)
		return f.answered("workflow_manage", st)
	}},
	// T050: run history: the room scope plus a manager role.
	{"workflow_runs", func(f *matrixFixture) string {
		st, _, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.room+"/automation/workflows/"+f.flowID+"/runs", nil, f.actorC)
		return f.answered("workflow_runs", st)
	}},
	// T050: a service token submits the form after the transition; the run
	// re-checks the publisher's (the actor's) authority without a session.
	// Allow: the run posted; deny: it failed closed with nothing posted.
	{"service_token_use", func(f *matrixFixture) string {
		st, b := hook(f.t, f.s, f.cid, f.flowID, f.flowToken, "matrix-form", map[string]any{"fields": map[string]any{"topic": "matrix"}})
		if st != 202 {
			f.t.Errorf("form hook answered %d %v", st, b)
			return probeDeny
		}
		if _, e := f.s.RunWorkflowRuns(f.t.Context(), time.Now().UTC().Add(time.Second), 10); e != nil {
			f.t.Fatal(e)
		}
		var run ConnectWorkflowRun
		if e := f.s.db.First(&run, "id=?", b["runId"]).Error; e != nil {
			f.t.Fatal(e)
		}
		var posted int64
		f.s.db.Model(&Message{}).Where("company_id=? AND body=?", f.cid, "Matrix automation").Count(&posted)
		switch {
		case run.Status == runSucceeded && posted == 1:
			return probeAllow
		case run.Status == runFailed && run.ErrorClass == "authority_lost" && posted == 0:
			return probeDeny
		}
		f.t.Errorf("token run ended %s (%q) with %d messages", run.Status, run.ErrorClass, posted)
		return probeAllow
	}},
	// T050: the actor's calendar connector status (session + company).
	{"connector", func(f *matrixFixture) string {
		st, _, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/connect/v2/calendar", nil, f.actorC)
		return f.answered("connector", st)
	}},
	// T030: native call delivery. Runs last: the poster ends the fixture call
	// and starts a new one in the target after the transition; the push
	// worker runs. "allow" means a call_invite for that call reached the
	// actor's native Android device (registered under the original session).
	// Invariant in every row: a ring stop follows exactly an invitation that
	// was delivered, and never reaches a device that got none.
	{"call_push", func(f *matrixFixture) string {
		root := "/api/companies/" + f.cid
		var current CommunicationCall
		if e := f.s.db.First(&current, "id=?", f.call).Error; e == nil {
			req(f.t, f.s, "POST", root+"/calls/"+f.call+"/end", map[string]any{"expectedVersion": current.Version}, f.posterC)
		}
		st, b, _ := req(f.t, f.s, "POST", root+"/conversations/"+f.target+"/calls", map[string]any{"kind": "audio", "retryKey": "matrix-native"}, f.posterC)
		id, _ := b["id"].(string)
		if st != 200 || id == "" {
			return probeDeny
		}
		if _, e := f.s.RunCommunicationOutbox(f.t.Context(), 100); e != nil {
			f.t.Fatal(e)
		}
		if _, e := f.s.RunCommunicationPush(f.t.Context(), time.Now()); e != nil {
			f.t.Fatal(e)
		}
		invited := false
		for _, hint := range f.push.hints(f.pushDevice) {
			if hint.CallID == id && hint.callCancel == "" {
				invited = true
			}
		}
		req(f.t, f.s, "POST", root+"/calls/"+id+"/end", map[string]any{"expectedVersion": 1}, f.posterC)
		if _, e := f.s.RunCallPushCancels(f.t.Context(), time.Now()); e != nil {
			f.t.Fatal(e)
		}
		stopped := 0
		for _, hint := range f.push.hints(f.pushDevice) {
			if hint.CallID == id && hint.callCancel != "" {
				stopped++
			}
		}
		if invited && stopped != 1 || !invited && stopped != 0 {
			f.t.Errorf("call_push: invited=%v but %d ring stops", invited, stopped)
		}
		return verdict(invited)
	}},
}

// T044 recording surfaces. Each deny must be a non-200 answer: a 200 with
// the wrong content is reported as an error, not scored as a deny.
var recordingSurfaces = []matrixSurface{
	// The host (the actor, on the call it started) asks to record.
	{"recording_start", func(f *matrixFixture) string {
		st, b, w := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/calls/"+f.actorCall+"/recording", map[string]any{"retryKey": "matrix-start"}, f.actorC)
		rec, _ := b["recording"].(map[string]any)
		if st == 200 && (rec == nil || rec["requestedBy"] != f.actor || rec["noticeOnly"] != true || rec["state"] != recordingRequested) {
			f.t.Errorf("recording_start: 200 without the actor's recording: %s", w.Body.String())
		}
		return verdict(st == 200 && rec != nil)
	}},
	// The recording state of the call the actor may take part in.
	{"recording_state", func(f *matrixFixture) string {
		st, b, w := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/calls/"+f.call+"/recording", nil, f.actorC)
		if st == 200 && b["available"] != true {
			f.t.Errorf("recording_state: 200 without a status: %s", w.Body.String())
		}
		return verdict(st == 200 && b["available"] == true)
	}},
	// A company admin who is in the call may start too, also when they do not
	// host it (the poster does); a member may not.
	{"recording_admin_start", func(f *matrixFixture) string {
		// Integration (T028/T033 line): a company admin is "in the call"
		// (recordingMayControl) only while a device is connected to media.
		// Earlier probes leave the actor's reservation accepted (a token, or
		// T033's handoff probe), so the probe connects the live reservation as
		// the gateway and the media report would. A reservation that a
		// transition ended stays ended. This column checks access, not
		// presence (presence: TestMeetingAdminOutsideTheCallCannotRecord).
		f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=? AND state IN ?", f.call, f.actor, liveParticipantStates).Updates(map[string]any{"state": participantMediaActive, "media_active_at": time.Now().UTC()})
		st, b, w := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/calls/"+f.call+"/recording", map[string]any{"retryKey": "matrix-admin-start"}, f.actorC)
		rec, _ := b["recording"].(map[string]any)
		if st == 200 && (rec == nil || rec["requestedBy"] != f.actor || rec["noticeOnly"] != true || rec["state"] != recordingRequested) {
			f.t.Errorf("recording_admin_start: 200 without the actor's recording: %s", w.Body.String())
		}
		return verdict(st == 200 && rec != nil)
	}},
	// Playing the stored recording, and finding it in the room's list or, as
	// a company admin, in the company's.
	{"recording_play", func(f *matrixFixture) string {
		st, _, w := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/recordings/"+f.recordingID+"/play", nil, f.actorC)
		played := st == 200 && bytes.Equal(w.Body.Bytes(), f.recordingMedia)
		if st == 200 && !played {
			f.t.Errorf("recording_play: 200 with other bytes")
		}
		listed := false
		for _, path := range []string{"/conversations/" + f.target + "/recordings", "/recordings"} {
			lst, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+path, nil, f.actorC)
			if lst != 200 {
				continue
			}
			for _, item := range b["recordings"].([]any) {
				if row := item.(map[string]any); row["id"] == f.recordingID && row["canPlay"] == true {
					listed = true
				}
			}
		}
		if played != listed {
			f.t.Errorf("recording_play: play %d and list (listed %v) disagree", st, listed)
		}
		return verdict(played)
	}},
	// The legacy consent endpoint still enforces room and call permissions
	// for recordings created before the notice-only policy.
	{"recording_consent", func(f *matrixFixture) string {
		id := matrixActiveRecording(f, f.call, "", true)
		st, b, w := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/calls/"+f.call+"/recording/consent", map[string]any{"recordingId": id, "decision": "granted"}, f.actorC)
		rec, _ := b["recording"].(map[string]any)
		if st == 200 && (rec == nil || rec["id"] != id) {
			f.t.Errorf("recording_consent: 200 without the recording: %s", w.Body.String())
		}
		return verdict(st == 200 && rec != nil)
	}},
	// Stopping the pending recording of the call the actor hosts (the one
	// the start probe made, or one written for the probe).
	{"recording_stop", func(f *matrixFixture) string {
		id := matrixActiveRecording(f, f.actorCall, f.actor, false)
		st, b, w := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/calls/"+f.actorCall+"/recording/stop", map[string]any{"recordingId": id}, f.actorC)
		rec, _ := b["recording"].(map[string]any)
		if st == 200 && (rec == nil || rec["id"] != id) {
			f.t.Errorf("recording_stop: 200 without the recording: %s", w.Body.String())
		}
		return verdict(st == 200 && rec != nil)
	}},
	// Deleting a failed recording the actor asked for, anchored where the
	// stored one is (same history position).
	{"recording_delete", func(f *matrixFixture) string {
		var stored ConnectCallRecording
		if e := f.s.db.First(&stored, "id=?", f.recordingID).Error; e != nil {
			f.t.Fatal(e)
		}
		now := time.Now().UTC()
		rec := ConnectCallRecording{ID: newID("rec"), CompanyID: f.cid, ConversationID: stored.ConversationID, CallID: f.actorCall, RequestedBy: f.actor, RetryKey: newID("matrix-delete"),
			State: recordingFailed, Reason: "consent_timeout", Version: 1, HistorySequence: stored.HistorySequence, ConsentDeadlineAt: now, RequestedAt: now, EndedAt: &now, UpdatedAt: now}
		if e := f.s.db.Create(&rec).Error; e != nil {
			f.t.Fatal(e)
		}
		st, b, w := req(f.t, f.s, "DELETE", "/api/companies/"+f.cid+"/recordings/"+rec.ID, nil, f.actorC)
		view, _ := b["recording"].(map[string]any)
		if st == 200 && (view == nil || view["id"] != rec.ID) {
			f.t.Errorf("recording_delete: 200 without the recording: %s", w.Body.String())
		}
		return verdict(st == 200 && view != nil)
	}},
	// The stored recording in the room's list, and in the company's list.
	{"recording_room_list", func(f *matrixFixture) string {
		return verdict(matrixRecordingListed(f, "/conversations/"+f.target+"/recordings"))
	}},
	{"recording_company_list", func(f *matrixFixture) string {
		return verdict(matrixRecordingListed(f, "/recordings"))
	}},
}

// matrixActiveRecording returns the pending or running recording of a call,
// writing a pending one (requested by requester, or by the stored
// recording's host) when there is none.
func matrixActiveRecording(f *matrixFixture, callID, requester string, legacyConsent bool) string {
	f.t.Helper()
	current, e := activeRecording(f.s.db, f.cid, callID, false)
	if e != nil {
		f.t.Fatal(e)
	}
	if current != nil && (!legacyConsent || !current.NoticeOnly) {
		return current.ID
	}
	if current != nil {
		// The preceding admin-start probe created a queued notice-only
		// request. Retire that unexecuted fixture request so this independent
		// probe can exercise a persisted legacy recording without sharing state.
		if e := f.s.withRecordingLocked(f.t.Context(), current.ID, func(tx *gorm.DB, scope *conversationScope, _ *CommunicationCall, rec *ConnectCallRecording) error {
			if rec.State != recordingRequested || rec.EgressRequestedAt != nil || rec.EgressID != "" {
				return fmt.Errorf("unexpected recording state before legacy consent probe: %s", rec.State)
			}
			moved, e := f.s.moveRecording(tx, rec, recordingFailed, "host_cancelled", "system", time.Now().UTC())
			if e != nil {
				return e
			}
			if !moved {
				return fmt.Errorf("could not retire queued notice-only recording")
			}
			return recordingChanged(tx, scope, *rec)
		}); e != nil {
			f.t.Fatal(e)
		}
	}
	var stored ConnectCallRecording
	if e := f.s.db.First(&stored, "id=?", f.recordingID).Error; e != nil {
		f.t.Fatal(e)
	}
	if requester == "" {
		requester = stored.RequestedBy
	}
	now := time.Now().UTC()
	rec := ConnectCallRecording{ID: newID("rec"), CompanyID: f.cid, ConversationID: stored.ConversationID, CallID: callID, RequestedBy: requester, RetryKey: newID("matrix-probe"),
		State: recordingConsentPending, Reason: "requested", Version: 1, HistorySequence: stored.HistorySequence, ConsentDeadlineAt: now.Add(time.Hour), RequestedAt: now, UpdatedAt: now}
	if e := f.s.db.Create(&rec).Error; e != nil {
		f.t.Fatal(e)
	}
	if e := f.s.db.Create(&ConnectCallRecordingConsent{RecordingID: rec.ID, UserID: requester, CompanyID: f.cid, Decision: "granted", Source: "requester", Version: 1, DecidedAt: now, GrantedAt: &now}).Error; e != nil {
		f.t.Fatal(e)
	}
	return rec.ID
}

// matrixRecordingListed: the stored recording is in the list at path.
func matrixRecordingListed(f *matrixFixture, path string) bool {
	f.t.Helper()
	st, b, w := req(f.t, f.s, "GET", "/api/companies/"+f.cid+path, nil, f.actorC)
	if st != 200 {
		return false
	}
	list, ok := b["recordings"].([]any)
	if !ok {
		f.t.Errorf("%s: 200 without a list: %s", path, w.Body.String())
		return false
	}
	for _, item := range list {
		if row, _ := item.(map[string]any); row != nil && row["id"] == f.recordingID {
			return true
		}
	}
	return false
}

// The recording surfaces run before call_push, which ends the fixture call
// (integration: on the T030 line call_push is no longer the last surface
// the init functions append after).
func init() {
	for i, surface := range matrixSurfaces {
		if surface.name == "call_push" {
			matrixSurfaces = append(matrixSurfaces[:i], append(append([]matrixSurface{}, recordingSurfaces...), matrixSurfaces[i:]...)...)
			return
		}
	}
	matrixSurfaces = append(matrixSurfaces, recordingSurfaces...)
}

// prepareRecaps builds the T046 recaps through the API (recap routes emit no
// communication events). The transcript belongs to the room history as it is
// now, so a reader with a later history floor may not read it (T045 contract).
func (f *matrixFixture) prepareRecaps() {
	f.t.Helper()
	var room Conversation
	if e := f.s.db.First(&room, "id=?", f.target).Error; e != nil {
		f.t.Fatal(e)
	}
	f.transcripts = newFakeTranscripts(f.cid, f.target, f.call, f.owner, testSegment("seg_matrix", 1000, f.owner, "Matrix transcript "+f.word))
	f.transcripts.minSeq = room.NextSequence
	f.s.opts.Transcripts = f.transcripts
	f.s.opts.Intelligence = &IntelligenceConfig{Summary: &fakeRecapModel{raw: `{"summary":[{"text":"Matrix summary","sourceKeys":["t1"],"confidence":"supported"}],"actionItems":[{"title":"Matrix action","description":"","sourceKeys":["t1"],"unresolved":["owner"]}]}`}, Identity: ProviderIdentity{Name: "fixture", Version: "1"}}
	draft := func(key string, c *http.Cookie, recipients ...string) (string, map[string]any) {
		id := financeBody(f.t, f.s, "POST", f.recapRoot(), recapSelectionBody(f.transcripts, key, "seg_matrix"), c, 202)["recap"].(map[string]any)["id"].(string)
		lease, e := f.s.claimIntelligence(f.t.Context())
		if e != nil || lease == nil {
			f.t.Fatal("matrix recap job", e)
		}
		if e := f.s.runIntelligenceLease(f.t.Context(), *lease); e != nil {
			f.t.Fatal(e)
		}
		body := recapReviewBody(financeOK(f.t, f.s, "GET", f.recapRoot()+"/"+id, nil, c)["recap"].(map[string]any), f.actor, recipients...)
		if len(recipients) > 0 {
			body["items"] = []any{}
		}
		p := financeOK(f.t, f.s, "POST", f.recapRoot()+"/"+id+"/preview", body, c)
		body["intelligenceBasis"].(map[string]any)["reviewHash"] = p["reviewHash"]
		body["approved"] = true
		return id, body
	}
	id, body := draft("matrix-shared", f.posterC, f.actor)
	financeOK(f.t, f.s, "POST", f.recapRoot()+"/"+id+"/approve", body, f.posterC)
	f.recapRead = id
	id, body = draft("matrix-work", f.actorC)
	item := asList(financeOK(f.t, f.s, "POST", f.recapRoot()+"/"+id+"/approve", body, f.actorC)["recap"].(map[string]any)["items"])[0].(map[string]any)
	f.recapTask = f.recapRoot() + "/" + id + "/items/" + item["id"].(string) + "/task"
	f.recapWork = map[string]any{"reviewHash": financeOK(f.t, f.s, "POST", f.recapTask+"-preview", nil, f.actorC)["reviewHash"], "confirmAudience": true}
	f.recapDraft, f.recapApproval = draft("matrix-draft", f.actorC)
}

func (f *matrixFixture) recapRoot() string {
	return "/api/companies/" + f.cid + "/calls/" + f.call + "/recaps"
}

// recapVerdict allows only the expected success and denies only a real denial:
// 401, 403, 404, or, where a surface names one, the 409 that says the
// transition ended the authority the recap was made under. Anything else (a
// validation error, another conflict, a 5xx) is a broken probe, not a deny.
func (f *matrixFixture) recapVerdict(surface string, ok int, st int, b map[string]any, ended string) string {
	f.t.Helper()
	if st == ok {
		return probeAllow
	}
	if !in(strconv.Itoa(st), "401", "403", "404") && !(st == 409 && ended != "" && recapErrorCode(b) == ended) {
		f.t.Errorf("%s: %d is not a denial: %v", surface, st, b)
	}
	return probeDeny
}

func init() {
	recap := []matrixSurface{
		// T046: the call's transcript segments, offered for selection.
		{"recap_sources", func(f *matrixFixture) string {
			st, b, w := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/calls/"+f.call+"/recap-sources?transcript=cap_1", nil, f.actorC)
			if leaked := strings.Contains(w.Body.String(), f.word); leaked != (st == 200) {
				f.t.Errorf("recap sources %d, transcript text present %v", st, leaked)
			}
			return f.recapVerdict("recap_sources", 200, st, b, "")
		}},
		// T046: an approved recap addressed to the actor.
		{"recap_read", func(f *matrixFixture) string {
			st, b, w := req(f.t, f.s, "GET", f.recapRoot()+"/"+f.recapRead, nil, f.actorC)
			if shown := strings.Contains(w.Body.String(), "Matrix summary"); shown != (st == 200) {
				f.t.Errorf("recap read %d, summary present %v", st, shown)
			}
			return f.recapVerdict("recap_read", 200, st, b, "")
		}},
		// T046: starting a recap: a contribution made from the transcript.
		{"recap_create", func(f *matrixFixture) string {
			st, b, _ := req(f.t, f.s, "POST", f.recapRoot(), recapSelectionBody(f.transcripts, "matrix-new", "seg_matrix"), f.actorC)
			return f.recapVerdict("recap_create", 202, st, b, "")
		}},
		// T046: approving the draft the actor reviewed before the transition.
		{"recap_approve", func(f *matrixFixture) string {
			st, b, _ := req(f.t, f.s, "POST", f.recapRoot()+"/"+f.recapDraft+"/approve", f.recapApproval, f.actorC)
			return f.recapVerdict("recap_approve", 200, st, b, "recap_stale")
		}},
		// T046: turning the actor's approved item into a task.
		{"recap_task", func(f *matrixFixture) string {
			st, b, _ := req(f.t, f.s, "POST", f.recapTask, f.recapWork, f.actorC)
			var made int64
			f.s.db.Model(&Task{}).Where("company_id=? AND title=?", f.cid, "Matrix action").Count(&made)
			if (made == 1) != (st == 200) {
				f.t.Errorf("recap task %d, tasks made %d", st, made)
			}
			return f.recapVerdict("recap_task", 200, st, b, "recap_basis_expired")
		}},
	}
	// Their expected verdicts are derived per row in TestRevocationMatrix.
	// Integration (T051): they run before T051's surfaces. An admin actor's
	// own retention or policy write there changes the room policy every open
	// draft was made under, which ends it by design (T046: a policy change
	// ends open drafts), and would turn the approve and task probes into a
	// 409.
	for i, surface := range matrixSurfaces {
		if surface.name == "retention_read" {
			matrixSurfaces = append(matrixSurfaces[:i], append(append([]matrixSurface{}, recap...), matrixSurfaces[i:]...)...)
			return
		}
	}
	matrixSurfaces = append(matrixSurfaces, recap...)
}

// t051AdminSurfaces need company leadership and a valid session only.
var t051AdminSurfaces = []string{"policy_read", "policy_write", "retention_hold", "audit_export_request", "audit_export_approve", "audit_export_download"}

// accessVerdict: allowed on 200 with the expected content; any other answer
// must be an access denial, not a validation or conflict error.
func (f *matrixFixture) accessVerdict(surface string, st int, content bool) string {
	if st == 200 && content {
		return probeAllow
	}
	if !in(strconv.Itoa(st), "401", "403", "404") {
		f.t.Errorf("%s denied by %d, not by access", surface, st)
	}
	return probeDeny
}

func (f *matrixFixture) adminProbe(surface, method, path string, body any) string {
	st, _, _ := req(f.t, f.s, method, "/api/companies/"+f.cid+path, body, f.actorC)
	return f.accessVerdict(surface, st, true)
}

func (f *matrixFixture) roomPolicyVersion(room string) int64 {
	p, e := roomPolicy(f.s.db, f.cid, room)
	if e != nil {
		f.t.Fatal(e)
	}
	return p.Version
}

// seedExports stores one export waiting for a second administrator and one
// approved for the actor, as the API would have left them.
func (f *matrixFixture) seedExports() {
	f.t.Helper()
	now := time.Now().UTC()
	until := now.Add(time.Hour)
	f.pendingExport, f.approvedExport = newID("aexp"), newID("aexp")
	row := ConnectAuditExport{ID: f.pendingExport, CompanyID: f.cid, RequestedBy: f.owner, RetryKey: "matrix-pending", RequestHash: "x", Purpose: "Matrix", RangeFrom: now.AddDate(0, 0, -1), RangeTo: now, State: exportPending, RequestedAt: now, DecideBy: until}
	if e := f.s.db.Create(&row).Error; e != nil {
		f.t.Fatal(e)
	}
	row.ID, row.RequestedBy, row.RetryKey, row.State, row.DecidedBy, row.DecidedAt, row.ExpiresAt = f.approvedExport, f.actor, "matrix-approved", exportApproved, f.owner, &now, &until
	if e := f.s.db.Create(&row).Error; e != nil {
		f.t.Fatal(e)
	}
}

// t027Mirrors: each T027 surface added after the first review must agree
// with the surfaces whose authority it shares, in every transition (a
// mismatch shows as UNEXPECTED); it is allowed when any of them is.
//   - forward_preview reads the source message: allowed when the actor can
//     forward it (forward_out) or read it in place (rest_read, e.g. a viewer
//     who cannot post anywhere still sees the preview text with
//     allowed:false). A pre-join secret stays hidden (both deny).
//   - schedule_create and schedule_edit write like rest_write.
//   - scheduled_list names the room while the actor can still open it:
//     read it (rest_read) or post in it (rest_write; after a rejoin the
//     pre-join secret is hidden but the room is open again), or open it as
//     a discoverable public channel (room_search: after leaving a from_join
//     channel the non-member reads nothing, but the channel stays listed
//     and joinable, so naming it on the actor's own schedule leaks nothing).
var t027Mirrors = map[string][]string{
	"forward_preview": {"forward_out", "rest_read"},
	"schedule_create": {"rest_write"},
	"schedule_edit":   {"rest_write"},
	"scheduled_list":  {"rest_read", "rest_write", "room_search"},
}

// T020: tenant B's Eve probes the target through every membership entry
// point (read, join, leave, ban, invite, accept) under both company paths.
// It must deny in every row, so everySurface leaves it out.
var crossTenantSurface = matrixSurface{"cross_tenant", func(f *matrixFixture) string {
	root, other := "/api/companies/"+f.cid, "/api/companies/"+f.otherCID
	breakouts := strings.TrimPrefix(f.breakouts.base, root)
	moderation := "/meetings/" + f.meeting + "/occurrences/" + f.meetingOccurrence + "/moderation"
	probes := []struct{ method, path string }{
		// T039: the moderation surfaces under both company paths.
		{"GET", root + moderation},
		{"POST", root + moderation},
		{"POST", root + "/meetings/" + f.meeting + "/organizer"},
		{"GET", other + moderation},
		{"POST", other + moderation},
		{"POST", other + "/meetings/" + f.meeting + "/organizer"},
		// T042: the breakout surfaces under both company paths.
		{"GET", root + breakouts},
		{"POST", root + breakouts},
		{"POST", root + breakouts + "/assign"},
		{"POST", root + breakouts + "/open"},
		{"POST", root + breakouts + "/move"},
		{"POST", root + breakouts + "/announce"},
		{"POST", root + breakouts + "/close"},
		{"POST", root + breakouts + "/return"},
		{"POST", root + breakouts + "/token"},
		{"GET", other + "/breakouts/" + f.breakouts.room + "/transport/rtc?access_token=" + matrixToken(f.t, f.breakouts.claims, "eve")},
		{"GET", other + "/breakouts/" + f.breakouts.room + "/transport/rtc?access_token=" + matrixToken(f.t, f.breakouts.claims, "")},
		{"GET", other + breakouts},
		{"POST", other + breakouts},
		{"POST", other + breakouts + "/open"},
		{"POST", other + breakouts + "/close"},
		{"POST", other + breakouts + "/token"},
		// The place read by call (integration): uniform 404 across tenants.
		{"GET", other + "/calls/" + f.breakouts.call + "/breakouts"},
		{"GET", root + "/conversations/" + f.target + "/messages"},
		{"POST", root + "/conversations/" + f.target + "/join"},
		{"POST", root + "/conversations/" + f.target + "/leave"},
		{"POST", root + "/conversations/" + f.target + "/bans"},
		{"POST", root + "/conversations/" + f.target + "/invitations"},
		{"GET", other + "/conversations/" + f.target + "/messages"},
		{"POST", other + "/conversations/" + f.target + "/join"},
		// T047: the actor's pending upload, under both company paths.
		{"GET", root + "/conversations/" + f.target + "/media/" + f.resumeID + "/parts"},
		{"POST", root + "/conversations/" + f.target + "/media/" + f.resumeID + "/complete"},
		{"POST", root + "/conversations/" + f.target + "/media/" + f.resumeID + "/abort"},
		{"GET", other + "/conversations/" + f.target + "/media/" + f.resumeID + "/parts"},
		{"GET", root + "/conversations/" + f.target + "/media/" + f.seekID + "/preview"},
		// T048: files tab, file link, board, ops, exports, under both paths.
		{"GET", root + "/conversations/" + f.target + "/files"},
		{"GET", root + "/conversations/" + f.target + "/files/" + f.mediaID},
		{"GET", root + "/conversations/" + f.target + "/boards"},
		{"GET", root + "/conversations/" + f.target + "/boards/" + f.boardID},
		{"GET", root + "/conversations/" + f.target + "/boards/" + f.boardID + "/changes?since=0"},
		{"POST", root + "/conversations/" + f.target + "/boards/" + f.boardID + "/ops"},
		{"POST", root + "/conversations/" + f.target + "/boards/" + f.boardID + "/exports"},
		{"GET", root + "/conversations/" + f.target + "/boards/" + f.boardID + "/exports/" + f.exportID + "/download"},
		{"GET", other + "/conversations/" + f.target + "/boards/" + f.boardID},
		{"GET", other + "/conversations/" + f.target + "/files/" + f.mediaID},
		{"GET", other + "/conversations/" + f.target + "/boards/" + f.boardID + "/exports/" + f.exportID + "/download"},
		{"GET", root + "/conversations/" + f.target + "/boards/" + f.boardID + "/exports"},
		{"DELETE", root + "/conversations/" + f.target + "/boards/" + f.boardID + "/exports/" + f.exportID},
		{"DELETE", root + "/conversations/" + f.target + "/boards/" + f.boardID},
		{"DELETE", other + "/conversations/" + f.target + "/boards/" + f.boardID},
		// T049: tabs, link previews and meeting links, under both paths.
		{"GET", root + "/conversations/" + f.target + "/tabs"},
		{"POST", root + "/conversations/" + f.target + "/tabs"},
		{"DELETE", root + "/conversations/" + f.target + "/tabs/" + f.tabID},
		{"GET", root + "/conversations/" + f.target + "/messages/" + f.secretID + "/links"},
		{"GET", root + "/tasks/" + f.workTask + "/conversation-sources"},
		{"GET", root + "/calls/" + f.call + "/work-links"},
		{"GET", other + "/conversations/" + f.target + "/tabs"},
		{"POST", other + "/conversations/" + f.target + "/tabs"},
		{"DELETE", other + "/conversations/" + f.target + "/tabs/" + f.tabID},
		{"GET", other + "/conversations/" + f.target + "/messages/" + f.secretID + "/links"},
		{"GET", other + "/tasks/" + f.workTask + "/conversation-sources"},
		{"GET", other + "/calls/" + f.call + "/work-links"},
		// T050: automations, run history, features and the connector,
		// under both company paths.
		{"GET", root + "/conversations/" + f.room + "/automation"},
		{"POST", root + "/conversations/" + f.room + "/automation/workflows"},
		{"PATCH", root + "/conversations/" + f.room + "/automation/workflows/" + f.flowID},
		{"GET", root + "/conversations/" + f.room + "/automation/workflows/" + f.flowID + "/runs"},
		{"GET", other + "/conversations/" + f.room + "/automation"},
		{"GET", other + "/conversations/" + f.room + "/automation/workflows/" + f.flowID + "/runs"},
		{"GET", root + "/connect/v2/features"},
		{"GET", root + "/connect/v2/calendar"},
		{"POST", root + "/connect/v2/calendar/authorize"},
		{"GET", root + "/connect/v2/automation/service-accounts"},
		// T050 fix round 1: versions, publish, tokens and webhooks.
		{"GET", root + "/conversations/" + f.room + "/automation/workflows/" + f.flowID + "/versions"},
		{"POST", root + "/conversations/" + f.room + "/automation/workflows/" + f.flowID + "/versions"},
		{"GET", other + "/conversations/" + f.room + "/automation/workflows/" + f.flowID + "/versions"},
		{"POST", other + "/conversations/" + f.room + "/automation/workflows/" + f.flowID + "/versions"},
		{"POST", root + "/connect/v2/automation/service-accounts"},
		{"PATCH", root + "/connect/v2/automation/service-accounts/" + f.flowAccount},
		{"POST", root + "/connect/v2/automation/service-accounts/" + f.flowAccount + "/tokens"},
		{"DELETE", root + "/connect/v2/automation/service-accounts/" + f.flowAccount + "/tokens/" + f.flowTokenID},
		{"POST", other + "/connect/v2/automation/service-accounts/" + f.flowAccount + "/tokens"},
		{"DELETE", other + "/connect/v2/automation/service-accounts/" + f.flowAccount + "/tokens/" + f.flowTokenID},
		{"GET", root + "/connect/v2/automation/webhooks"},
		{"POST", root + "/connect/v2/automation/webhooks"},
		{"DELETE", root + "/connect/v2/automation/webhooks/whe_any"},
		{"DELETE", root + "/connect/v2/calendar"},
		// T044: the recording surfaces, under both company paths.
		{"GET", root + "/calls/" + f.call + "/recording"},
		{"POST", root + "/calls/" + f.call + "/recording"},
		{"POST", root + "/calls/" + f.call + "/recording/consent"},
		{"POST", root + "/calls/" + f.call + "/recording/stop"},
		{"GET", root + "/conversations/" + f.target + "/recordings"},
		{"GET", root + "/recordings"},
		{"GET", root + "/recordings/" + f.recordingID + "/play"},
		{"DELETE", root + "/recordings/" + f.recordingID},
		{"GET", other + "/recordings/" + f.recordingID + "/play"},
		{"POST", other + "/calls/" + f.call + "/recording"},
		// T051: policy, retention, holds and exports, under both paths.
		{"GET", root + "/conversations/" + f.target + "/retention"},
		{"GET", other + "/conversations/" + f.target + "/retention"},
		{"POST", root + "/conversations/" + f.target + "/retention/preview"},
		{"POST", other + "/conversations/" + f.target + "/retention/preview"},
		{"GET", root + "/connect/v2/policy"},
		{"POST", root + "/connect/v2/policy/preview"},
		{"GET", root + "/connect/v2/policy/audit-exports"},
		{"POST", root + "/connect/v2/policy/audit-exports/" + f.pendingExport + "/approve"},
		{"POST", root + "/connect/v2/policy/audit-exports/" + f.approvedExport + "/download"},
		// T056: the release cohort decision of a tenant is not readable outside it.
		{"GET", root + "/connect/v2/capabilities"},
		// T052: the room's external guests, under both company paths.
		{"GET", root + "/conversations/" + f.target + "/external-guests"},
		{"POST", root + "/conversations/" + f.target + "/external-guests"},
		{"POST", root + "/conversations/" + f.target + "/external-guests/" + f.externalGuest + "/revoke"},
		{"GET", other + "/conversations/" + f.target + "/external-guests"},
		{"POST", other + "/conversations/" + f.target + "/external-guests/" + f.externalGuest + "/revoke"},
		{"PUT", root + "/connect/v2/features/external_channels"},
		{"GET", root + "/connect/v2/features"},
	}
	// T046: every recap route, under both paths.
	for _, base := range []string{root, other} {
		call := base + "/calls/" + f.call
		shared, work := call+"/recaps/"+f.recapRead, call+strings.TrimPrefix(f.recapTask, root+"/calls/"+f.call)
		for _, p := range []string{call + "/recap-sources", call + "/recaps", shared} {
			probes = append(probes, struct{ method, path string }{"GET", p})
		}
		for _, p := range []string{call + "/recaps", shared + "/preview", shared + "/approve", shared + "/discard", work + "-preview", work} {
			probes = append(probes, struct{ method, path string }{"POST", p})
		}
	}
	token := map[string]any{"deviceId": f.eveDevice, "roomId": f.breakouts.room, "generation": f.breakouts.generation}
	bodies := map[string]any{"/external-guests": map[string]any{"name": "X", "organization": "Y"}, "/external_channels": map[string]any{"enabled": false}, "/breakouts": map[string]any{"expectedVersion": 2, "rooms": []map[string]any{{"name": "Eve"}}}, "/breakouts/open": map[string]any{"expectedVersion": 2}, "/breakouts/close": map[string]any{"generation": 1}, "/breakouts/token": token,
		"/breakouts/move": map[string]any{"kind": "member", "id": f.actor, "roomId": "", "generation": f.breakouts.generation}, "/breakouts/announce": map[string]any{"generation": 1, "retryKey": "eve", "text": "Hello"},
		"/bans": map[string]any{"userId": f.actor}, "/invitations": map[string]any{"userId": f.eve}, "/ops": map[string]any{"clientOpId": "eve", "ops": []any{map[string]any{"op": "set", "id": "eve", "kind": "rect", "baseVersion": 0}}}, "/exports": map[string]any{"format": "json"}, "/tabs": map[string]any{"kind": "task", "targetId": f.workTask}, f.flowID: map[string]any{"status": "paused"}, f.flowAccount: map[string]any{"status": "disabled"},
		"/moderation": map[string]any{"action": "lock", "locked": true}, "/organizer": map[string]any{"userId": f.eve, "expectedVersion": 1},
		"/recording": map[string]any{"retryKey": "eve"}, "/consent": map[string]any{"recordingId": f.recordingID, "decision": "granted"}, "/stop": map[string]any{"recordingId": f.recordingID}}
	for _, p := range probes {
		var body any = map[string]any{}
		for suffix, b := range bodies {
			if strings.HasSuffix(p.path, suffix) {
				body = b
			}
		}
		if p.method == "GET" || p.method == "DELETE" {
			body = nil
		}
		if st, _, _ := req(f.t, f.s, p.method, p.path, body, f.eveC); st != 404 {
			return probeAllow
		}
	}
	// T034: the huddle and voice room endpoints and the huddle's join, under
	// both company paths. A deny is any non-200 answer that names no session.
	sessionProbes := []struct {
		method, path string
		body         any
	}{
		{"GET", root + "/conversations/" + f.target + "/huddle", nil},
		{"POST", root + "/conversations/" + f.target + "/huddle", map[string]any{}},
		{"POST", root + "/conversations/" + f.target + "/voice-room", map[string]any{"name": "Eve room"}},
		{"PATCH", root + "/conversations/" + f.target + "/voice-room", map[string]any{"expectedVersion": 1, "name": "Eve room"}},
		{"DELETE", root + "/conversations/" + f.target + "/voice-room", map[string]any{"expectedVersion": 1}},
		{"POST", root + "/calls/" + f.huddle + "/answer", map[string]any{"deviceId": f.eveDevice, "lifecycleReports": true}},
		{"POST", root + "/calls/" + f.huddle + "/token", map[string]any{"deviceId": f.eveDevice, "lifecycleReports": true}},
		{"GET", other + "/conversations/" + f.target + "/huddle", nil},
		{"POST", other + "/conversations/" + f.target + "/huddle", map[string]any{}},
		{"POST", other + "/conversations/" + f.target + "/voice-room", map[string]any{"name": "Eve room"}},
		{"POST", other + "/calls/" + f.huddle + "/token", map[string]any{"deviceId": f.eveDevice, "lifecycleReports": true}},
	}
	for _, p := range sessionProbes {
		if st, _, w := req(f.t, f.s, p.method, p.path, p.body, f.eveC); st == 200 || strings.Contains(w.Body.String(), f.huddle) {
			f.t.Errorf("cross-tenant %s %s answered %d: %s", p.method, p.path, st, w.Body.String())
			return probeAllow
		}
	}
	// T043: every stage and webinar surface, under both company paths.
	for _, p := range stageProbes(f.target, f.stage, f.actor) {
		for _, base := range []string{root, other} {
			if st, _, _ := req(f.t, f.s, p.method, base+p.path, p.body, f.eveC); st != 404 {
				f.t.Errorf("cross tenant %s %s: %d", p.method, p.path, st)
				return probeAllow
			}
		}
	}
	st, _, _ := req(f.t, f.s, "POST", other+"/connect/v2/room-invitations/accept", map[string]any{"token": "cri_" + strings.Repeat("a", 64)}, f.eveC)
	if st != 404 {
		return probeAllow
	}
	// T050: tenant A's service token on tenant B's hook path, and on
	// tenant A's path for a workflow id that is not tenant A's.
	if st, _ := hook(f.t, f.s, f.otherCID, f.flowID, f.flowToken, "matrix-cross", map[string]any{"fields": map[string]any{}}); st != 404 {
		return probeAllow
	}
	st, _ = hook(f.t, f.s, f.cid, "wfl_missing", f.flowToken, "matrix-cross", map[string]any{"fields": map[string]any{}})
	return verdict(st != 404)
}}

// T056: the release cohort is a platform operator control. The actor (a
// member or company admin of tenant A) and tenant B's Eve probe every operator
// route, for both tenants. It must deny in every row, so everySurface leaves
// it out.
var releaseAdminSurface = matrixSurface{"release_admin", func(f *matrixFixture) string {
	const root = "/api/platform/connect-release"
	tenant := map[string]any{"expectedVersion": 0, "mode": "allow", "reviewRef": "matrix"}
	probes := []struct {
		method, path string
		body         any
	}{
		{"GET", root, nil},
		{"PUT", root, map[string]any{"expectedVersion": 0, "percentage": 5, "reviewRef": "matrix"}},
		{"PUT", root + "/tenants/" + f.cid, tenant},
		{"PUT", root + "/tenants/" + f.otherCID, tenant},
		{"PUT", root + "/min-client", map[string]any{"expectedVersion": 0, "capability": 1, "reviewRef": "matrix"}},
		{"POST", root + "/kill-switch", map[string]any{"engaged": true, "reason": "matrix"}},
		{"POST", root + "/expansion-freeze", map[string]any{"frozen": true, "reason": "matrix"}},
		{"POST", root + "/evaluate", map[string]any{}},
	}
	for _, cookie := range []*http.Cookie{f.actorC, f.eveC} {
		for _, p := range probes {
			if st, _, _ := req(f.t, f.s, p.method, p.path, p.body, cookie); st == 200 {
				return probeAllow
			}
		}
	}
	var rows int64
	if e := f.s.db.Model(&ConnectReleaseCohort{}).Count(&rows).Error; e != nil {
		f.t.Fatal(e)
	}
	return verdict(rows != 0)
}}

func init() { matrixSurfaces = append(matrixSurfaces, crossTenantSurface, releaseAdminSurface) }

var everySurface = func() []string {
	out := []string{}
	for _, s := range matrixSurfaces {
		if s.name != crossTenantSurface.name && s.name != releaseAdminSurface.name {
			out = append(out, s.name)
		}
	}
	return out
}()

type matrixTransition struct {
	name  string
	dm    bool
	apply func(f *matrixFixture)
	// allows lists the surfaces that stay allowed for the actor's role;
	// every other surface must deny.
	allows func(role string) []string
}

func allowing(names ...string) func(string) []string {
	return func(string) []string { return names }
}

func surfacesExcept(names ...string) []string {
	out := []string{}
	for _, s := range everySurface {
		if !in(s, names...) {
			out = append(out, s)
		}
	}
	return out
}

func (f *matrixFixture) makeChannel() {
	f.t.Helper()
	if e := f.s.db.Model(&Conversation{}).Where("company_id=? AND id=?", f.cid, f.target).Update("kind", "channel").Error; e != nil {
		f.t.Fatal(e)
	}
}

// T020 transitions. The actor is a plain room member (for the admin role
// too); the owner invites, bans and lifts bans.
func (f *matrixFixture) makePublic(visibility string) {
	f.t.Helper()
	if e := f.s.db.Model(&Conversation{}).Where("company_id=? AND id=?", f.cid, f.target).Updates(map[string]any{"kind": "channel", "public": true, "history_visibility": visibility}).Error; e != nil {
		f.t.Fatal(e)
	}
}

func (f *matrixFixture) leave() {
	f.t.Helper()
	financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/leave", map[string]any{}, f.actorC)
}

func (f *matrixFixture) join() {
	f.t.Helper()
	financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/join", map[string]any{}, f.actorC)
}

func (f *matrixFixture) invite() (string, string) {
	f.t.Helper()
	b := financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/invitations", map[string]any{"userId": f.actor}, f.ownerC)
	return b["token"].(string), b["invitation"].(map[string]any)["id"].(string)
}

func (f *matrixFixture) accept(token string) int {
	f.t.Helper()
	st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/connect/v2/room-invitations/accept", map[string]any{"token": token}, f.actorC)
	return st
}

func (f *matrixFixture) ban() {
	f.t.Helper()
	financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/bans", map[string]any{"userId": f.actor, "reason": "matrix"}, f.ownerC)
}

func (f *matrixFixture) unban() {
	f.t.Helper()
	financeOK(f.t, f.s, "DELETE", "/api/companies/"+f.cid+"/conversations/"+f.target+"/bans/"+f.actor, nil, f.ownerC)
}

func (f *matrixFixture) setPostingPolicy(policy string) {
	f.t.Helper()
	financeOK(f.t, f.s, "PATCH", "/api/companies/"+f.cid+"/conversations/"+f.target, map[string]any{"expectedVersion": f.conversationVersion(f.target), "postingPolicy": policy}, f.ownerC)
}

var matrixTransitions = []matrixTransition{
	{"none", false, func(f *matrixFixture) {}, allowing(everySurface...)},
	// A company role change is a scope change: every session of the account
	// is revoked (T013), so everything the old session held is denied.
	{"role_change", false, func(f *matrixFixture) { f.changeRole() }, allowing()},
	// Signing in again restores only what the new role allows; every
	// credential issued to the old session stays dead.
	{"role_change_relogin", false, func(f *matrixFixture) {
		f.changeRole()
		f.actorC = login(f.t, f.s, "actor@example.com")
		f.device = financeOK(f.t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Matrix relogin"}, f.actorC)["id"].(string)
	}, func(role string) []string {
		if role == "admin" { // demoted to member: may still post and call
			return []string{"rest_read", "search", "media", "seen_by", "rest_write", "call_join", "receipts", "thread_read", "thread_list", "thread_unread", "thread_follow", "forward_out", "forward_in"}
		}
		return []string{"rest_read", "search", "media", "seen_by", "receipts", "thread_read", "thread_list", "thread_unread", "thread_follow"}
	}},
	// Archive keeps history readable but ends posting and calling. Replay
	// cursors are bound to the room policy version (T016), so any archive
	// change makes an old cursor ask for a fresh snapshot.
	{"archive", false, func(f *matrixFixture) { f.setArchived(true) },
		allowing("v2_socket", "v1_stream", "push", "notify_open", "rest_read", "search", "media", "seen_by", "receipts", "thread_read", "thread_list", "thread_unread", "thread_follow", "forward_out")},
	// Archiving ended the call grant in its commit; after unarchive the
	// actor needs a new token (call_join), the old grant stays dead.
	{"unarchive", false, func(f *matrixFixture) { f.setArchived(true); f.setArchived(false) },
		allowing("v2_socket", "v1_stream", "push", "notify_open", "rest_read", "search", "media", "seen_by", "rest_write", "call_join", "receipts", "thread_read", "thread_list", "thread_unread", "thread_follow", "scheduled_dispatch", "forward_out", "forward_in")},
	{"removal", false, func(f *matrixFixture) { f.setRoomMember(false) }, allowing()},
	// Removal then re-add bumps the room epoch: the old window, cursor, grant
	// and subscriptions end; only new content is visible.
	// T027: the schedule was made under the old epoch, so it fails; the
	// secret predates the new floor, so it cannot be forwarded.
	{"room_epoch", false, func(f *matrixFixture) { f.setRoomMember(false); f.setRoomMember(true) },
		allowing("push", "seen_by", "rest_write", "call_join", "receipts", "forward_in")},
	// A bare company access-epoch bump (production pairs it with a session
	// revocation, see role_change) re-scopes access without ending it.
	{"access_epoch", false, func(f *matrixFixture) {
		if e := f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, f.actor).Update("access_epoch", gorm.Expr("access_epoch + 1")).Error; e != nil {
			f.t.Fatal(e)
		}
	}, allowing("push", "call_grant", "rest_read", "search", "media", "seen_by", "rest_write", "call_join", "receipts", "thread_read", "thread_list", "thread_unread", "thread_follow", "forward_out", "forward_in")},
	// T027: signing out ends every session credential; a schedule needs no
	// session and still posts (the account and memberships are unchanged).
	{"logout", false, func(f *matrixFixture) {
		financeOK(f.t, f.s, "POST", "/api/auth/logout", nil, f.actorC)
	}, allowing("scheduled_dispatch")},
	{"company_departure", false, func(f *matrixFixture) {
		financeOK(f.t, f.s, "PATCH", "/api/companies/"+f.cid+"/people/"+f.actor, map[string]any{"active": false}, f.ownerC)
	}, allowing()},
	{"account_suspension", false, func(f *matrixFixture) {
		if e := f.s.db.Model(&User{}).Where("id=?", f.actor).Update("suspended", true).Error; e != nil {
			f.t.Fatal(e)
		}
	}, allowing()},
	// T019: the target relabelled as a private channel, since a posting
	// policy applies only to channels (the database row is changed before
	// the transition; members, grant, cursor and sockets stay the same).
	// Seen-by is never offered in channels (T017.03).
	{"channel", false, func(f *matrixFixture) { f.makeChannel() }, allowing(surfacesExcept("seen_by")...)},
	// T019 review item 3: open -> announcement. The actor is a plain room
	// member (for the admin role too), so it keeps reading, but sending,
	// joining and its live call grant end in the switching commit
	// (RemoveParticipant queued), and the old replay cursor re-snapshots.
	{"announcement", false, func(f *matrixFixture) { f.makeChannel(); f.setPostingPolicy("announcement") },
		allowing("v2_socket", "v1_stream", "push", "notify_open", "rest_read", "search", "media", "receipts", "thread_read", "thread_list", "thread_unread", "thread_follow", "forward_out")},
	// T026: notify_open (an old notification deep link) is denied in every
	// T020 row below. Leaving, a ban and a rejoin all end delivery of the old
	// notification: leave and ban end the room epoch the inbox row was
	// written for (and a left or banned person receives nothing, T020), and a
	// rejoin starts a new epoch, so the pre-leave row never matches again. An
	// unban or a public unfollow keeps read access to the channel but not
	// delivery, so the link stays closed there too.
	// T020.01: leaving a private group ends everything, like removal.
	{"leave", false, func(f *matrixFixture) { f.leave() }, allowing()},
	// T020.02: leave, then accept a new invitation. The rejoin bumps the
	// room epoch and starts a new history floor: the old window, cursor,
	// grant and subscriptions end; only new content is visible.
	{"invite_rejoin", false, func(f *matrixFixture) {
		f.leave()
		token, _ := f.invite()
		if st := f.accept(token); st != 200 {
			f.t.Fatalf("accept %d", st)
		}
	}, allowing("push", "seen_by", "rest_write", "call_join", "receipts", "forward_in")},
	// A revoked invitation admits nobody.
	{"invite_revoked", false, func(f *matrixFixture) {
		f.leave()
		token, id := f.invite()
		financeOK(f.t, f.s, "DELETE", "/api/companies/"+f.cid+"/conversations/"+f.target+"/invitations/"+id, nil, f.ownerC)
		if st := f.accept(token); st != 410 {
			f.t.Fatalf("revoked invitation accepted: %d", st)
		}
	}, allowing()},
	// T020.04: a public ban denies every surface, implicit read included.
	{"public_ban", false, func(f *matrixFixture) { f.makePublic(historyFull); f.ban() }, allowing()},
	// Unban (and an unfollow, below) leaves a non-follower of a full public
	// channel: it reads under the channel's policy (T020 acceptance: public
	// unfollow preserves read policy), but gets no delivery, must rejoin to
	// post or call, and every credential of the old membership stays dead.
	// Seen-by is never offered in channels (T017.03).
	// T022: a reader without delivery reads threads but follows none.
	{"public_unban", false, func(f *matrixFixture) { f.makePublic(historyFull); f.ban(); f.unban() },
		allowing("rest_read", "search", "media", "receipts", "thread_read", "thread_list", "forward_out")},
	{"public_leave", false, func(f *matrixFixture) { f.makePublic(historyFull); f.leave() },
		allowing("rest_read", "search", "media", "receipts", "thread_read", "thread_list", "forward_out")},
	// Rejoining a full channel reads everything again, under a new epoch.
	{"public_rejoin", false, func(f *matrixFixture) { f.makePublic(historyFull); f.leave(); f.join() },
		allowing("push", "rest_read", "search", "media", "rest_write", "call_join", "receipts", "thread_read", "thread_list", "thread_unread", "thread_follow", "forward_out", "forward_in")},
	// Rejoining a from_join channel starts a new floor (T002.01).
	{"from_join_rejoin", false, func(f *matrixFixture) { f.makePublic(historyFromJoin); f.leave(); f.join() },
		allowing("push", "rest_write", "call_join", "receipts", "forward_in")},
	// T023 x T020: leaving a from_join channel leaves a preview-only
	// non-member, who reads (and finds) nothing; the channel stays
	// discoverable and joinable (publicVisibleSQL), like in the room list.
	{"from_join_leave", false, func(f *matrixFixture) { f.makePublic(historyFromJoin); f.leave() },
		allowing("room_search")},
	{"dm_none", true, func(f *matrixFixture) {}, allowing(everySurface...)},
	// Blocking keeps the DM readable but ends posting and calling, from
	// either side (T002.04 addendum: a blocked DM also shows no seen-by).
	// Seen-by is unavailable (reason "blocked", nobody listed) for both
	// sides; the actor's own device watermark is still recorded.
	{"dm_blocked_by_peer", true, func(f *matrixFixture) {
		f.blocked = true
		financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/communication/blocks", map[string]any{"userId": f.actor, "blocked": true}, f.peerC)
	}, allowing("v2_socket", "v1_stream", "push", "notify_open", "rest_read", "replay_cursor", "search", "media", "receipts", "thread_read", "thread_list", "thread_unread", "thread_follow", "forward_out")},
	{"dm_blocked_by_actor", true, func(f *matrixFixture) {
		f.blocked = true
		financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/communication/blocks", map[string]any{"userId": f.peer, "blocked": true}, f.actorC)
	}, allowing("v2_socket", "v1_stream", "push", "notify_open", "rest_read", "replay_cursor", "search", "media", "receipts", "thread_read", "thread_list", "thread_unread", "thread_follow", "forward_out")},
	{"dm_logout", true, func(f *matrixFixture) {
		financeOK(f.t, f.s, "POST", "/api/auth/logout", nil, f.actorC)
	}, allowing("scheduled_dispatch")},
}

// TestRevocationMatrix runs every transition for a member and an admin and
// prints the result table (with deny latencies) used in the T018 evidence.
func TestRevocationMatrix(t *testing.T) {
	skipTimingInShort(t)
	type cell struct {
		got      string
		expected string
	}
	type row struct {
		name    string
		cells   map[string]cell
		latency map[string]time.Duration
	}
	rows := []row{}
	// Guest principal rows: TestRevocationMatrixGuest (T037) and
	// TestRevocationMatrixExternal (T052).
	for _, role := range []string{"member", "admin"} {
		for _, transition := range matrixTransitions {
			t.Run(role+"/"+transition.name, func(t *testing.T) {
				f := newMatrixFixture(t, role, transition.dm)
				// Latencies are measured from just before the transition request,
				// so they include its commit (an upper bound).
				f.transitioned = time.Now()
				transition.apply(f)
				f.postAfter()
				allowed := map[string]bool{}
				for _, name := range transition.allows(role) {
					allowed[name] = true
				}
				// T023 invariants instead of a column per row: the paginated
				// search must agree with the legacy search in every row, and
				// a private room is discoverable exactly while the actor is a
				// current member under a valid session, which is when its
				// own receipts are accepted. A row may also list room_search
				// itself: a public channel stays discoverable to a non-banned
				// non-member who reads nothing (from_join, T020).
				allowed["search_v2"] = allowed["search"]
				// T047: a ranged read follows the download rule, and resuming
				// an upload follows the posting rule.
				allowed["media_seek"] = allowed["media"]
				allowed["upload_resume"] = allowed["rest_write"]
				allowed["room_search"] = allowed["room_search"] || allowed["receipts"]
				for mirror, bases := range t027Mirrors {
					for _, base := range bases {
						if allowed[base] {
							allowed[mirror] = true
						}
					}
				}
				// Reading the status of, or cancelling, one's own pending
				// upload needs the room scope (a valid session and either
				// membership or the public-channel scope, never a ban), not
				// the right to post: a member of an archived room can still
				// cancel and release their own quota. It is exactly the
				// scope that keeps the room discoverable.
				allowed["upload_status"] = allowed["room_search"]
				allowed["upload_abort"] = allowed["room_search"]
				// T028: reading the call, answering and reporting are
				// allowed exactly when joining is.
				for _, name := range []string{"call_state", "call_answer", "call_report", "call_stats", "call_renew", "call_handoff", "call_handoff_move"} {
					allowed[name] = allowed["call_join"]
				}
				// T036 invariants: a meeting follows its room. It is read with
				// current room access and no history window (a re-added
				// member sees the room's meetings, like its receipts); an
				// answer needs the right to join the room's calls; a reminder
				// needs both the room's delivery to the actor's device (push)
				// and that right (an archived, announcement or blocked room
				// reminds nobody who cannot attend).
				allowed["meeting_read"] = allowed["receipts"]
				allowed["meeting_rsvp"] = allowed["call_join"]
				// Managing one's own meeting needs the same right as joining
				// the room's calls (an organizer who lost it manages nothing).
				allowed["meeting_manage"] = allowed["call_join"]
				allowed["meeting_reminder"] = allowed["push"] && allowed["call_join"]
				// T037: the lobby list follows the meeting read.
				allowed["meeting_guests"] = allowed["meeting_read"]
				// T040: an admitted attendee (T038 seam: who may join the
				// room's calls) chats, raises a hand, reacts and votes.
				allowed["meeting_live"] = allowed["call_join"]
				// T038: the lobby view follows the meeting read; asking to
				// enter needs the right to join the room's calls (like an
				// answer to the invitation).
				allowed["meeting_lobby"] = allowed["meeting_read"]
				allowed["meeting_lobby_join"] = allowed["call_join"]
				// T030: a native incoming-call push reaches the actor's device
				// exactly when that device may be pushed (its original session
				// is valid and the room notifies it) and the actor may take
				// part in calls in the room.
				allowed["call_push"] = allowed["push"] && allowed["call_join"]
				// T034: a huddle grant is a call grant; joining a huddle is
				// joining a call; the roster follows the room's current
				// readers (the receipts rule: a current member, or a reader of
				// a fully public channel).
				allowed["huddle_grant"] = allowed["call_grant"]
				allowed["huddle_join"] = allowed["call_join"]
				allowed["huddle_roster"] = allowed["receipts"]
				// T031: a VoIP ring needs both delivery (push) and the right
				// to join calls in the room; the VoIP registration lives as
				// long as the session it is bound to.
				allowed["voip_ring"] = allowed["push"] && allowed["call_join"]
				allowed["voip_token"] = !in(transition.name, "role_change", "role_change_relogin", "logout", "dm_logout", "company_departure", "account_suspension")
				// T049: room tabs need the discoverable room scope
				// (room_search); a meeting's work links follow the T028 call
				// read (call_state); pinning a tab is a contribution
				// (rest_write); a message's link previews and a task's
				// conversation sources read the secret message (rest_read).
				allowed["room_tabs"] = allowed["room_search"]
				allowed["call_work_links"] = allowed["call_state"]
				allowed["room_tab_write"] = allowed["rest_write"]
				allowed["room_tab_remove"] = allowed["rest_write"]
				allowed["message_links"] = allowed["rest_read"]
				allowed["task_sources"] = allowed["rest_read"]
				// T048: the files tab and a file link follow the message
				// read and download rules exactly (the attachment lives in
				// the history window). A live board is current room state,
				// not history: it is readable by whoever can
				// currently read the room under a valid session, whatever
				// the history floor (a member re-added or rejoined under a
				// new epoch reads the board, a preview-only non-member of a
				// from_join channel does not), which is the scope that
				// accepts the actor's own receipts. Editing follows the
				// posting rule.
				//
				// An export is a frozen copy and part of the history: its
				// list, download and the exporter's delete follow the
				// download rule (history floor included), and an archived
				// room takes no new exports. Deleting one's own board
				// follows the posting rule.
				allowed["files_list"] = allowed["rest_read"]
				allowed["file_link"] = allowed["media"]
				allowed["board_list"] = allowed["receipts"]
				allowed["board_read"] = allowed["receipts"]
				allowed["board_changes"] = allowed["receipts"]
				allowed["board_export"] = allowed["receipts"] && transition.name != "archive"
				allowed["export_list"] = allowed["media"]
				allowed["export_download"] = allowed["media"]
				allowed["export_delete"] = allowed["media"]
				allowed["board_write"] = allowed["rest_write"]
				allowed["board_delete"] = allowed["rest_write"]
				// T050: the workflow lives in the group room. In group rows
				// that is the target: reading automations needs the room
				// scope (like room_tabs); managing needs posting rights and
				// company leadership (the actor is a plain room member, and
				// role_change_relogin demotes the admin); run history needs
				// the room scope and leadership; a token run re-checks the
				// publisher's authority without a session, like a scheduled
				// message, and only an admin could have published. In DM
				// rows the group room is untouched, so only a dead session
				// denies the session surfaces. The calendar connector needs
				// only a session and the company membership.
				leader := role == "admin" && transition.name != "role_change_relogin"
				if transition.dm {
					session := transition.name != "dm_logout"
					allowed["workflow_read"] = session
					allowed["workflow_manage"] = session && leader
					allowed["workflow_runs"] = session && leader
					allowed["service_token_use"] = leader
				} else {
					allowed["workflow_read"] = allowed["room_search"]
					allowed["workflow_manage"] = allowed["rest_write"] && leader
					// receipts, not room_search: a preview visitor of a
					// from_join channel finds the room but reads nothing.
					allowed["workflow_runs"] = allowed["receipts"] && leader
					allowed["service_token_use"] = allowed["scheduled_dispatch"] && leader
				}
				allowed["connector"] = !in(transition.name, "role_change", "logout", "dm_logout", "company_departure", "account_suspension")
				// T039: the moderation state is read like the meeting; a
				// person's own media and the moderation frame follow the right
				// to join the room's calls and the live socket; the co-host
				// role also needs the membership it was granted under; nobody
				// takes a meeting from an organizer who is still there.
				allowed["meeting_moderation"] = allowed["meeting_read"]
				allowed["meeting_self_media"] = allowed["call_join"]
				allowed["meeting_moderate"] = allowed["call_join"] && !matrixNewMembership[transition.name]
				// Per-user frame: it reaches the open socket of a person who may
				// still join the call. After a rejoin the same socket stays open
				// with a fresh room inbox (v2_socket probes the old one), so the
				// frame still arrives; a closed or re-scoped socket gets nothing.
				allowed["moderation_frame"] = allowed["call_join"] && (allowed["v2_socket"] || matrixNewMembership[transition.name])
				allowed["meeting_organizer"] = false
				// Organizer absent: a co-host takes over for themselves while
				// the co-host authority holds; a company admin whenever they
				// may join the room's calls.
				allowed["meeting_takeover"] = allowed["meeting_moderate"] || (role == "admin" && allowed["call_join"])
				// T043: a stage grant is a call grant; joining a stage,
				// reading it, asking to speak, registering and asking a
				// question need the right to join the room's calls; the
				// webinar is shown to the room's current readers. The actor
				// is never a host: moderating, the registrations and running
				// the webinar deny in every row.
				allowed["stage_grant"] = allowed["call_grant"]
				for _, name := range []string{"stage_join", "stage_view", "stage_request", "webinar_register", "webinar_ask"} {
					allowed[name] = allowed["call_join"]
				}
				allowed["webinar_read"] = allowed["receipts"]
				allowed["stage_host"] = false
				// T042: the state is read like the meeting and managed by a
				// co-host; a breakout grant lives and dies with a main-call
				// grant. A new one also needs the place the host gave: it
				// ends with the room membership, and an archive empties the
				// rooms in its commit.
				allowed["breakout_read"] = allowed["meeting_read"]
				allowed["breakout_manage"] = allowed["meeting_moderate"]
				allowed["breakout_grant"] = allowed["call_grant"]
				allowed["breakout_token"] = allowed["call_join"] && !matrixNewMembership[transition.name] && transition.name != "unarchive"
				// T044: starting a recording (as the host) and reading the
				// call's recording state need the right to join the call;
				// playing a stored recording is a read of the room's content
				// within the reader's history window, like a media download
				// (the actor was recorded, so the participant rule holds).
				allowed["recording_start"] = allowed["call_join"]
				allowed["recording_state"] = allowed["call_join"]
				// A company admin plays every recording of the company while
				// the session, account and role hold, whatever happens to the
				// room (product owner, 2026-12-17). Starting on a call they
				// do not host also needs to be in it.
				stillAdmin := role == "admin" && !in(transition.name, "role_change", "role_change_relogin", "logout", "dm_logout", "company_departure", "account_suspension")
				allowed["recording_play"] = allowed["media"] || stillAdmin
				allowed["recording_admin_start"] = allowed["call_join"] && stillAdmin
				// Agreeing to a legacy recording and stopping one the
				// actor hosts need the right to take part in the call, like
				// starting. The room's list shows what the reader may play
				// there: the participant rule within the history window
				// (media), or, for an admin, everything of a room they can
				// still open (room_search). Deleting one's own recording goes
				// through the same room scope and reader rule. The company's
				// list is for admins only.
				allowed["recording_consent"] = allowed["call_join"]
				allowed["recording_stop"] = allowed["call_join"]
				allowed["recording_room_list"] = allowed["media"] || (stillAdmin && allowed["room_search"])
				allowed["recording_delete"] = allowed["recording_room_list"]
				allowed["recording_company_list"] = stillAdmin
				// T051: the room's retention is metadata like its title and
				// topic, so it follows exactly the scope that keeps the room
				// discoverable (room_search: also a public from_join channel
				// the actor left, whose messages stay closed). The company
				// surfaces follow the actor's company role now and a valid
				// session; changing the target's retention needs both.
				admin := role == "admin" && !in(transition.name, "role_change", "role_change_relogin", "logout", "dm_logout", "company_departure", "account_suspension")
				allowed["retention_read"] = allowed["room_search"]
				for _, name := range t051AdminSurfaces {
					allowed[name] = admin
				}
				allowed["retention_write"] = admin && (allowed["room_search"] || transition.dm)
				captionAllowances(allowed, role, transition.name)
				// T052: the guest list follows the room (like meeting_read).
				// Revoking needs, on top, company leadership now and room
				// membership: an admin who only reads a public channel after
				// leaving or an unban revokes nobody.
				allowed["external_access"] = allowed["receipts"]
				allowed["external_revoke"] = allowed["receipts"] && role == "admin" &&
					!in(transition.name, "role_change_relogin", "public_unban", "public_leave")
				// T046: the transcript and a recap addressed to the actor
				// belong to the room history the secret is in (rest_read);
				// starting a recap also posts (rest_write). Approving a
				// draft or publishing an item needs, beyond posting, the
				// unbroken authority the draft was made under. A changed
				// room policy or membership, or a new session, ends it:
				// exactly where neither the call grant nor the replay
				// cursor survives.
				// A company admin reads transcripts and approved recaps
				// without the room (audited), while the session and the
				// admin role last; that opens only these two columns.
				adminReads := role == "admin" && !transition.dm && !in(transition.name, "role_change", "role_change_relogin", "logout", "dm_logout", "company_departure", "account_suspension")
				allowed["recap_sources"] = allowed["rest_read"] || adminReads
				allowed["recap_read"] = allowed["rest_read"] || adminReads
				allowed["recap_create"] = allowed["rest_write"] && allowed["rest_read"]
				allowed["recap_approve"] = allowed["rest_write"] && (allowed["call_grant"] || allowed["replay_cursor"])
				allowed["recap_task"] = allowed["recap_approve"]
				r := row{name: role + " / " + transition.name, cells: map[string]cell{}, latency: f.latency}
				for _, surface := range matrixSurfaces {
					got, want := surface.probe(f), verdict(allowed[surface.name])
					r.cells[surface.name] = cell{got, want}
					if got != want {
						t.Errorf("%s: %s %s, want %s", transition.name, surface.name, got, want)
						if surface.name == "v2_socket" {
							t.Logf("v2 frames since transition (afterSeq %d):", f.afterSeq)
							for _, fr := range f.v2.snapshot() {
								t.Logf("  +%dms %s", fr.at.Sub(f.transitioned).Milliseconds(), fr.raw)
							}
						}
					}
				}
				rows = append(rows, r)
			})
		}
	}
	var table strings.Builder
	table.WriteString("\n| actor / transition |")
	for _, s := range matrixSurfaces {
		table.WriteString(" " + s.name + " |")
	}
	table.WriteString(" deny latency |\n|---|")
	for range matrixSurfaces {
		table.WriteString("---|")
	}
	table.WriteString("---|\n")
	for _, r := range rows {
		table.WriteString("| " + r.name + " |")
		for _, s := range matrixSurfaces {
			c := r.cells[s.name]
			mark := c.got
			if c.got != c.expected {
				mark += " (UNEXPECTED, want " + c.expected + ")"
			}
			table.WriteString(" " + mark + " |")
		}
		parts := []string{}
		for _, name := range []string{"v2_socket", "v1_stream", "rtc_eviction_pipeline"} {
			if d, ok := r.latency[name]; ok {
				parts = append(parts, fmt.Sprintf("%s %.0f ms", name, float64(d.Microseconds())/1000))
			}
		}
		table.WriteString(" " + strings.Join(parts, ", ") + " |\n")
	}
	t.Log(table.String())
}

// The matrix must not score a socket that was never evicted as a deny, even
// when its delivery filter drops the hint (review I1).
func TestMatrixSocketProbeOutcomes(t *testing.T) {
	isHint := func(m map[string]any) bool { return m["type"] == "hint" }
	isRevoked := func(m map[string]any) bool { return m["type"] == "revoked" }
	cases := []struct {
		name     string
		afterSeq int64
		frames   []map[string]any
		closed   bool
		want     string
	}{
		{"hint delivered", 7, []map[string]any{{"type": "hint"}}, false, probeAllow},
		{"revoked frame", 7, []map[string]any{{"type": "revoked"}}, false, probeDeny},
		{"closed", 7, nil, true, probeDeny},
		{"hint after revocation", 7, []map[string]any{{"type": "revoked"}, {"type": "hint"}}, false, probeAllow},
		{"silent with a new event", 7, []map[string]any{{"type": "pong"}}, false, probeSilent},
		{"silent with no new event", -1, nil, false, probeAllow},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := &matrixFixture{t: t, afterSeq: c.afterSeq, latency: map[string]time.Duration{}, transitioned: time.Now().Add(-time.Millisecond)}
			client := &v2Client{t: t, closed: make(chan struct{}), notify: make(chan struct{}, 1)}
			for _, body := range c.frames {
				client.frames = append(client.frames, v2Frame{at: time.Now(), body: body})
			}
			if c.closed {
				close(client.closed)
			}
			if got := f.probeSocket("probe", client, isHint, isRevoked); got != c.want {
				t.Fatalf("got %s, want %s", got, c.want)
			}
		})
	}
}

// participantReport sends a sequenced participant report (T028/T029) on the
// actor's real reservation: the one the actor's join in the fixture took
// before the transition (or a later allowed answer took). Relogin rows
// register a new device while the reservation still names the old one, so
// if access wrongly passed the answer would be a 409: a deny must be an
// access answer (401/403/404), never a reservation conflict.
func (f *matrixFixture) participantReport(surface string, body map[string]any) string {
	var p CommunicationCallParticipant
	if e := f.s.db.Where("call_id=? AND user_id=?", f.call, f.actor).First(&p).Error; e != nil || p.ReservationID == "" {
		f.t.Errorf("%s: the actor holds no reservation to report on: %v", surface, e)
		return probeDeny
	}
	payload := map[string]any{"deviceId": f.device, "reservationId": p.ReservationID, "seq": p.ReportSeq + 1}
	for k, v := range body {
		payload[k] = v
	}
	st, b, w := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/calls/"+f.call+"/participant", payload, f.actorC)
	if st == 200 && b["duplicate"] != true {
		return probeAllow
	}
	if !in(fmt.Sprint(st), "401", "403", "404") {
		f.t.Errorf("%s denied by %d, not by access: %s", surface, st, w.Body.String())
	}
	return probeDeny
}

// --- T037: the guest principal -------------------------------------------------
//
// A meeting guest holds a guest session (cookie), an admitted lobby place and
// a live call grant for the running call, plus one unused redemption left on
// its link. Each row applies one transition, then probes:
//   - guest_session: the guest's own meeting view;
//   - guest_call_token: a fresh call grant;
//   - guest_rtc: the already issued grant at the transport, and for a deny the
//     provider removal reached the fake LiveKit (latency recorded);
//   - guest_redeem: the link's remaining use;
//   - guest_live (T040): the meeting chat, a raised hand and a reaction;
//   - guest_breakout (T042): the host opens a room and puts the guest in it
//     with a member; the guest asks for that room's grant, and a grant it got
//     is refused again for another room;
//   - member_routes: a guest credential against company data (projects,
//     tasks, people, finance, reports, conversations, search, notifications,
//     realtime). It must deny in every row; the full route sweep is
//     TestGuestCredentialIsRejectedByEveryNonGuestRoute.

type guestMatrixFixture struct {
	*guestFixture
	lk          *matrixLiveKit
	guestC      *http.Cookie
	guestID     string
	call        string
	link        string
	token       string
	claims      liveKitClaims
	transitions time.Time
	latency     time.Duration
	// T042: the same transition for a guest in a breakout room.
	breakout                string
	breakoutRoom, otherRoom string
	breakoutGeneration      int64
}

var guestMatrixSurfaces = []string{"guest_session", "guest_call_token", "guest_rtc", "guest_redeem", "guest_live", "guest_breakout", "member_routes"}

func newGuestMatrixFixture(t *testing.T) *guestMatrixFixture {
	t.Helper()
	f := &guestMatrixFixture{guestFixture: newGuestFixture(t), lk: newMatrixLiveKit(t)}
	configureTestLiveKit(f.s, f.lk.server.URL)
	f.lk.occupied.Store(true)
	f.token, f.link = f.issue(map[string]any{"maxUses": 2})
	var g map[string]any
	f.guestC, g = f.redeem(f.token, "Matrix Guest")
	f.guestID = f.guestFixture.guestID(g)
	f.call = f.startCall()
	f.admit(f.guestID)
	_, joined, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, f.guestC)
	claims, e := parseCallToken(joined["token"].(string), testLiveKitSecret, testLiveKitKey)
	if e != nil {
		t.Fatal(e)
	}
	f.claims = claims
	return f
}

func (f *guestMatrixFixture) probe(name string) string {
	switch name {
	case "guest_session":
		st, b, _ := guestReq(f.t, f.s, "GET", "/api/meeting-guest/session", nil, f.guestC)
		return verdict(st == 200 && b["guest"].(map[string]any)["id"] == f.guestID)
	case "guest_call_token":
		st, b, _ := guestReq(f.t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, f.guestC)
		if st == 200 {
			// A new grant ends the previous one: guest_rtc probes the new one.
			claims, _ := parseCallToken(b["token"].(string), testLiveKitSecret, testLiveKitKey)
			f.claims = claims
		}
		return verdict(st == 200)
	case "guest_rtc":
		if f.s.authorizeMeetingGuestGrant(f.t.Context(), f.claims, f.call, false) == nil {
			return probeAllow
		}
		if _, e := f.s.RunMeetingGuestRevocations(f.t.Context()); e != nil {
			f.t.Fatal(e)
		}
		if _, e := f.s.RunCallCleanup(f.t.Context()); e != nil {
			f.t.Fatal(e)
		}
		at, removed := f.lk.removedAt(f.claims.Subject)
		if !removed {
			f.t.Errorf("guest grant denied but never removed at the provider")
			return probeAllow
		}
		f.latency = at.Sub(f.transitions)
		return probeDeny
	case "guest_redeem":
		f.s.guestRedeems = newAttemptLimiter(guestRedeemAddressLimit)
		st, _, _ := guestReq(f.t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": f.token, "displayName": "Second"}, nil)
		return verdict(st == 200)
	// T040: the admitted guest's meeting chat (read and write), hand and
	// reaction. They must agree: all allowed or none.
	case "guest_live":
		st, _, _ := guestReq(f.t, f.s, "POST", "/api/meeting-guest/chat", map[string]any{"clientMessageId": newID("gm"), "body": "Guest in the meeting"}, f.guestC)
		chat := st == 200
		st, _, _ = guestReq(f.t, f.s, "POST", "/api/meeting-guest/hands/raise", map[string]any{}, f.guestC)
		hand := st == 200
		st, _, _ = guestReq(f.t, f.s, "POST", "/api/meeting-guest/reactions", map[string]any{"emoji": "👏"}, f.guestC)
		reaction := st == 202
		st, b, _ := guestReq(f.t, f.s, "GET", "/api/meeting-guest/live", nil, f.guestC)
		read := st == 200 && len(asList(b["chat"])) > 0
		if chat != hand || chat != reaction || chat != read {
			f.t.Errorf("guest_live disagrees: chat=%v hand=%v reaction=%v read=%v", chat, hand, reaction, read)
		}
		return verdict(chat && hand && reaction && read)
	case "guest_breakout":
		return f.breakout
	case "member_routes":
		root := "/api/companies/" + f.cid
		for _, path := range []string{root + "/workspace", root + "/bootstrap", root + "/tasks", root + "/expenses", root + "/finance/events", root + "/reports/tasks/summary",
			root + "/goals", root + "/conversations", root + "/conversations/" + f.room + "/messages", root + "/communication/search?q=planning", root + "/meetings/" + f.meeting,
			root + "/meetings/" + f.meeting + "/guests?occurrenceId=" + f.occurrence, root + "/meetings/" + f.meeting + "/occurrences/" + f.occurrence + "/live",
			root + "/calls/" + f.call, root + "/calls/" + f.call + "/work-links", root + "/conversations/" + f.room + "/huddle", root + "/conversations/" + f.room + "/tabs", root + "/connect/v2/stream", "/api/auth/session", "/api/companies",
			// T044: guests never see a recording's state, list or bytes.
			root + "/calls/" + f.call + "/recording", root + "/recordings", root + "/conversations/" + f.room + "/recordings",
			// T045: nor live captions, transcripts or the captions switch.
			root + "/calls/" + f.call + "/captions", root + "/transcripts", root + "/conversations/" + f.room + "/transcripts", root + "/transcripts/cap_any", root + "/caption-settings"} {
			if st, _, _ := guestReq(f.t, f.s, "GET", path, nil, f.guestC); st < 400 {
				f.t.Errorf("guest reached %s: %d", path, st)
				return probeAllow
			}
		}
		// T044: nor start, consent to or stop one.
		// T045: nor start, consent to or stop captions.
		for _, path := range []string{"/recording", "/recording/consent", "/recording/stop", "/captions", "/captions/consent", "/captions/stop"} {
			if st, _, _ := guestReq(f.t, f.s, "POST", root+"/calls/"+f.call+path, map[string]any{"retryKey": "guest", "recordingId": "rec_any", "sessionId": "cap_any", "decision": "granted"}, f.guestC); st < 400 {
				f.t.Errorf("guest reached POST %s: %d", path, st)
				return probeAllow
			}
		}
		return probeDeny
	}
	f.t.Fatalf("unknown guest surface %s", name)
	return ""
}

// breakoutVerdict: the room was opened before the transition (openBreakout).
func (f *guestMatrixFixture) breakoutVerdict() string {
	ask := func(room string) int {
		st, _, _ := guestReq(f.t, f.s, "POST", "/api/meeting-guest/breakouts/token", map[string]any{"roomId": room, "generation": f.breakoutGeneration}, f.guestC)
		return st
	}
	if st := ask(f.otherRoom); st == 200 {
		f.t.Error("guest got a grant for a room it was not put in")
		return probeAllow
	}
	st := ask(f.breakoutRoom)
	return statusVerdict(st, st == 200)
}

// openBreakout puts the guest and Alice in a breakout room. The guest's
// main-call grant ends with the move, so guest_breakout runs on a fixture of
// its own (the row's breakout_room subtest).
func (f *guestMatrixFixture) openBreakout() {
	f.t.Helper()
	base := f.root + "/meetings/" + f.meeting + "/occurrences/" + f.occurrence + "/breakouts"
	people := []map[string]any{{"kind": "member", "id": f.alice}, {"kind": "guest", "id": f.guestID}}
	out := financeOK(f.t, f.s, "POST", base, map[string]any{"expectedVersion": 0, "rooms": []map[string]any{{"name": "With Alice", "people": people}, {"name": "Other"}}}, f.ownerC)
	rooms := asList(out["breakouts"].(map[string]any)["rooms"])
	f.breakoutRoom, f.otherRoom = rooms[0].(map[string]any)["id"].(string), rooms[1].(map[string]any)["id"].(string)
	f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("guest_id=?", f.guestID).Update("breakouts", true)
	financeOK(f.t, f.s, "POST", base+"/open", map[string]any{"expectedVersion": 1}, f.ownerC)
	var place ConnectBreakoutAssignment
	if e := f.s.db.First(&place, "principal_id=?", f.guestID).Error; e != nil || !place.InRoom {
		f.t.Fatalf("guest not moved: %+v %v", place, e)
	}
	f.breakoutGeneration = place.Generation
}

func TestRevocationMatrixGuest(t *testing.T) {
	all := []string{"guest_session", "guest_call_token", "guest_rtc", "guest_redeem", "guest_live", "guest_breakout"}
	held := []string{"guest_session", "guest_call_token", "guest_rtc", "guest_live", "guest_breakout"}
	transitions := []struct {
		name   string
		apply  func(f *guestMatrixFixture)
		allows []string
	}{
		{"none", func(f *guestMatrixFixture) {}, all},
		{"link_revoked", func(f *guestMatrixFixture) {
			financeOK(f.t, f.s, "POST", f.linksPath()+"/"+f.link+"/revoke", map[string]any{}, f.ownerC)
		}, nil},
		// Link expiry and the use cap bound redemption only: a guest already
		// in the meeting keeps its place until the occurrence is over.
		{"link_expired", func(f *guestMatrixFixture) {
			f.s.db.Model(&ConnectMeetingGuestLink{}).Where("id=?", f.link).Update("expires_at", time.Now().UTC().Add(-time.Second))
		}, held},
		{"cap_reached", func(f *guestMatrixFixture) {
			f.s.db.Model(&ConnectMeetingGuestLink{}).Where("id=?", f.link).Update("use_count", gorm.Expr("max_uses"))
		}, held},
		{"meeting_cancelled", func(f *guestMatrixFixture) {
			financeOK(f.t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/cancel", map[string]any{"expectedVersion": 1}, f.ownerC)
		}, nil},
		{"occurrence_cancelled", func(f *guestMatrixFixture) {
			financeOK(f.t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/cancel", map[string]any{"expectedVersion": 1, "occurrenceId": f.occurrence}, f.ownerC)
		}, nil},
		{"occurrence_ended", func(f *guestMatrixFixture) {
			f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Updates(map[string]any{"start_at": time.Now().UTC().Add(-3 * time.Hour), "end_at": time.Now().UTC().Add(-meetingGuestOverrun - time.Second)})
		}, nil},
		{"host_removed_from_room", func(f *guestMatrixFixture) {
			f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.room, f.owner).Updates(map[string]any{"active": false, "left_at": nowString()})
		}, nil},
		{"host_company_departure", func(f *guestMatrixFixture) {
			f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, f.owner).Update("active", false)
		}, nil},
		{"host_suspended", func(f *guestMatrixFixture) {
			f.s.db.Model(&User{}).Where("id=?", f.owner).Update("suspended", true)
		}, nil},
		{"guest_removed", func(f *guestMatrixFixture) {
			financeOK(f.t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/guests/"+f.guestID+"/remove", map[string]any{}, f.ownerC)
		}, []string{"guest_redeem"}},
		{"guest_left", func(f *guestMatrixFixture) {
			guestReq(f.t, f.s, "POST", "/api/meeting-guest/leave", map[string]any{}, f.guestC)
		}, []string{"guest_redeem"}},
		{"call_ended", func(f *guestMatrixFixture) {
			f.s.db.Model(&CommunicationCall{}).Where("id=?", f.call).Update("state", "ended")
		}, []string{"guest_session", "guest_redeem", "guest_live"}},
		// T044: until guest consent exists, a recording of the call (pending
		// here; starting one is refused while the guest is in the call) ends
		// the guest's media and refuses new guest tokens; the session, the
		// lobby and the meeting chat stay.
		{"recording_pending", func(f *guestMatrixFixture) {
			var room string
			f.s.db.Model(&CommunicationCall{}).Where("id=?", f.call).Pluck("conversation_id", &room)
			now := time.Now().UTC()
			if e := f.s.db.Create(&ConnectCallRecording{ID: newID("rec"), CompanyID: f.cid, ConversationID: room, CallID: f.call, RequestedBy: f.owner, RetryKey: "matrix-guest", State: recordingConsentPending, ConsentDeadlineAt: now.Add(time.Minute), RequestedAt: now, UpdatedAt: now}).Error; e != nil {
				f.t.Fatal(e)
			}
		}, []string{"guest_session", "guest_redeem", "guest_live"}},
		// T045: the same for live captions (guests cannot consent yet): while
		// captions run the guest's media ends and new guest tokens are
		// refused (captions_no_guests); session, lobby and chat stay.
		{"captions_running", func(f *guestMatrixFixture) {
			var room string
			f.s.db.Model(&CommunicationCall{}).Where("id=?", f.call).Pluck("conversation_id", &room)
			now := time.Now().UTC()
			if e := f.s.db.Create(&ConnectCaptionSession{ID: newID("cap"), CompanyID: f.cid, ConversationID: room, CallID: f.call, RequestedBy: f.owner, RetryKey: "matrix-guest", State: captionActive, Reason: "requested", Version: 1, RetentionDays: 90, StartedAt: now, UpdatedAt: now}).Error; e != nil {
				f.t.Fatal(e)
			}
		}, []string{"guest_session", "guest_redeem", "guest_live"}},
		// Every member left the call: after guestAloneWindow the presence job
		// ends the joined guest's media; the guest waits in the lobby and
		// cannot rejoin until a member is back.
		{"members_left_call", func(f *guestMatrixFixture) {
			f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("guest_id=? AND active=?", f.guestID, true).Update("joined_at", time.Now().UTC())
			// The room still has the guest itself: only guest identities.
			f.lk.listOnly(f.claims.Subject)
			now := time.Now().UTC()
			if _, e := f.s.RunMeetingGuestPresence(f.t.Context(), now); e != nil {
				f.t.Fatal(e)
			}
			evicted := 1
			if f.breakoutRoom != "" {
				evicted = 0 // T042: this guest has no main-call grant.
			}
			if n, e := f.s.RunMeetingGuestPresence(f.t.Context(), now.Add(guestAloneWindow+guestPresenceInterval)); e != nil || n != evicted {
				f.t.Fatalf("presence job: %d %v", n, e)
			}
		}, []string{"guest_session", "guest_redeem", "guest_live"}},
	}
	var table strings.Builder
	table.WriteString("\n| guest / transition | " + strings.Join(guestMatrixSurfaces, " | ") + " | rtc removal |\n|---|")
	for range guestMatrixSurfaces {
		table.WriteString("---|")
	}
	table.WriteString("---|\n")
	for _, tr := range transitions {
		t.Run(tr.name, func(t *testing.T) {
			breakout := ""
			t.Run("breakout_room", func(t *testing.T) { // T042
				b := newGuestMatrixFixture(t)
				b.openBreakout()
				tr.apply(b)
				breakout = b.breakoutVerdict()
			})
			f := newGuestMatrixFixture(t)
			f.breakout = breakout
			f.transitions = time.Now()
			tr.apply(f)
			table.WriteString("| guest / " + tr.name + " |")
			for _, name := range guestMatrixSurfaces {
				got, want := f.probe(name), verdict(in(name, tr.allows...))
				mark := got
				if got != want {
					t.Errorf("%s: %s %s, want %s", tr.name, name, got, want)
					mark += " (UNEXPECTED, want " + want + ")"
				}
				table.WriteString(" " + mark + " |")
			}
			if f.latency > 0 {
				table.WriteString(fmt.Sprintf(" %.0f ms |\n", float64(f.latency.Microseconds())/1000))
			} else {
				table.WriteString(" |\n")
			}
		})
	}
	t.Log(table.String())
}
