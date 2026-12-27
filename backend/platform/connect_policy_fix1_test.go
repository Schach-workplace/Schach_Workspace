package platform

import (
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"errors"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T051 fix round 1. Each test reproduces one review finding.

func (f *retentionFixture) secondAdmin() (string, *http.Cookie) {
	f.t.Helper()
	id := addPerson(f.t, f.s, f.c, f.cid, "admin@example.com", "admin")
	return id, login(f.t, f.s, "admin@example.com")
}

// refusedEffect asserts that a change was refused with fresh numbers.
func refusedEffect(t *testing.T, what string, st int, b map[string]any) map[string]any {
	t.Helper()
	if st != 409 || apiCode(b) != "retention_confirmation_required" {
		t.Fatalf("%s: answered %d %v", what, st, b)
	}
	effect, _ := b["error"].(map[string]any)["effect"].(map[string]any)
	if effect == nil || effect["confirmation"] == "" {
		t.Fatalf("%s: no new numbers in the refusal: %v", what, b)
	}
	return effect
}

// I1: a company change was reviewed; then another administrator's change
// (an override reset, a hold released) exposes more content. The old
// confirmation must not delete it.
func TestConfirmationDoesNotCoverLaterChanges(t *testing.T) {
	for _, change := range []string{"override", "hold", "older content"} {
		t.Run(change, func(t *testing.T) {
			f := newRetentionFixture(t)
			room, other := f.room("group"), f.room("group")
			f.aged(other, "seen", "seen", 40)
			hidden := f.aged(room, "hidden", "hidden", 40)
			policies := f.base() + policyPath
			hold := ""
			switch change {
			case "override":
				f.setRoom(room, map[string]any{"messageRetentionDays": 300})
			case "hold":
				hold = financeOK(t, f.s, "POST", policies+"/holds", map[string]any{"conversationId": room, "reason": "x"}, f.c)["hold"].(map[string]any)["id"].(string)
			default:
				f.age(hidden, 1)
			}
			body := map[string]any{"messageRetentionDays": 30}
			seen := financeOK(t, f.s, "POST", policies+"/preview", body, f.c)
			if impactCount(seen, "messages") != 1 {
				t.Fatalf("reviewed impact %v", seen)
			}
			switch change {
			case "override":
				f.setRoom(room, map[string]any{"messageRetentionDays": nil})
			case "hold":
				release := policies + "/holds/" + hold + "/release"
				p := financeOK(t, f.s, "POST", release+"/preview", map[string]any{}, f.c)
				financeOK(t, f.s, "POST", release, map[string]any{"confirmation": p["confirmation"]}, f.c)
			default:
				f.age(hidden, 40)
			}
			body["expectedVersion"], body["confirmation"] = seen["version"], seen["confirmation"]
			st, b, _ := req(t, f.s, "PATCH", policies, body, f.c)
			effect := refusedEffect(t, change, st, b)
			if impactCount(effect, "messages") != 2 {
				t.Fatalf("new numbers %v", effect)
			}
			f.run()
			if f.purged(hidden) {
				t.Fatal("content nobody reviewed was deleted")
			}
			// Reviewed again, the same change goes through.
			body["confirmation"] = effect["confirmation"]
			financeOK(t, f.s, "PATCH", policies, body, f.c)
		})
	}
}

// I1: a room change was reviewed under one company policy and committed
// under another.
func TestRoomConfirmationIsBoundToCompanyPolicy(t *testing.T) {
	f := newRetentionFixture(t)
	room := f.room("group")
	f.aged(room, "m", "m", 40)
	f.setRoom(room, map[string]any{"messageRetentionDays": 300})
	// Back to the company's value: forever, nothing is deleted.
	path := f.base() + "/conversations/" + room + "/retention"
	seen := financeOK(t, f.s, "POST", path+"/preview", map[string]any{"messageRetentionDays": nil}, f.c)
	if seen["total"] != float64(0) {
		t.Fatal(seen)
	}
	f.set(map[string]any{"messageRetentionDays": 30})
	st, b, _ := req(t, f.s, "PATCH", path, map[string]any{"expectedVersion": seen["version"], "messageRetentionDays": nil, "confirmation": seen["confirmation"]}, f.c)
	if effect := refusedEffect(t, "reset under a shorter company policy", st, b); impactCount(effect, "messages") != 1 {
		t.Fatal(effect)
	}
}

// I1: a release confirmation belongs to the person, the moment and the
// policy it was shown for.
func TestHoldReleaseConfirmationIsBound(t *testing.T) {
	f := newRetentionFixture(t)
	_, admin := f.secondAdmin()
	room := f.room("group")
	f.aged(room, "m", "m", 40)
	hold := financeOK(t, f.s, "POST", f.base()+policyPath+"/holds", map[string]any{"reason": "x"}, f.c)["hold"].(map[string]any)["id"].(string)
	release := f.base() + policyPath + "/holds/" + hold + "/release"
	seen := financeOK(t, f.s, "POST", release+"/preview", map[string]any{}, f.c)
	if seen["total"] != float64(0) {
		t.Fatal(seen)
	}
	st, b, _ := req(t, f.s, "POST", release, map[string]any{"confirmation": seen["confirmation"]}, admin)
	refusedEffect(t, "another person's confirmation", st, b)
	f.set(map[string]any{"messageRetentionDays": 30})
	st, b, _ = req(t, f.s, "POST", release, map[string]any{"confirmation": seen["confirmation"]}, f.c)
	if effect := refusedEffect(t, "release after the policy changed", st, b); impactCount(effect, "messages") != 1 {
		t.Fatal(effect)
	}
}

// I1: with overlapping holds the preview says what still protects content.
func TestOverlappingHoldsAreNamed(t *testing.T) {
	f := newRetentionFixture(t)
	f.s.opts.MessageRetentionDays = 365 // a deployment that does not keep messages forever
	room := f.room("group")
	f.aged(room, "m", "m", 400)
	place := func(body map[string]any) string {
		body["reason"] = "x"
		return financeOK(t, f.s, "POST", f.base()+policyPath+"/holds", body, f.c)["hold"].(map[string]any)["id"].(string)
	}
	company, inRoom := place(map[string]any{}), place(map[string]any{"conversationId": room, "kind": "messages"})
	place(map[string]any{"kind": "files"})
	seen := financeOK(t, f.s, "POST", f.base()+policyPath+"/holds/"+inRoom+"/release/preview", map[string]any{}, f.c)
	if seen["total"] != float64(0) {
		t.Fatal("content under another hold counted as deleted", seen)
	}
	still := asList(seen["stillHeldBy"])
	if len(still) != 1 || still[0].(map[string]any)["id"] != company || seen["stillHeld"] != float64(1) {
		t.Fatalf("protecting hold not named: %v", seen)
	}
}

// I2: two database sessions. A hold that returned success always wins over a
// purge, also for a company that never had a policy row; the same for the
// 30-day housekeeping of finished schedules.
func TestHoldWinsAgainstConcurrentPurge(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("needs two PostgreSQL sessions")
	}
	for _, scope := range []string{"company", "room"} {
		t.Run(scope+" hold first", func(t *testing.T) {
			f := newRetentionFixture(t)
			f.s.opts.MessageRetentionDays = 365 // a deployment that does not keep messages forever
			room := f.room("group")
			id := f.aged(room, "m", "m", 400)
			done := time.Now().UTC().AddDate(0, 0, -100)
			row := ConnectScheduledMessage{ID: newID("sch"), CompanyID: f.cid, ConversationID: room, SenderID: f.owner, ClientMessageID: "s1", Body: "Failed text", SendAt: done, TimeZone: "UTC", LocalTime: "2026-01-01T10:00", Status: scheduleFailed, FailureReason: "room_access", Version: 1, FinishedAt: &done, CreatedAt: done, UpdatedAt: done}
			if e := f.s.db.Create(&row).Error; e != nil {
				t.Fatal(e)
			}
			// Session 1: the hold's transaction, as placeRetentionHold takes
			// its locks, not committed yet.
			tx := f.s.db.Begin()
			defer tx.Rollback()
			conversation := ""
			if scope == "room" {
				conversation = room
				if e := lockCommunicationRow(tx, "UPDATE").First(&Conversation{}, "id=?", room).Error; e != nil {
					t.Fatal(e)
				}
			}
			if _, e := lockCompanyPolicy(tx, f.cid); e != nil {
				t.Fatal(e)
			}
			if e := tx.Create(&ConnectRetentionHold{ID: newID("hold"), CompanyID: f.cid, ConversationID: conversation, Reason: "x", PlacedBy: f.owner, PlacedAt: time.Now().UTC()}).Error; e != nil {
				t.Fatal(e)
			}
			// Session 2: the purges start now.
			type result struct {
				name  string
				wrong bool
				e     error
			}
			results := make(chan result, 2)
			go func() {
				purged, e := f.s.purgeRetentionItem(t.Context(), messageRetentionSource(), retentionItem{ID: id, CompanyID: f.cid, ConversationID: room}, time.Now())
				results <- result{"message purge", purged, e}
			}()
			go func() {
				n, e := f.s.RunScheduledMessagePurge(t.Context(), time.Now())
				results <- result{"schedule housekeeping", n != 0, e}
			}()
			early := []result{}
			select {
			case r := <-results:
				early = append(early, r)
			case <-time.After(3 * time.Second):
			}
			if e := tx.Commit().Error; e != nil {
				t.Fatal(e)
			}
			for len(early) < 2 {
				select {
				case r := <-results:
					early = append(early, r)
				case <-time.After(20 * time.Second):
					t.Fatal("a purge never finished")
				}
			}
			for _, r := range early {
				if r.e != nil || r.wrong {
					t.Errorf("%s overtook a %s hold: %v", r.name, scope, r.e)
				}
			}
		})
		// The purge is first: the hold request waits for it, so nothing
		// disappears after the hold has answered.
		t.Run(scope+" purge first", func(t *testing.T) {
			f := newRetentionFixture(t)
			f.s.opts.MessageRetentionDays = 365 // a deployment that does not keep messages forever
			room := f.room("group")
			id := f.aged(room, "m", "m", 400)
			inside, proceed := make(chan struct{}), make(chan struct{})
			src := messageRetentionSource()
			src.Purge = func(tx *gorm.DB, item retentionItem, c Conversation) error {
				close(inside)
				<-proceed
				return purgeMessageContent(tx, item, c)
			}
			purge := make(chan error, 1)
			go func() {
				_, e := f.s.purgeRetentionItem(t.Context(), src, retentionItem{ID: id, CompanyID: f.cid, ConversationID: room}, time.Now())
				purge <- e
			}()
			select {
			case <-inside:
			case e := <-purge:
				t.Fatalf("the purge ended without purging: %v", e)
			}
			body := map[string]any{"reason": "x"}
			if scope == "room" {
				body["conversationId"] = room
			}
			placed := make(chan int, 1)
			go func() {
				st, _, _ := req(t, f.s, "POST", f.base()+policyPath+"/holds", body, f.c)
				placed <- st
			}()
			select {
			case st := <-placed:
				close(proceed)
				<-purge
				t.Fatalf("the %s hold answered %d while a purge was still running", scope, st)
			case <-time.After(3 * time.Second):
			}
			close(proceed)
			if e := <-purge; e != nil {
				t.Fatal(e)
			}
			if st := <-placed; st != 200 {
				t.Fatal("hold after the purge", st)
			}
		})
	}
}

// I3: the export names nobody in connection with a room that is not public
// to the requesting administrator.
func TestAuditExportPseudonymisesPrivateRoomPeople(t *testing.T) {
	f := newRetentionFixture(t)
	adminID, admin := f.secondAdmin()
	private := createRoom(t, f.s, f.c, f.cid, map[string]any{"title": "layoffs", "kind": "channel", "participantIds": []string{f.uid}})
	public := createRoom(t, f.s, f.c, f.cid, map[string]any{"title": "news", "kind": "channel", "public": true})
	banned := createRoom(t, f.s, f.c, f.cid, map[string]any{"title": "banned", "kind": "channel", "public": true})
	financeOK(t, f.s, "POST", f.base()+"/conversations/"+private+"/leave", map[string]any{}, f.mc)
	financeOK(t, f.s, "POST", f.base()+"/conversations/"+public+"/join", map[string]any{}, f.mc)
	financeOK(t, f.s, "POST", f.base()+"/conversations/"+banned+"/join", map[string]any{}, f.mc)
	financeOK(t, f.s, "POST", f.base()+"/conversations/"+banned+"/bans", map[string]any{"userId": adminID, "reason": "x"}, f.c)
	// A company-level subject whose detail points at the private room.
	financeOK(t, f.s, "POST", f.base()+policyPath+"/holds", map[string]any{"conversationId": private, "reason": "x"}, f.c)
	waitNextSecond()
	base := f.base() + policyPath + "/audit-exports"
	export := func(key string) ([][]string, string, string) {
		t.Helper()
		id := financeOK(t, f.s, "POST", base, exportBody(key), admin)["export"].(map[string]any)["id"].(string)
		financeOK(t, f.s, "POST", base+"/"+id+"/approve", map[string]any{}, f.c)
		st, _, w := req(t, f.s, "POST", base+"/"+id+"/download", map[string]any{}, admin)
		if st != 200 {
			t.Fatal(st, w.Body.String())
		}
		rows, e := csv.NewReader(strings.NewReader(w.Body.String())).ReadAll()
		if e != nil {
			t.Fatal(e)
		}
		return rows[1:], w.Body.String(), id
	}
	rows, file, exportID := export("i3-a")
	leaver, publicSeen := "", false
	for _, r := range rows {
		line := strings.Join(r, " ")
		switch {
		case strings.Contains(r[3], public):
			publicSeen = publicSeen || r[1] == f.uid
		case strings.HasPrefix(r[3], "room:") || strings.HasPrefix(r[3], "hold:"):
			if strings.Contains(line, f.uid) || strings.Contains(line, f.owner) || strings.Contains(line, adminID) || strings.Contains(line, private) || strings.Contains(line, banned) {
				t.Errorf("a person or room that is not public to the requester is named: %v", r)
			}
			if r[2] == "connect_room_left" {
				leaver = r[1]
			}
		}
	}
	if !publicSeen {
		t.Errorf("people in a public channel must stay readable:\n%s", file)
	}
	if !strings.HasPrefix(leaver, "usr_ref_") {
		t.Fatalf("leaver %q:\n%s", leaver, file)
	}
	if rows[0][2] != "export_notice" || !strings.Contains(strings.ToLower(rows[0][4]), "replaced") {
		t.Errorf("the file does not say that people and rooms were replaced: %v", rows[0])
	}
	// Not derivable from what the file or the API shows.
	naive := sha256.Sum256([]byte(exportID + "|" + f.uid))
	if strings.HasSuffix(leaver, hex.EncodeToString(naive[:6])) {
		t.Error("the pseudonym can be recomputed from the visible export ID")
	}
	again, _, _ := export("i3-b")
	for _, r := range again {
		if r[1] == leaver {
			t.Fatal("the same pseudonym appears in two exports")
		}
	}
}

// Minor: refusals by state (too early, expired, decided) are audited too.
func TestAuditExportStateRefusalsAreAudited(t *testing.T) {
	f := newRetentionFixture(t)
	_, admin := f.secondAdmin()
	base := f.base() + policyPath + "/audit-exports"
	id := financeOK(t, f.s, "POST", base, exportBody("a"), f.c)["export"].(map[string]any)["id"].(string)
	if st, _, _ := req(t, f.s, "POST", base+"/"+id+"/download", map[string]any{}, f.c); st != 409 {
		t.Fatal(st)
	}
	f.s.db.Model(&ConnectAuditExport{}).Where("id=?", id).Update("decide_by", time.Now().UTC().Add(-time.Minute))
	if st, _, _ := req(t, f.s, "POST", base+"/"+id+"/approve", map[string]any{}, admin); st != 410 {
		t.Fatal(st)
	}
	codes := map[string]bool{}
	for _, row := range connectAudits(t, f.s, f.cid, "connect_audit_export_denied") {
		codes[row["after"].(map[string]any)["code"].(string)] = true
	}
	if !codes["export_not_approved"] || !codes["export_expired"] {
		t.Fatalf("audited refusals %v", codes)
	}
}

// Minor: a hold on messages can include their files in one step.
func TestMessageHoldCanIncludeFiles(t *testing.T) {
	f := newRetentionFixture(t)
	room := f.room("group")
	_, media := f.agedFile(room, "held", 400)
	holds := f.base() + policyPath + "/holds"
	financeOK(t, f.s, "POST", holds, map[string]any{"conversationId": room, "kind": "messages", "includeFiles": true, "reason": "x"}, f.c)
	f.s.db.Model(&CommunicationMedia{}).Where("id=?", media).Update("expires_at", time.Now().UTC().Add(-time.Hour).Format(time.RFC3339Nano))
	if n, e := f.s.RunMediaCleanup(t.Context()); e != nil || n != 0 || f.mediaState(media) != "clean" {
		t.Fatal("the files of held messages were deleted", n, e)
	}
	if len(connectAudits(t, f.s, f.cid, "connect_retention_hold_placed")) != 2 {
		t.Fatal("both holds must be audited")
	}
	if st, _, _ := req(t, f.s, "POST", holds, map[string]any{"kind": "files", "includeFiles": true, "reason": "x"}, f.c); st != 422 {
		t.Fatal("includeFiles is for a hold on messages", st)
	}
}

// Minor: global offboarding keeps the last administrator of a company
// without a founder, and does not count a suspended founder.
func TestGlobalOffboardingKeepsLastAdministrator(t *testing.T) {
	f := newRetentionFixture(t)
	adminID, _ := f.secondAdmin()
	if e := f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, f.owner).Update("role", "member").Error; e != nil {
		t.Fatal(e)
	}
	f.c = login(t, f.s, "founder@example.com")
	if st, _, w := req(t, f.s, "POST", "/api/admin/users/"+adminID+"/offboard", nil, f.c); st != 422 || !strings.Contains(w.Body.String(), "administrator") {
		t.Fatal("the last administrator was offboarded", st, w.Body.String())
	}
}

// I1: the confirmation itself: signed, for one person, one state, the shown
// numbers and ten minutes.
func TestRetentionConfirmationRules(t *testing.T) {
	s, _ := testServer(t)
	a := &conversationScope{CompanyID: "c", UserID: "u"}
	count := int64(5)
	review := retentionReview{Subject: "subject", State: "state", Shortens: true, Count: func(time.Time) ([]retentionImpact, error) {
		return []retentionImpact{{Kind: "messages", Count: count}}, nil
	}}
	now := time.Now()
	effect, e := s.retentionEffect(a, review, now)
	if e != nil {
		t.Fatal(e)
	}
	token := effect["confirmation"].(string)
	check := func(name string, want bool, a *conversationScope, review retentionReview, token string, at time.Time) {
		t.Helper()
		e := s.confirmRetention(a, review, token, at)
		var refusal *retentionRefusal
		if want && e != nil || !want && !errors.As(e, &refusal) {
			t.Errorf("%s: %v", name, e)
		}
	}
	check("as reviewed", true, a, review, token, now.Add(9*time.Minute))
	check("expired", false, a, review, token, now.Add(retentionReviewTTL))
	check("from the future", false, a, review, token, now.Add(-time.Minute))
	check("another person", false, &conversationScope{CompanyID: "c", UserID: "v"}, review, token, now)
	check("another company", false, &conversationScope{CompanyID: "d", UserID: "u"}, review, token, now)
	check("altered", false, a, review, "x"+token, now)
	check("no confirmation", false, a, review, "", now)
	changed := review
	changed.State = "other"
	check("another state", false, a, changed, token, now)
	changed = review
	changed.Subject = "other"
	check("another change", false, a, changed, token, now)
	count = 6
	check("more than shown", false, a, review, token, now)
	count = 4
	check("less than shown", true, a, review, token, now)
	count = 0
	harmless := review
	harmless.Shortens = false
	check("nothing to review", true, a, harmless, "", now)
	harmless.Always = true
	check("a release always needs one", false, a, harmless, "", now)
}

// A source with its own period (workflow runs, 90 days) and a purge that
// covers several rows (the hands of a meeting) spares what is newer.
func TestRetentionSourcePeriodAndCutoff(t *testing.T) {
	f := newRetentionFixture(t)
	room := f.room("group")
	if e := f.s.db.AutoMigrate(&retentionProbe{}); e != nil {
		t.Fatal(e)
	}
	for id, days := range map[string]int{"old": 91, "new": 89} {
		if e := f.s.db.Create(&retentionProbe{ID: id, CompanyID: f.cid, ConversationID: room, State: "meeting", ReadyAt: time.Now().UTC().AddDate(0, 0, -days)}).Error; e != nil {
			t.Fatal(e)
		}
	}
	f.s.extraRetention = []retentionSource{{Kind: "probes", Label: "Probes", Class: retainMessages, Table: "retention_probes", IDExpr: "retention_probes.state", Age: "retention_probes.ready_at",
		Days: func(r effectiveRetention) int { return min(90, r.Messages.Days) },
		Live: func(db *gorm.DB) *gorm.DB { return db.Model(&retentionProbe{}) },
		Purge: func(tx *gorm.DB, item retentionItem, _ Conversation) error {
			return tx.Where("state=? AND ready_at<?", item.ID, item.Cutoff).Delete(&retentionProbe{}).Error
		}}}
	left := func() []string {
		ids := []string{}
		f.s.db.Model(&retentionProbe{}).Order("id").Pluck("id", &ids)
		return ids
	}
	// A hold on the kind it is held with keeps it.
	f.s.extraRetention[0].HeldWith = "messages"
	hold := ConnectRetentionHold{ID: newID("hold"), CompanyID: f.cid, Kind: "messages", Reason: "x", PlacedBy: f.owner, PlacedAt: time.Now().UTC()}
	if e := f.s.db.Create(&hold).Error; e != nil {
		t.Fatal(e)
	}
	f.run()
	if got := left(); len(got) != 2 {
		t.Fatal("held with messages", got)
	}
	if seen := financeOK(t, f.s, "POST", f.base()+policyPath+"/holds/"+hold.ID+"/release/preview", map[string]any{}, f.c); impactCount(seen, "probes") != 1 {
		t.Fatal(seen)
	}
	f.s.db.Delete(&hold)
	f.run()
	if got := left(); len(got) != 1 || got[0] != "new" {
		t.Fatal("90 days", got)
	}
	// Shorter message retention wins over the fixed period, and is previewed.
	if seen := financeOK(t, f.s, "POST", f.base()+policyPath+"/preview", map[string]any{"messageRetentionDays": 30}, f.c); impactCount(seen, "probes") != 1 {
		t.Fatal(seen)
	}
	f.set(map[string]any{"messageRetentionDays": 30})
	f.run()
	if got := left(); len(got) != 0 {
		t.Fatal("30 days", got)
	}
}
