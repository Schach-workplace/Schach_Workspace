package platform

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"
)

// T018 acceptance: "API denied and RTC evicted within target". The targets
// are those of 04_DELIVERY_AND_GATES (Revocation row): API denied immediately
// after the committed revocation; stream invalidation p95 ≤ 2 s; RTC eviction
// p95 ≤ 5 s when the provider is healthy. The background worker runs with
// its production intervals and the gateway with its production defaults.
// LiveKit is a fake that records RemoveParticipant; real eviction is lab-only.
const (
	targetStreamInvalidation = 2 * time.Second
	targetRTCEviction        = 5 * time.Second
)

func durationPercentile(samples []time.Duration, p float64) time.Duration {
	sorted := slices.Clone(samples)
	slices.Sort(sorted)
	i := int(math.Ceil(p*float64(len(sorted)))) - 1
	return sorted[max(0, min(i, len(sorted)-1))]
}

func timingSummary(name string, samples []time.Duration, target time.Duration) string {
	ms := func(d time.Duration) string { return fmt.Sprintf("%.0f ms", float64(d.Microseconds())/1000) }
	limit := "immediately (first request after commit)"
	if target > 0 {
		limit = "p95 ≤ " + target.String()
	}
	return fmt.Sprintf("| %s | %d | %s | %s | %s | %s |", name, len(samples), ms(durationPercentile(samples, 0.5)), ms(durationPercentile(samples, 0.95)), ms(slices.Max(samples)), limit)
}

func startCommunicationWorker(t *testing.T, s *Server) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		s.RunCommunicationWorker(ctx)
	}()
	t.Cleanup(func() {
		cancel()
		<-done
	})
}

// waitRemoved waits until the fake provider received RemoveParticipant for
// identity and returns the delay since start.
func waitRemoved(t *testing.T, lk *matrixLiveKit, identity string, start time.Time) time.Duration {
	t.Helper()
	deadline := time.Now().Add(2 * targetRTCEviction)
	for time.Now().Before(deadline) {
		if at, ok := lk.removedAt(identity); ok {
			return at.Sub(start)
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("RemoveParticipant for %s not issued within %s", identity, 2*targetRTCEviction)
	return 0
}

func (f *matrixFixture) streamURL() string {
	return "ws" + strings.TrimPrefix(f.server.URL, "http") + "/api/companies/" + f.cid + "/conversations/" + f.target + "/stream"
}

// openLiveSurfaces gives the actor a fresh call grant, v2 subscription and v1
// stream under the current authority.
func (f *matrixFixture) openLiveSurfaces(ctx context.Context) (liveKitClaims, *v2Client, *v2Client) {
	f.t.Helper()
	token := financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/calls/"+f.call+"/token", map[string]any{"deviceId": f.device}, f.actorC)["token"].(string)
	claims, e := parseCallToken(token, testLiveKitSecret, testLiveKitKey)
	if e != nil {
		f.t.Fatal(e)
	}
	socket := mustDialV2(f.t, ctx, f.server, f.cid, f.actorC)
	socket.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": f.target}}})
	socket.waitFor(isRoomType("ready", f.target), 3*time.Second)
	stream, response, e := dialTestSocket(f.t, ctx, f.server, f.streamURL(), f.actorC)
	if e != nil {
		f.t.Fatalf("dial v1: %v %v", e, response)
	}
	stream.waitFor(func(m map[string]any) bool { return m["kind"] == "ready" }, 3*time.Second)
	return claims, socket, stream
}

func waitSocketEnded(t *testing.T, c *v2Client, start time.Time, revoked func(map[string]any) bool) time.Duration {
	t.Helper()
	// Wait well past the target: a single slow sample is recorded, and the
	// p95 check against the target decides (the target is not loosened).
	deadline := time.Now().Add(3 * targetStreamInvalidation)
	for {
		for _, frame := range c.snapshot() {
			if frame.at.After(start) && revoked(frame.body) {
				return frame.at.Sub(start)
			}
		}
		select {
		case <-c.closed:
			return time.Since(start)
		default:
		}
		if time.Now().After(deadline) {
			t.Fatalf("socket still open %s after revocation: %v", 3*targetStreamInvalidation, c.raw())
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// skipTimingInShort keeps the wall-clock revocation runs (about two minutes
// with the matrix) out of "go test -short"; the full run always includes them.
func skipTimingInShort(t *testing.T) {
	t.Helper()
	if testing.Short() {
		t.Skip("T018 timing run; omitted with -short")
	}
}

func roomRevoked(room string) func(map[string]any) bool {
	return func(m map[string]any) bool {
		return m["type"] == "revoked" && (m["conversationId"] == nil || m["conversationId"] == room)
	}
}

// TestRevocationDeniesAPIAndEvictsRTCWithinTarget measures three revocation
// paths, ten samples each:
//   - room removal (event-driven: the room event wakes the gateway and the
//     grant ends in the removal commit);
//   - logout (no room event: the per-second connection authority check
//     closes the sockets; the session revocation ends the grant);
//   - DM block (no grant change at commit: the revocation sweep finds the
//     grant no longer authorizes and queues the provider removal).
func TestRevocationDeniesAPIAndEvictsRTCWithinTarget(t *testing.T) {
	skipTimingInShort(t)
	const samples = 10
	rows := []string{"| path / measure | samples | p50 | p95 | max | target |", "|---|---|---|---|---|---|"}
	check := func(name string, got []time.Duration, target time.Duration) {
		rows = append(rows, timingSummary(name, got, target))
		if target > 0 && durationPercentile(got, 0.95) > target {
			t.Errorf("%s p95 %s exceeds %s", name, durationPercentile(got, 0.95), target)
		}
	}
	answered := func(f *matrixFixture) {
		f.lk.occupied.Store(true)
		f.s.db.Model(&CommunicationCallGrant{}).Where("id=?", f.grantID).Update("joined_at", time.Now().UTC())
		startCommunicationWorker(t, f.s)
	}

	t.Run("room removal", func(t *testing.T) {
		f := newMatrixFixture(t, "member", false, RealtimeOptions{})
		answered(f)
		var api, v2, v1, rtc []time.Duration
		for i := 0; i < samples; i++ {
			if i > 0 {
				f.setRoomMember(true)
			}
			claims, socket, stream := f.openLiveSurfaces(t.Context())
			start := time.Now()
			f.setRoomMember(false)
			if st, _, _ := req(t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/messages", nil, f.actorC); st != 404 {
				t.Fatalf("sample %d: read after removal answered %d", i, st)
			}
			if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, f.call, false); e == nil {
				t.Fatalf("sample %d: grant still authorizes after removal", i)
			}
			api = append(api, time.Since(start))
			v2 = append(v2, waitSocketEnded(t, socket, start, roomRevoked(f.target)))
			v1 = append(v1, waitSocketEnded(t, stream, start, func(m map[string]any) bool { return m["kind"] == "refetch_required" }))
			rtc = append(rtc, waitRemoved(t, f.lk, claims.Subject, start))
		}
		check("removal: API denied", api, 0)
		check("removal: v2 subscription revoked", v2, targetStreamInvalidation)
		check("removal: v1 stream closed", v1, targetStreamInvalidation)
		check("removal: RTC RemoveParticipant issued", rtc, targetRTCEviction)
	})

	t.Run("logout", func(t *testing.T) {
		f := newMatrixFixture(t, "member", false, RealtimeOptions{})
		answered(f)
		var api, v2, v1, rtc []time.Duration
		for i := 0; i < samples; i++ {
			if i > 0 {
				f.actorC = login(t, f.s, "actor@example.com")
				f.device = financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Timing"}, f.actorC)["id"].(string)
			}
			claims, socket, stream := f.openLiveSurfaces(t.Context())
			start := time.Now()
			financeOK(t, f.s, "POST", "/api/auth/logout", nil, f.actorC)
			if st, _, _ := req(t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/messages", nil, f.actorC); st != 401 {
				t.Fatalf("sample %d: read after logout answered %d", i, st)
			}
			if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, f.call, false); e == nil {
				t.Fatalf("sample %d: grant still authorizes after logout", i)
			}
			api = append(api, time.Since(start))
			v2 = append(v2, waitSocketEnded(t, socket, start, roomRevoked(f.target)))
			v1 = append(v1, waitSocketEnded(t, stream, start, func(m map[string]any) bool { return m["kind"] == "refetch_required" }))
			rtc = append(rtc, waitRemoved(t, f.lk, claims.Subject, start))
		}
		check("logout: API denied", api, 0)
		check("logout: v2 socket closed", v2, targetStreamInvalidation)
		check("logout: v1 stream closed", v1, targetStreamInvalidation)
		check("logout: RTC RemoveParticipant issued", rtc, targetRTCEviction)
	})

	t.Run("dm block (revocation sweep)", func(t *testing.T) {
		f := newMatrixFixture(t, "member", true, RealtimeOptions{})
		answered(f)
		var api, rtc []time.Duration
		blocks := "/api/companies/" + f.cid + "/communication/blocks"
		for i := 0; i < samples; i++ {
			if i > 0 {
				financeOK(t, f.s, "POST", blocks, map[string]any{"userId": f.actor, "blocked": false}, f.peerC)
			}
			token := financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/calls/"+f.call+"/token", map[string]any{"deviceId": f.device}, f.actorC)["token"].(string)
			claims, e := parseCallToken(token, testLiveKitSecret, testLiveKitKey)
			if e != nil {
				t.Fatal(e)
			}
			start := time.Now()
			financeOK(t, f.s, "POST", blocks, map[string]any{"userId": f.actor, "blocked": true}, f.peerC)
			if st, _, _ := req(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/messages", map[string]any{"clientMessageId": fmt.Sprint("blocked-", i), "body": "x"}, f.actorC); st == 200 {
				t.Fatalf("sample %d: blocked DM accepted a post", i)
			}
			if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, f.call, false); e == nil {
				t.Fatalf("sample %d: grant still authorizes after block", i)
			}
			api = append(api, time.Since(start))
			rtc = append(rtc, waitRemoved(t, f.lk, claims.Subject, start))
		}
		check("dm block: API denied (post, grant)", api, 0)
		check("dm block: RTC RemoveParticipant issued (sweep)", rtc, targetRTCEviction)
	})
	t.Log("\n" + strings.Join(rows, "\n"))
}

// slowMediaStore serves stored bytes in small, delayed chunks so a download
// is still in flight when access changes.
type slowMediaStore struct {
	MediaStore
	chunk int
	delay time.Duration
}

func (s slowMediaStore) Open(ctx context.Context, key string) (io.ReadCloser, error) {
	r, e := s.MediaStore.Open(ctx, key)
	if e != nil {
		return nil, e
	}
	return &slowReader{r: r, chunk: s.chunk, delay: s.delay}, nil
}

type slowReader struct {
	r     io.ReadCloser
	chunk int
	delay time.Duration
}

func (s *slowReader) Read(p []byte) (int, error) {
	time.Sleep(s.delay)
	if len(p) > s.chunk {
		p = p[:s.chunk]
	}
	return s.r.Read(p)
}

func (s *slowReader) Close() error { return s.r.Close() }

// T018.03 gap 2: a download in flight when the reader is removed stops within
// the stream invalidation target and never completes; a reader who keeps
// access receives the whole file even though the transfer outlasts several
// rechecks.
func TestMediaDownloadStopsWhenAccessIsRevokedMidTransfer(t *testing.T) {
	skipTimingInShort(t)
	s, c, cid, owner, uid, mc := conversationFixture(t)
	files, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	s.opts.MediaStore = slowMediaStore{MediaStore: files, chunk: 16 << 10, delay: 20 * time.Millisecond}
	s.opts.MediaScanner = cleanTestScanner{}
	room := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	content := bytes.Repeat([]byte("0123456789abcdef"), 3<<16) // 3 MiB, about 3.8 s at this pace
	media := uploadCleanTestMedia(t, s, c, cid, room, "large.txt", content)
	financeOK(t, s, "POST", "/api/companies/"+cid+"/conversations/"+room+"/messages", map[string]any{"clientMessageId": "large", "body": "File", "mediaIds": []string{media}}, c)
	server := httptest.NewServer(s)
	defer server.Close()
	download := func(cookie *http.Cookie) (*http.Response, error) {
		r, _ := http.NewRequest("GET", server.URL+"/api/companies/"+cid+"/conversations/"+room+"/media/"+media+"/download", nil)
		r.AddCookie(cookie)
		return http.DefaultClient.Do(r)
	}
	// Control: a reader who keeps access gets every byte.
	response, e := download(mc)
	if e != nil || response.StatusCode != 200 {
		t.Fatal(e, response)
	}
	got, e := io.ReadAll(response.Body)
	response.Body.Close()
	if e != nil || !bytes.Equal(got, content) {
		t.Fatalf("authorized download incomplete: %d of %d bytes, %v", len(got), len(content), e)
	}
	// Revoked mid-transfer.
	response, e = download(mc)
	if e != nil || response.StatusCode != 200 {
		t.Fatal(e, response)
	}
	type result struct {
		n   int
		err error
		at  time.Time
	}
	done := make(chan result, 1)
	go func() {
		n, e := io.Copy(io.Discard, response.Body)
		done <- result{int(n), e, time.Now()}
	}()
	time.Sleep(500 * time.Millisecond)
	start := time.Now()
	financeOK(t, s, "POST", "/api/companies/"+cid+"/conversations/"+room+"/members", map[string]any{"expectedVersion": 1, "userId": uid, "role": "member", "active": false}, c)
	var out result
	select {
	case out = <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("revoked download still streaming")
	}
	response.Body.Close()
	stopped := out.at.Sub(start)
	t.Logf("revoked download stopped %s after removal with %d of %d bytes", stopped, out.n, len(content))
	if out.n >= len(content) || out.err == nil {
		t.Fatalf("revoked download completed: %d bytes, err %v", out.n, out.err)
	}
	if stopped > targetStreamInvalidation {
		t.Fatalf("revoked download stopped after %s, target %s", stopped, targetStreamInvalidation)
	}
	// And a new request is refused before any byte moves.
	if response, e := download(mc); e != nil || response.StatusCode != 404 {
		t.Fatal("removed member started a new download", e, response)
	} else {
		response.Body.Close()
	}
}

// T018.01 cross-tenant: company A's IDs (room, message, media, call, cursor,
// grant) used under company B, by a user who is only in B (Eve) and by one
// who is in both (the owner, through B's path). Every surface answers 404 or
// an empty result, never content or metadata.
func TestCrossTenantIDsAreDeniedOnEverySurface(t *testing.T) {
	f := newMatrixFixture(t, "member", false)
	ownerDevice := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Owner", "pushProvider": "fcm", "pushToken": "matrix-owner-push"}, f.ownerC)["id"].(string)
	b := "/api/companies/" + f.otherCID
	a := "/api/companies/" + f.cid
	leaks := []string{f.word, "Private coordination", "plan.txt", f.secretID}
	noLeak := func(name, body string) {
		t.Helper()
		for _, secret := range leaks {
			if strings.Contains(body, secret) {
				t.Errorf("%s leaked %q: %s", name, secret, body)
			}
		}
	}
	for _, who := range []struct {
		name   string
		cookie *http.Cookie
		device string
	}{{"eve (company B only)", f.eveC, f.eveDevice}, {"owner through company B", f.ownerC, ownerDevice}} {
		t.Run(who.name, func(t *testing.T) {
			probes := []struct {
				surface, method, path string
				body                  any
			}{
				{"rest_read", "GET", b + "/conversations/" + f.target + "/messages", nil},
				{"rest_read_metadata", "GET", b + "/conversations/" + f.target, nil},
				{"rest_write", "POST", b + "/conversations/" + f.target + "/messages", map[string]any{"clientMessageId": "cross", "body": "x"}},
				{"membership_write", "POST", b + "/conversations/" + f.target + "/members", map[string]any{"expectedVersion": 1, "userId": f.eve, "role": "member", "active": true}},
				{"replay_cursor", "GET", b + "/conversations/" + f.target + "/sync?cursor=" + url.QueryEscape(f.cursor), nil},
				{"media_download", "GET", b + "/conversations/" + f.target + "/media/" + f.mediaID + "/download", nil},
				{"media_preview", "GET", b + "/conversations/" + f.target + "/media/" + f.mediaID + "/preview", nil},
				{"call_history", "GET", b + "/conversations/" + f.target + "/calls", nil},
				{"call_join", "POST", b + "/calls/" + f.call + "/token", map[string]any{"deviceId": who.device}},
				{"call_end", "POST", b + "/calls/" + f.call + "/end", map[string]any{"expectedVersion": 1}},
				{"call_transport", "GET", b + "/calls/" + f.call + "/transport/rtc?access_token=" + url.QueryEscape(f.token), nil},
				{"v1_stream", "GET", b + "/conversations/" + f.target + "/stream", nil},
				{"seen_by", "GET", b + "/conversations/" + f.target + "/receipts", nil},
				{"receipts_write", "POST", b + "/connect/v2/receipts", map[string]any{"deviceId": who.device, "conversationId": f.target, "applied": 1}},
				// T023: a room filter is authorized like a room read.
				{"search_v2_room_filter", "GET", b + "/connect/v2/search/messages?q=" + url.QueryEscape(f.word) + "&room=" + f.target, nil},
			}
			for _, p := range probes {
				st, body, w := req(t, f.s, p.method, p.path, p.body, who.cookie)
				if st != 404 {
					t.Errorf("%s answered %d: %s", p.surface, st, w.Body.String())
				}
				// The same not_found as for an ID that never existed: no
				// existence signal, and no seen-by or receipt fields.
				if problem, _ := body["error"].(map[string]any); problem["code"] != "not_found" || len(body) != 1 {
					t.Errorf("%s answered %s, want only error not_found", p.surface, w.Body.String())
				}
				noLeak(p.surface, w.Body.String())
			}
			// Empty results, not errors: search and the batch replay.
			st, body, w := req(t, f.s, "GET", b+"/communication/search?q="+url.QueryEscape(f.word), nil, who.cookie)
			if st != 200 || matrixMessagesContain(body, f.secretID) {
				t.Errorf("search answered %d: %s", st, w.Body.String())
			}
			noLeak("search", w.Body.String())
			// T023: message, room and people search under B find nothing of A.
			for _, path := range []string{"/connect/v2/search/messages?q=" + url.QueryEscape(f.word), "/connect/v2/search/messages?q=quarterly&sender=" + f.owner, "/connect/v2/search/rooms?q=private", "/connect/v2/search/rooms", "/connect/v2/search/people?q=actor"} {
				st, body, w = req(t, f.s, "GET", b+path, nil, who.cookie)
				if st != 200 || matrixMessagesContain(body, f.secretID) || strings.Contains(w.Body.String(), f.target) || strings.Contains(w.Body.String(), f.actor) {
					t.Errorf("v2 search %s answered %d: %s", path, st, w.Body.String())
				}
				noLeak("search_v2", w.Body.String())
			}
			st, _, w = req(t, f.s, "POST", b+"/connect/v2/sync/batch", map[string]any{"rooms": []map[string]any{{"id": f.target, "cursor": f.cursor}}}, who.cookie)
			if st != 200 && st != 404 {
				t.Errorf("replay batch answered %d", st)
			}
			noLeak("replay_batch", w.Body.String())
			st, body, w = req(t, f.s, "GET", b+"/conversations", nil, who.cookie)
			if st != 200 {
				t.Errorf("conversation list answered %d", st)
			}
			noLeak("conversation_list", w.Body.String())
			// The grant issued in A does not authorize under B.
			if e := f.s.authorizeCallGrant(t.Context(), f.claims, f.otherCID, f.call, false); e == nil {
				t.Error("company A call grant authorized under company B")
			}
			// v2: B's socket cannot subscribe to A's room.
			ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
			defer cancel()
			foreign := mustDialV2(t, ctx, f.server, f.otherCID, who.cookie)
			foreign.send(map[string]any{"type": "subscribe", "inbox": true, "rooms": []map[string]any{{"id": f.target}}})
			foreign.waitFor(isRoomType("revoked", f.target), 3*time.Second)
			sendMessage(t, f.s, f.ownerC, f.cid, f.target, "cross-"+who.device, "Tenant A only "+f.word)
			time.Sleep(400 * time.Millisecond)
			for _, raw := range foreign.raw() {
				if strings.Contains(raw, `"hint"`) && strings.Contains(raw, f.target) {
					t.Errorf("cross-tenant hint: %s", raw)
				}
				noLeak("v2_frames", raw)
			}
		})
	}
	// Eve is not a member of A at all: A's paths answer 404 and A's socket
	// refuses her.
	for _, path := range []string{a + "/conversations", a + "/conversations/" + f.target + "/messages", a + "/communication/search?q=" + f.word, a + "/connect/v2/search/messages?q=" + f.word, a + "/connect/v2/search/rooms", a + "/connect/v2/search/people"} {
		if st, _, w := req(t, f.s, "GET", path, nil, f.eveC); st != 404 {
			t.Errorf("non-member read %s answered %d: %s", path, st, w.Body.String())
		}
	}
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	if _, response, e := dialV2(t, ctx, f.server, f.cid, f.eveC); e == nil || response == nil || response.StatusCode != 404 {
		t.Errorf("non-member opened company A's socket: %v", response)
	}
	// Push: nothing from company A reaches a company B device.
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	if _, e := f.s.RunCommunicationPush(t.Context(), time.Now()); e != nil {
		t.Fatal(e)
	}
	if n := len(f.push.hints(f.eveDevice)); n != 0 {
		t.Errorf("company B device received %d company A pushes", n)
	}
	for _, hint := range f.push.hints(ownerDevice) {
		if hint.CompanyID != f.cid && hint.ConversationID == f.target {
			t.Errorf("push for A's room labelled with company %s", hint.CompanyID)
		}
	}
}
