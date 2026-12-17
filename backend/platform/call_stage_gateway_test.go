package platform

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// gatewayFixture puts a provider that accepts signaling behind the real
// transport gateway, so these tests connect as a client does.
type gatewayFixture struct {
	*stageFixture
	app  *httptest.Server
	call string
}

func newGatewayFixture(t *testing.T) *gatewayFixture {
	t.Helper()
	f := &gatewayFixture{stageFixture: newStageFixture(t, 10)}
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rtc" {
			_, _ = w.Write([]byte("{}"))
			return
		}
		ws, e := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
		if e != nil {
			return
		}
		defer ws.CloseNow()
		_, _, _ = ws.Read(r.Context())
	}))
	t.Cleanup(provider.Close)
	f.s.opts.LiveKitURL = provider.URL
	f.app = httptest.NewServer(f.s)
	t.Cleanup(f.app.Close)
	f.call = f.open(t)
	f.mustEnter(t, f.call, f.aliceC, f.aliceD)
	return f
}

// token takes a join token without connecting or reporting media.
func (f *gatewayFixture) token(t *testing.T, c *http.Cookie, device string) (string, liveKitClaims) {
	t.Helper()
	st, b := f.enter(t, f.call, c, device)
	if st != 200 {
		t.Fatalf("token %d %v", st, b)
	}
	return b["token"].(string), f.claims[device]
}

// dial opens the transport with the token. It returns 101 or the refusal.
func (f *gatewayFixture) dial(t *testing.T, token string) (int, string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	ws, response, e := websocket.Dial(ctx, "ws"+strings.TrimPrefix(f.app.URL, "http")+f.root+"/calls/"+f.call+"/transport/rtc?access_token="+url.QueryEscape(token), nil)
	if e == nil {
		t.Cleanup(func() { _ = ws.CloseNow() })
		return 101, ""
	}
	if response == nil {
		t.Fatalf("dial: %v", e)
	}
	body, _ := io.ReadAll(response.Body)
	var b map[string]any
	_ = json.Unmarshal(body, &b)
	return response.StatusCode, errorCode(b)
}

func (f *gatewayFixture) updatesFor(identity string) []CallParticipantPermissions {
	f.provider.mu.Lock()
	defer f.provider.mu.Unlock()
	out := []CallParticipantPermissions{}
	for _, u := range f.provider.updates {
		if u.identity == identity {
			out = append(out, u.perms)
		}
	}
	return out
}

// A demoted speaker reconnects with the token from when they could speak,
// which is still valid for two minutes. The gateway refuses it; a fresh token
// connects as a listener.
func TestStageDemotedSpeakerCannotReuseAnOldToken(t *testing.T) {
	f := newGatewayFixture(t)
	f.token(t, f.bobC, f.bobD)
	f.mustAct(t, f.call, f.bobC, "request", "", true)
	f.mustAct(t, f.call, f.aliceC, "approve", f.bob, true)
	old, _ := f.token(t, f.bobC, f.bobD)
	if st, code := f.dial(t, old); st != 101 {
		t.Fatalf("a speaker's token must connect: %d %s", st, code)
	}
	f.mustAct(t, f.call, f.aliceC, "demote", f.bob, true)
	f.drain(t)
	if st, code := f.dial(t, old); st != 403 || code != "call_token_outdated" {
		t.Fatalf("the old speaker token answered %d %s", st, code)
	}
	fresh, claims := f.token(t, f.bobC, f.bobD)
	if claims.Video["canPublish"] != false {
		t.Fatalf("the fresh token still publishes: %v", claims.Video)
	}
	if st, code := f.dial(t, fresh); st != 101 {
		t.Fatalf("the fresh token must connect: %d %s", st, code)
	}
}

// Promoted and demoted before the first connect: the provider did not know
// the participant, so the demotion "succeeded" without any effect. The
// speaker token is refused, and the listener token that connects has the
// current permission queued again.
func TestStageDemotionBeforeTheFirstConnect(t *testing.T) {
	f := newGatewayFixture(t)
	listener, before := f.token(t, f.bobC, f.bobD)
	f.mustAct(t, f.call, f.bobC, "request", "", true)
	f.mustAct(t, f.call, f.aliceC, "approve", f.bob, true)
	f.mustAct(t, f.call, f.aliceC, "demote", f.bob, true)
	f.drain(t) // settled against a participant that is not there
	settled := len(f.updatesFor(before.Subject))
	// Long after the demotion, so the new connection needs its own time.
	f.s.db.Model(&ConnectStageParticipant{}).Where("call_id=? AND user_id=?", f.call, f.bob).Update("unconfirmed_since", time.Now().UTC().Add(-time.Hour))
	if st, code := f.dial(t, listener); st != 101 {
		t.Fatalf("a listener's token must connect: %d %s", st, code)
	}
	if !f.connects(t, f.call, before, false) {
		t.Fatal("the permission queued by the connection ended it at once")
	}
	f.drain(t)
	updates := f.updatesFor(before.Subject)
	if len(updates) != settled+1 || updates[len(updates)-1].CanPublish {
		t.Fatalf("connecting must queue the restricted permission again: %+v", updates)
	}
	// The same with a token made while Bob was a speaker.
	f.s.db.Model(&ConnectStageParticipant{}).Where("call_id=? AND user_id=?", f.call, f.bob).Update("requested_at", nil)
	f.mustAct(t, f.call, f.bobC, "request", "", true)
	f.mustAct(t, f.call, f.aliceC, "approve", f.bob, true)
	speaker, _ := f.token(t, f.bobC, f.bobD)
	f.mustAct(t, f.call, f.aliceC, "demote", f.bob, true)
	f.drain(t)
	if st, code := f.dial(t, speaker); st != 403 || code != "call_token_outdated" {
		t.Fatalf("the never-used speaker token answered %d %s", st, code)
	}
}

// Promoted before the first connect: the listener token connects and the
// speaker's permission reaches the provider after all. A listener whose role
// never changed queues nothing.
func TestStagePromotionBeforeTheFirstConnect(t *testing.T) {
	f := newGatewayFixture(t)
	token, claims := f.token(t, f.bobC, f.bobD)
	f.mustAct(t, f.call, f.bobC, "request", "", true)
	f.mustAct(t, f.call, f.aliceC, "approve", f.bob, true)
	f.drain(t)
	if st, code := f.dial(t, token); st != 101 {
		t.Fatalf("connect %d %s", st, code)
	}
	f.drain(t)
	if updates := f.updatesFor(claims.Subject); len(updates) != 2 || !updates[1].CanPublish {
		t.Fatalf("the promotion did not reach the connected participant: %+v", updates)
	}
	quiet, claims := f.token(t, f.carolC, f.carolD)
	if st, code := f.dial(t, quiet); st != 101 {
		t.Fatalf("connect %d %s", st, code)
	}
	f.drain(t)
	if updates := f.updatesFor(claims.Subject); len(updates) != 0 {
		t.Fatalf("an unchanged listener queued provider work: %+v", updates)
	}
}

// The comparison itself: more sources than allowed, and a list that is
// missing or unreadable (every source at the provider), are refused, for
// ordinary calls too.
func TestCallGatewayComparesPublishSources(t *testing.T) {
	f := newGatewayFixture(t)
	_, speaker := f.token(t, f.aliceC, f.aliceD)
	group := newConversation(t, f.s, f.aliceC, f.cid, []string{f.alice, f.bob}, "group")
	plain := financeOK(t, f.s, "POST", f.root+"/conversations/"+group+"/calls", map[string]any{"kind": "audio", "retryKey": "plain"}, f.aliceC)["id"].(string)
	token := financeOK(t, f.s, "POST", f.root+"/calls/"+plain+"/token", map[string]any{"deviceId": f.aliceD, "lifecycleReports": true}, f.aliceC)["token"].(string)
	ordinary, e := parseCallToken(token, testLiveKitSecret, testLiveKitKey)
	if e != nil {
		t.Fatal(e)
	}
	for name, c := range map[string]struct {
		call   string
		claims liveKitClaims
	}{"stage speaker": {f.call, speaker}, "ordinary call": {plain, ordinary}} {
		t.Run(name, func(t *testing.T) {
			with := func(change func(map[string]any)) error {
				claims := c.claims
				claims.Video = map[string]any{}
				for k, v := range c.claims.Video {
					claims.Video[k] = v
				}
				change(claims.Video)
				return f.s.authorizeCallGrant(t.Context(), claims, f.cid, c.call, true)
			}
			if e := with(func(map[string]any) {}); e != nil {
				t.Fatalf("the issued token is refused: %v", e)
			}
			if e := with(func(v map[string]any) { v["canPublish"], v["canPublishSources"] = false, []any{} }); e != nil {
				t.Fatalf("a token with fewer rights is refused: %v", e)
			}
			for why, change := range map[string]func(map[string]any){
				"camera in an audio call": func(v map[string]any) { v["canPublishSources"] = []any{"microphone", "camera"} },
				"missing list":            func(v map[string]any) { delete(v, "canPublishSources") },
				"empty list":              func(v map[string]any) { v["canPublishSources"] = []any{} },
				"unreadable list":         func(v map[string]any) { v["canPublishSources"] = []any{7} },
			} {
				var refused *apiError
				e := with(change)
				if e == nil || !errors.As(e, &refused) || refused.Status != 403 || refused.Code != "call_token_outdated" {
					t.Errorf("%s: %v", why, e)
				}
			}
		})
	}
}
