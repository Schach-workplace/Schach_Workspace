package platform

import (
	"bytes"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// renew asks for a new grant on the device's current reservation.
func (f *lifecycleFixture) renew(t *testing.T, c *http.Cookie, device, reservation string, body map[string]any) (int, map[string]any) {
	t.Helper()
	payload := map[string]any{"deviceId": device, "reservationId": reservation}
	for k, v := range body {
		payload[k] = v
	}
	st, b, _ := req(t, f.s, "POST", f.path("/renew"), payload, c)
	return st, b
}

func (f *lifecycleFixture) handoff(t *testing.T, c *http.Cookie, device string) (int, map[string]any) {
	t.Helper()
	st, b, _ := req(t, f.s, "POST", f.path("/handoff"), map[string]any{"deviceId": device}, c)
	return st, b
}

func (f *lifecycleFixture) claims(t *testing.T, answer map[string]any) liveKitClaims {
	t.Helper()
	token, _ := answer["token"].(string)
	claims, e := parseCallToken(token, testLiveKitSecret, testLiveKitKey)
	if e != nil {
		t.Fatal("join answer without a valid token", answer, e)
	}
	return claims
}

func (f *lifecycleFixture) transitions(t *testing.T, user string) []CommunicationCallTransition {
	t.Helper()
	var rows []CommunicationCallTransition
	f.s.db.Where("call_id=? AND user_id=?", f.call, user).Order("started_at,id").Find(&rows)
	return rows
}

// ringEvents counts the events that make a device ring or re-poll the
// invitation: nothing a reconnect or handoff may append.
func (f *lifecycleFixture) ringEvents(t *testing.T) int {
	t.Helper()
	return len(f.events(t, "call_started", "call_invitation_changed"))
}

func (f *lifecycleFixture) removalQueued(t *testing.T, identity string) bool {
	t.Helper()
	var n int64
	f.s.db.Model(&CommunicationCallJob{}).Where("call_id=? AND operation=? AND identity=?", f.call, "RemoveParticipant", identity).Count(&n)
	return n == 1
}

func reservationOf(answer map[string]any) (string, float64) {
	p, _ := answer["participant"].(map[string]any)
	reservation, _ := p["reservationId"].(string)
	epoch, _ := p["deviceEpoch"].(float64)
	return reservation, epoch
}

// T033.01/.02: a dropped device renews its grant on the same reservation. The
// old grant is closed and its provider participant removed (no duplicate
// publisher), nobody rings, and the measurement closes when media is back.
func TestGrantRenewalKeepsTheReservationAndFencesTheOldGrant(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	st, _, bob := f.answer(t, f.webC, f.web)
	if st != 200 {
		t.Fatal(st)
	}
	_, joined := f.token(t, f.webC, f.web)
	old := f.claims(t, joined)
	f.mustReport(t, f.webC, f.web, bob, 1, "signaling", "")
	f.mustReport(t, f.webC, f.web, bob, 2, "media_active", "")
	rings := f.ringEvents(t)
	_, epoch := reservationOf(joined)

	st, renewed := f.renew(t, f.webC, f.web, bob, map[string]any{"cause": "network_change", "lossPermille": 35})
	if st != 200 || renewed["renewed"] != true {
		t.Fatal("renewal", st, renewed)
	}
	reservation, renewedEpoch := reservationOf(renewed)
	if reservation != bob || renewedEpoch != epoch {
		t.Fatalf("renewal changed the reservation: %s/%v -> %s/%v", bob, epoch, reservation, renewedEpoch)
	}
	fresh := f.claims(t, renewed)
	if fresh.Subject == old.Subject {
		t.Fatal("renewal reused the provider identity")
	}
	if e := f.s.authorizeCallGrant(t.Context(), old, f.cid, f.call, false); e == nil {
		t.Fatal("the dropped grant still authorizes after renewal")
	}
	if e := f.s.authorizeCallGrant(t.Context(), fresh, f.cid, f.call, true); e != nil {
		t.Fatal("renewed grant refused", e)
	}
	if !f.removalQueued(t, old.Subject) {
		t.Fatal("old provider participant not queued for removal")
	}
	if p := f.participant(t, f.member); p.State != participantReconnecting || p.Reason != "grant_renewal" {
		t.Fatalf("renewal must start the reconnect grace: %+v", p)
	}
	if f.ringEvents(t) != rings || f.incoming(t, f.webC) != 0 || f.incoming(t, f.phoneC) != 0 {
		t.Fatal("a renewal rang again")
	}
	// The report sequence continues on the same reservation.
	f.mustReport(t, f.webC, f.web, bob, 3, "media_active", "")
	rows := f.transitions(t, f.member)
	if len(rows) != 1 || rows[0].Kind != transitionRenewal || rows[0].Cause != "network_change" || rows[0].FromState != participantMediaActive ||
		rows[0].LossPermille == nil || *rows[0].LossPermille != 35 || rows[0].ResumedAt == nil || rows[0].ResumeMs == nil || rows[0].GenerationAfter == nil {
		t.Fatalf("renewal measurement %+v", rows)
	}
	if audits := connectAudits(t, f.s, f.cid, "connect_call_grant_renewed"); len(audits) != 1 {
		t.Fatalf("renewal audit %v", audits)
	}
	got := strings.Join(f.history(t, f.member), ",")
	if !strings.Contains(got, "reconnecting:reconnecting:server") || !strings.Contains(got, "grant_renewed:reconnecting:server") || !strings.HasSuffix(got, "media_active:media_active:client") {
		t.Fatal("history", got)
	}
}

// T033.02: renewal is bounded by the reservation (device, id, room epoch),
// the reconnect grace and a per-reservation limit; access is rechecked.
func TestRenewalIsRefusedOutsideTheGraceAndForOtherReservations(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	f.token(t, f.ownerC, f.ownerDevice) // Alice stays in the call throughout.
	bob := f.connected(t)
	for name, probe := range map[string]struct {
		c       *http.Cookie
		device  string
		body    map[string]any
		status  int
		code    string
		reserve string
	}{
		"other device":   {f.phoneC, f.phone, nil, 409, "stale_reservation", bob},
		"unknown":        {f.webC, f.web, nil, 409, "stale_reservation", "rsv_unknown"},
		"bad cause":      {f.webC, f.web, map[string]any{"cause": "because"}, 422, "validation", bob},
		"loss too large": {f.webC, f.web, map[string]any{"lossPermille": 1001}, 422, "validation", bob},
	} {
		if st, b := f.renew(t, probe.c, probe.device, probe.reserve, probe.body); st != probe.status || errorCode(b) != probe.code {
			t.Errorf("%s: %d %v", name, st, b)
		}
	}
	// Past the reconnect grace the device no longer holds the call.
	f.mustReport(t, f.webC, f.web, bob, 3, "reconnecting", "network_lost")
	f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, f.member).Update("updated_at", time.Now().UTC().Add(-callReconnectGrace-time.Second))
	if st, b := f.renew(t, f.webC, f.web, bob, nil); st != 410 || errorCode(b) != "reconnect_expired" {
		t.Fatal("renewal after the grace", st, b)
	}
	f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, f.member).Update("updated_at", time.Now().UTC())
	// The per-reservation limit.
	for i := 0; i < callRenewalLimit; i++ {
		f.s.db.Create(&CommunicationCallTransition{ID: newID("ctr"), CompanyID: f.cid, CallID: f.call, UserID: f.member, Kind: transitionRenewal, Cause: "unknown", ToDeviceID: f.web, ReservationID: bob, StartedAt: time.Now().UTC()})
	}
	if st, b := f.renew(t, f.webC, f.web, bob, nil); st != 429 || errorCode(b) != "renewal_limit" {
		t.Fatal("renewal limit", st, b)
	}
	f.s.db.Where("call_id=?", f.call).Delete(&CommunicationCallTransition{})
	if st, _ := f.renew(t, f.webC, f.web, bob, nil); st != 200 {
		t.Fatal("renewal inside the grace", st)
	}
	// A left device cannot renew; a revoked device is unknown.
	f.mustReport(t, f.webC, f.web, bob, 4, "left", "user_left")
	if st, b := f.renew(t, f.webC, f.web, bob, nil); st != 409 || errorCode(b) != "stale_reservation" {
		t.Fatal("renewal after leaving", st, b)
	}
	f.s.db.Model(&CommunicationDevice{}).Where("id=?", f.web).Update("active", false)
	if st, _ := f.renew(t, f.webC, f.web, bob, nil); st != 404 {
		t.Fatal("revoked device renewed", st)
	}
}

// QA-033-02: revoking access during a reconnect denies the renewal and the
// old grant; an ended call answers call_ended.
func TestRenewalDuringRevocationIsDenied(t *testing.T) {
	f := newLifecycleFixture(t, "group")
	bob := f.connected(t)
	f.mustReport(t, f.webC, f.web, bob, 3, "reconnecting", "network_lost")
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/members", map[string]any{"expectedVersion": 1, "userId": f.member, "role": "member", "active": false}, f.ownerC)
	if st, _ := f.renew(t, f.webC, f.web, bob, nil); st != 404 {
		t.Fatal("removed member renewed", st)
	}
	var active int64
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id=? AND active=?", f.call, f.member, true).Count(&active)
	if active != 0 {
		t.Fatal("revoked member keeps a grant")
	}
}

func TestRenewalOfAnEndedCallAnswersCallEnded(t *testing.T) {
	g := newLifecycleFixture(t, "dm")
	other := g.connected(t)
	financeOK(t, g.s, "POST", g.path("/end"), map[string]any{"expectedVersion": g.load(t).Version}, g.ownerC)
	if st, b := g.renew(t, g.webC, g.web, other, nil); st != 410 || errorCode(b) != "call_ended" {
		t.Fatal("renewal of an ended call", st, b)
	}
}

// T033.03 / E013 / E014: an explicit transfer from phone to web. The web
// device claims the reservation with a bumped device epoch, the phone's grant
// is fenced and its provider participant removed, the phone learns
// handed_off, nobody rings, and the whole transfer is audited and measured.
func TestExplicitHandoffPhoneToWeb(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	st, _, phoneReservation := f.answer(t, f.phoneC, f.phone)
	if st != 200 {
		t.Fatal(st)
	}
	_, joined := f.token(t, f.phoneC, f.phone)
	phoneClaims := f.claims(t, joined)
	_, phoneEpoch := reservationOf(joined)
	f.mustReport(t, f.phoneC, f.phone, phoneReservation, 1, "signaling", "")
	f.mustReport(t, f.phoneC, f.phone, phoneReservation, 2, "media_active", "")
	rings := f.ringEvents(t)

	st, moved := f.handoff(t, f.webC, f.web)
	if st != 200 || moved["handedOff"] != true {
		t.Fatal("handoff", st, moved)
	}
	webReservation, webEpoch := reservationOf(moved)
	if webReservation == "" || webReservation == phoneReservation || webEpoch != phoneEpoch+1 {
		t.Fatalf("handoff reservation %s epoch %v (phone %s %v)", webReservation, webEpoch, phoneReservation, phoneEpoch)
	}
	webClaims := f.claims(t, moved)
	if e := f.s.authorizeCallGrant(t.Context(), phoneClaims, f.cid, f.call, false); e == nil {
		t.Fatal("phone grant still authorizes after the handoff")
	}
	if e := f.s.authorizeCallGrant(t.Context(), webClaims, f.cid, f.call, true); e != nil {
		t.Fatal("web grant refused", e)
	}
	if !f.removalQueued(t, phoneClaims.Subject) {
		t.Fatal("phone provider participant not queued for removal (old tracks)")
	}
	p := f.participant(t, f.member)
	if p.DeviceID != f.web || p.State != participantAccepted || p.Reason != "handoff" || p.ReportSeq != 0 {
		t.Fatalf("participant after handoff %+v", p)
	}
	// The phone's terminal reason is handed_off, not an error, on both paths.
	if st, b := f.report(t, f.phoneC, f.phone, phoneReservation, 3, "reconnecting", "network_lost"); st != 410 || errorCode(b) != "handed_off" {
		t.Fatal("phone report after handoff", st, b)
	}
	if st, b := f.renew(t, f.phoneC, f.phone, phoneReservation, nil); st != 410 || errorCode(b) != "handed_off" {
		t.Fatal("phone renewal after handoff", st, b)
	}
	if st, code, _ := f.answer(t, f.phoneC, f.phone); st != 409 || code != "answered_elsewhere" {
		t.Fatal("phone silently took the call back", st, code)
	}
	if f.ringEvents(t) != rings || f.incoming(t, f.webC) != 0 || f.incoming(t, f.phoneC) != 0 || f.incoming(t, f.ownerC) != 0 {
		t.Fatal("a handoff rang again")
	}
	f.mustReport(t, f.webC, f.web, webReservation, 1, "signaling", "")
	f.mustReport(t, f.webC, f.web, webReservation, 2, "media_active", "")
	rows := f.transitions(t, f.member)
	if len(rows) != 1 || rows[0].Kind != transitionHandoff || rows[0].Cause != "explicit" || rows[0].FromDeviceID != f.phone || rows[0].ToDeviceID != f.web ||
		rows[0].FromReservationID != phoneReservation || rows[0].FromState != participantMediaActive || rows[0].ResumedAt == nil {
		t.Fatalf("handoff measurement %+v", rows)
	}
	audits := connectAudits(t, f.s, f.cid, "connect_call_handed_off")
	if len(audits) != 1 || audits[0]["before"].(map[string]any)["deviceId"] != f.phone || audits[0]["after"].(map[string]any)["deviceId"] != f.web {
		t.Fatalf("handoff audit %v", audits)
	}
	// A retry from the web is idempotent: same reservation, fresh grant.
	st, again := f.handoff(t, f.webC, f.web)
	if again["handedOff"] != false {
		t.Fatal("retried handoff", st, again)
	}
	if r, e := reservationOf(again); st != 200 || r != webReservation || e != webEpoch {
		t.Fatal("retried handoff changed the reservation", r, e)
	}
	// And back to the phone: the epoch moves again, the web learns handed_off,
	// and the phone's first grant stays dead.
	st, back := f.handoff(t, f.phoneC, f.phone)
	if _, e := reservationOf(back); st != 200 || e != webEpoch+1 {
		t.Fatal("handoff back", st, back)
	}
	if st, b := f.report(t, f.webC, f.web, webReservation, 3, "media_active", ""); st != 410 || errorCode(b) != "handed_off" {
		t.Fatal("web after handing back", st, b)
	}
	if e := f.s.authorizeCallGrant(t.Context(), phoneClaims, f.cid, f.call, true); e == nil {
		t.Fatal("replayed first phone grant authorizes")
	}
	if call := f.load(t); call.State != "active" {
		t.Fatal("a handoff ended the call", call.Phase)
	}
}

// A handoff needs a live reservation in the current room epoch, the room's
// call permission and the caller's own active device.
func TestHandoffRequiresALiveReservationAndAccess(t *testing.T) {
	f := newLifecycleFixture(t, "group")
	if st, b := f.handoff(t, f.webC, f.web); st != 409 || errorCode(b) != "handoff_unavailable" {
		t.Fatal("handoff without a reservation", st, b)
	}
	f.connected(t)
	if st, _ := f.handoff(t, f.phoneC, f.web); st != 404 {
		t.Fatal("handoff to a device of another session", st)
	}
	addPerson(t, f.s, f.ownerC, f.cid, "outsider@example.com", "member")
	outsider := login(t, f.s, "outsider@example.com")
	outsiderDevice := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Outsider"}, outsider)["id"].(string)
	for path, body := range map[string]map[string]any{"/handoff": {"deviceId": outsiderDevice}, "/renew": {"deviceId": outsiderDevice, "reservationId": "x"}} {
		if st, _, _ := req(t, f.s, "POST", f.path(path), body, outsider); st != 404 {
			t.Fatal("outsider", path, st)
		}
	}
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/members", map[string]any{"expectedVersion": 1, "userId": f.member, "role": "member", "active": false}, f.ownerC)
	if st, _ := f.handoff(t, f.phoneC, f.phone); st != 404 {
		t.Fatal("removed member handed off", st)
	}
	if audits := connectAudits(t, f.s, f.cid, "connect_call_handed_off"); len(audits) != 0 {
		t.Fatal("refused handoffs audited as done", audits)
	}
}

// T033.02: the device epoch fences an older grant of the same device once
// the device takes a new reservation (left, then answered again).
func TestDeviceEpochFencesAnOlderGrantOfTheSameDevice(t *testing.T) {
	f := newLifecycleFixture(t, "group")
	f.token(t, f.ownerC, f.ownerDevice) // Alice keeps the call open.
	_, _, bob := f.answer(t, f.webC, f.web)
	_, joined := f.token(t, f.webC, f.web)
	first := f.claims(t, joined)
	f.mustReport(t, f.webC, f.web, bob, 1, "left", "user_left")
	if st, _, _ := f.answer(t, f.webC, f.web); st != 200 {
		t.Fatal("answer again", st)
	}
	var grant CommunicationCallGrant
	f.s.db.First(&grant, "id=?", first.JWTID)
	if !grant.Active {
		t.Fatal("precondition: the old grant is still active until the next token")
	}
	if e := f.s.authorizeCallGrant(t.Context(), first, f.cid, f.call, true); e == nil {
		t.Fatal("a grant of the previous reservation authorizes on the same device")
	}
}

// A provider leave of the renewed (closed) grant arriving late never moves
// the device that is back on its new grant.
func TestLateProviderLeaveAfterRenewalIsIgnored(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	_, _, bob := f.answer(t, f.webC, f.web)
	_, joined := f.token(t, f.webC, f.web)
	old := f.claims(t, joined)
	f.mustReport(t, f.webC, f.web, bob, 1, "media_active", "")
	if st, _ := f.renew(t, f.webC, f.web, bob, map[string]any{"cause": "signal_lost"}); st != 200 {
		t.Fatal(st)
	}
	f.mustReport(t, f.webC, f.web, bob, 2, "media_active", "")
	room := f.load(t).Room
	body := liveKitEvent("participant_left", "EV_late", room, "RM_1", 1000, 1)
	deliverLiveKit(t, f.s, []byte(strings.Replace(string(body), `"identity":"someone"`, `"identity":"`+old.Subject+`"`, 1)))
	if p := f.participant(t, f.member); p.State != participantMediaActive {
		t.Fatalf("late leave of the renewed grant moved the device: %+v", p)
	}
}

func TestCallTransitionRetention(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	bob := f.connected(t)
	if st, _ := f.renew(t, f.webC, f.web, bob, nil); st != 200 {
		t.Fatal(st)
	}
	f.s.db.Model(&CommunicationCallTransition{}).Where("call_id=?", f.call).Update("started_at", time.Now().UTC().Add(-callTransitionRetention-time.Hour))
	if n, e := f.s.RunCallTransitionRetention(t.Context(), time.Now().UTC()); e != nil || n != 1 {
		t.Fatal("retention", n, e)
	}
}

// restoreParticipantColumnsAfter80 re-adds the migration 90 participant
// column after a test took migration 80 down and up again (80 down drops the
// participant table; in production 90 would be taken down first).
func restoreParticipantColumnsAfter80(t *testing.T, s *Server) {
	t.Helper()
	up, e := os.ReadFile("../migrations/90_call_reconnect_handoff.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	const column = "ALTER TABLE communication_call_participants ADD COLUMN device_epoch "
	for _, line := range strings.Split(string(up), "\n") {
		if strings.HasPrefix(line, column) {
			statement := strings.Replace(strings.TrimSpace(line), "ADD COLUMN ", "ADD COLUMN IF NOT EXISTS ", 1)
			if e := s.db.Exec(statement).Error; e != nil {
				t.Fatal(e)
			}
			return
		}
	}
	t.Fatal("migration 90 no longer adds the participant device epoch")
}

// Migration 90 is mirrored byte for byte, declares every column the models
// write, and goes down and up on PostgreSQL with a live handoff.
func TestMigration90MirrorsAndCoversModels(t *testing.T) {
	up, e := os.ReadFile("../migrations/90_call_reconnect_handoff.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"90_call_reconnect_handoff.up.sql", "90_call_reconnect_handoff.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	f := newLifecycleFixture(t, "dm")
	statement := &gorm.Statement{DB: f.s.db}
	if e := statement.Parse(&CommunicationCallTransition{}); e != nil {
		t.Fatal(e)
	}
	if !bytes.Contains(up, []byte("CREATE TABLE "+statement.Schema.Table+" (")) {
		t.Fatalf("table %s missing", statement.Schema.Table)
	}
	for _, field := range statement.Schema.Fields {
		if field.DBName != "" && !bytes.Contains(up, []byte("\n "+field.DBName+" ")) {
			t.Errorf("%s.%s is not created by migration 90", statement.Schema.Table, field.DBName)
		}
	}
	for _, column := range []string{"ALTER TABLE communication_call_participants ADD COLUMN device_epoch ", "ALTER TABLE communication_call_grants ADD COLUMN device_epoch "} {
		if !bytes.Contains(up, []byte(column)) {
			t.Errorf("missing %q", column)
		}
	}
	if os.Getenv("TEST_DATABASE_URL") == "" {
		return
	}
	down, _ := os.ReadFile("../migrations/90_call_reconnect_handoff.down.sql")
	bob := f.connected(t)
	for _, sql := range []string{string(down), string(up)} {
		if e := f.s.db.Exec(sql).Error; e != nil {
			t.Fatal(e)
		}
	}
	if e := f.s.db.Exec("INSERT INTO communication_call_transitions(id,company_id,call_id,user_id,kind,cause,to_device_id,reservation_id,device_epoch,started_at) VALUES('x',?,?,?,'teleport','unknown','d','r',0,now())", f.cid, f.call, f.member).Error; e == nil {
		t.Fatal("unbounded transition kind accepted")
	}
	if e := f.s.db.Exec("INSERT INTO communication_call_transitions(id,company_id,call_id,user_id,kind,cause,to_device_id,reservation_id,device_epoch,loss_permille,started_at) VALUES('y',?,?,?,'renewal','unknown','d','r',0,1001,now())", f.cid, f.call, f.member).Error; e == nil {
		t.Fatal("loss over 1000 accepted")
	}
	// After down/up the existing reservation and grant (epoch 0 again) still
	// work, and a handoff runs on the restored schema.
	if st, b := f.renew(t, f.webC, f.web, bob, nil); st != 200 {
		t.Fatal("renewal after down/up", st, b)
	}
	if st, b := f.handoff(t, f.phoneC, f.phone); st != 200 || b["handedOff"] != true {
		t.Fatal("handoff after down/up", st, b)
	}
	for _, sql := range []string{string(down), string(up)} {
		if e := f.s.db.Exec(sql).Error; e != nil {
			t.Fatal(e)
		}
	}
}
