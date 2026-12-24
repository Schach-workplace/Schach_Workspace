package platform

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"golang.org/x/oauth2"
)

// T026 fix round 1: the center, badge, inbox and deep link use one inbox
// authority that follows T020 delivery (bans, from_join, leaving).
func TestNotificationCenterFollowsT020Delivery(t *testing.T) {
	f := newMembershipFixture(t)
	dave := addPerson(t, f.s, f.founderC, f.cid, "dave@example.com", "member")
	daveC := login(t, f.s, "dave@example.com")
	full := f.publicChannel(historyFull)
	fromJoin := f.publicChannel(historyFromJoin)
	// Bob follows the full channel; Carol and Dave read it implicitly.
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+full+"/join", map[string]any{}, f.bobC)
	everyone := financeOK(t, f.s, "POST", f.root()+"/conversations/"+full+"/messages", map[string]any{"clientMessageId": "all-full", "body": "everyone", "mentionAll": true}, f.ownerC)["message"].(map[string]any)["id"].(string)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+fromJoin+"/messages", map[string]any{"clientMessageId": "all-from-join", "body": "everyone here", "mentionAll": true}, f.ownerC)
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	var event CommunicationEvent
	if e := f.s.db.First(&event, "company_id=? AND message_id=? AND kind=?", f.cid, everyone, "message_created").Error; e != nil {
		t.Fatal(e)
	}
	center := f.root() + "/communication/notifications"
	view := func(c *http.Cookie) (items []any, badge float64, inbox int, target int) {
		t.Helper()
		got := financeOK(t, f.s, "GET", center, nil, c)
		items = got["items"].([]any)
		badge = got["summary"].(map[string]any)["badge"].(float64)
		// inbox counts the rows of the full channel the user still sees.
		for _, raw := range financeOK(t, f.s, "GET", f.root()+"/communication/inbox", nil, c)["events"].([]any) {
			if raw.(map[string]any)["conversationId"] == full && raw.(map[string]any)["eventId"] == event.ID {
				inbox++
			}
		}
		target, _, _ = req(t, f.s, "GET", center+"/"+event.ID+"/target", nil, c)
		return items, badge, inbox, target
	}
	for name, c := range map[string]*http.Cookie{"bob": f.bobC, "carol": f.carolC, "dave": daveC} {
		items, badge, inbox, target := view(c)
		if len(items) != 1 || items[0].(map[string]any)["conversationId"] != full || badge != 1 || inbox != 1 || target != 200 {
			t.Fatalf("%s before: items %v badge %v inbox %d target %d", name, items, badge, inbox, target)
		}
	}
	// Bob leaves (an unfollow), Carol is banned: both lose every item, the
	// badge, the inbox rows and the deep link. Dave, still an implicit reader,
	// keeps his. Nobody ever saw the from_join channel's @all.
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+full+"/leave", map[string]any{}, f.bobC)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+full+"/bans", map[string]any{"userId": f.carol, "reason": "fix round"}, f.ownerC)
	for name, c := range map[string]*http.Cookie{"bob (left)": f.bobC, "carol (banned)": f.carolC} {
		items, badge, inbox, target := view(c)
		if len(items) != 0 || badge != 0 || inbox != 0 || target != 404 {
			t.Fatalf("%s: items %v badge %v inbox %d target %d", name, items, badge, inbox, target)
		}
	}
	if items, badge, inbox, target := view(daveC); len(items) != 1 || badge != 1 || inbox != 1 || target != 200 {
		t.Fatalf("implicit reader lost the item: %v %v %d %d", items, badge, inbox, target)
	}
	var fromJoinRows int64
	f.s.db.Model(&CommunicationInbox{}).Where("conversation_id=? AND user_id=?", fromJoin, dave).Count(&fromJoinRows)
	if fromJoinRows != 0 {
		t.Fatal("a from_join non-member got inbox rows", fromJoinRows)
	}
	// Even a row planted for the from_join room stays invisible to a non-member.
	var planted CommunicationEvent
	f.s.db.First(&planted, "company_id=? AND conversation_id=? AND kind=?", f.cid, fromJoin, "message_created")
	var membership Membership
	f.s.db.First(&membership, "company_id=? AND user_id=?", f.cid, dave)
	f.s.db.Create(&CommunicationInbox{EventID: planted.ID, CompanyID: f.cid, UserID: dave, ConversationID: fromJoin, MembershipEpoch: membership.AccessEpoch})
	if items, badge, inbox, _ := view(daveC); len(items) != 1 || badge != 1 || inbox != 1 {
		t.Fatalf("from_join row leaked: %v %v %d", items, badge, inbox)
	}
	for _, raw := range financeOK(t, f.s, "GET", f.root()+"/communication/inbox", nil, daveC)["events"].([]any) {
		if raw.(map[string]any)["conversationId"] == fromJoin {
			t.Fatal("from_join row listed in the inbox of a non-member")
		}
	}
	if st, _, _ := req(t, f.s, "GET", center+"/"+planted.ID+"/target", nil, daveC); st != 404 {
		t.Fatal("from_join non-member resolved a deep link", st)
	}
}

// Controller decision (fix round 1): an implicit public reader keeps the
// pushes of before T026; the badge counts only what concerns them, the same
// set as the center; an explicit room level overrides; leaving ends delivery
// even for an intent queued before the leave.
func TestImplicitPublicReaderKeepsLegacyPushes(t *testing.T) {
	f := newMembershipFixture(t)
	sender := &testPushSender{}
	f.s.opts.PushSender = sender
	financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Bob phone", "pushProvider": "fcm", "pushToken": "bob-token"}, f.bobC)
	full := f.publicChannel(historyFull)
	deliver := func() []PushHint {
		t.Helper()
		before := len(sender.Hints)
		if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
			t.Fatal(e)
		}
		if _, e := f.s.RunCommunicationPush(t.Context(), time.Now().UTC()); e != nil {
			t.Fatal(e)
		}
		return append([]PushHint(nil), sender.Hints[before:]...)
	}
	post := func(key string, extra map[string]any) {
		body := map[string]any{"clientMessageId": key, "body": "public " + key}
		for k, v := range extra {
			body[k] = v
		}
		financeOK(t, f.s, "POST", f.root()+"/conversations/"+full+"/messages", body, f.ownerC)
	}
	level := financeOK(t, f.s, "GET", f.root()+"/conversations/"+full+"/notifications", nil, f.bobC)
	if level["level"] != notifyImplicit || level["default"] != notifyImplicit || level["explicit"] != false {
		t.Fatalf("implicit default %v", level)
	}
	post("p1", nil)
	if hints := deliver(); len(hints) != 1 || nativePushTitle(hints[0]) != "New chat message" {
		t.Fatalf("legacy implicit push %+v", hints)
	}
	post("p2", map[string]any{"mentionIds": []string{f.bo}})
	if hints := deliver(); len(hints) != 1 || nativePushTitle(hints[0]) != "Mentioned in chat" || hints[0].Badge == nil || *hints[0].Badge != 1 {
		t.Fatalf("implicit mention %+v", hints)
	}
	got := financeOK(t, f.s, "GET", f.root()+"/communication/notifications", nil, f.bobC)
	items := got["items"].([]any)
	summary := got["summary"].(map[string]any)
	// The plain message pushed but is in neither the center nor the badge.
	if len(items) != 1 || items[0].(map[string]any)["reason"] != reasonMention || summary["badge"] != float64(1) || summary["mentions"] != float64(1) {
		t.Fatalf("badge and center differ: items %v summary %v", items, summary)
	}
	// An explicit level overrides the implicit default.
	financeOK(t, f.s, "PUT", f.root()+"/conversations/"+full+"/notifications", map[string]any{"level": notifyMentions}, f.bobC)
	post("p3", nil)
	if hints := deliver(); len(hints) != 0 {
		t.Fatalf("explicit mentions level pushed a plain message %+v", hints)
	}
	if st, _, _ := req(t, f.s, "PUT", f.root()+"/conversations/"+full+"/notifications", map[string]any{"level": notifyImplicit}, f.bobC); st != 422 {
		t.Fatal("implicit is a default, not a storable level", st)
	}
	financeOK(t, f.s, "PUT", f.root()+"/conversations/"+full+"/notifications", map[string]any{"level": "default"}, f.bobC)
	// Queue an intent, then leave before the push worker runs: nothing is sent.
	post("p4", map[string]any{"mentionIds": []string{f.bo}})
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+full+"/join", map[string]any{}, f.bobC)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+full+"/leave", map[string]any{}, f.bobC)
	if hints := deliver(); len(hints) != 0 {
		t.Fatalf("a person who left got a push %+v", hints)
	}
	post("p5", map[string]any{"mentionIds": []string{f.bo}})
	if hints := deliver(); len(hints) != 0 {
		t.Fatalf("a person who left got a later push %+v", hints)
	}
}

// T026.03: the icon badge is the user's total across their companies, so a
// push from one company never overwrites the other company's count.
func TestNotificationBadgeTotalAcrossCompanies(t *testing.T) {
	s, founder, cid, founderID, memberID, member := conversationFixture(t)
	sender := &testPushSender{}
	s.opts.PushSender = sender
	financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "ios", "name": "Founder phone", "pushProvider": "apns", "pushToken": strings.Repeat("b", 64)}, founder)
	st, other, w := req(t, s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, founder)
	if st != 200 {
		t.Fatalf("second company %d %s", st, w.Body.String())
	}
	ocid := other["id"].(string)
	colleague := addPerson(t, s, founder, ocid, "colleague@example.com", "member")
	colleagueC := login(t, s, "colleague@example.com")
	roomA := newConversation(t, s, member, cid, []string{memberID, founderID}, "group")
	roomB := newConversation(t, s, colleagueC, ocid, []string{colleague, founderID}, "group")
	run := func() []PushHint {
		t.Helper()
		before := len(sender.Hints)
		if _, e := s.RunCommunicationOutbox(t.Context(), 100); e != nil {
			t.Fatal(e)
		}
		if _, e := s.RunCommunicationPush(t.Context(), time.Now().UTC()); e != nil {
			t.Fatal(e)
		}
		return append([]PushHint(nil), sender.Hints[before:]...)
	}
	financeOK(t, s, "POST", "/api/companies/"+cid+"/conversations/"+roomA+"/messages", map[string]any{"clientMessageId": "a1", "body": "@founder", "mentionIds": []string{founderID}}, member)
	if hints := run(); len(hints) != 1 || hints[0].Badge == nil || *hints[0].Badge != 1 {
		t.Fatalf("first company hint %+v", hints)
	}
	financeOK(t, s, "POST", "/api/companies/"+ocid+"/conversations/"+roomB+"/messages", map[string]any{"clientMessageId": "b1", "body": "@founder", "mentionIds": []string{founderID}}, colleagueC)
	hints := run()
	if len(hints) != 1 || hints[0].CompanyID != ocid || hints[0].Badge == nil || *hints[0].Badge != 2 {
		t.Fatalf("second company hint must carry the device total: %+v", hints)
	}
	for _, company := range []string{cid, ocid} {
		summary := financeOK(t, s, "GET", "/api/companies/"+company+"/communication/notifications/summary", nil, founder)
		if summary["badge"] != float64(1) || summary["total"] != float64(2) {
			t.Fatalf("%s summary %v", company, summary)
		}
	}
}

// T026 fix round 1: do not disturb also silences Inbox (attention) pushes,
// native and Web Push; the Inbox still lists the item.
func TestAttentionPushRespectsDND(t *testing.T) {
	for _, provider := range []string{"fcm", "webpush"} {
		t.Run(provider, func(t *testing.T) {
			s, _, cid, uid, _, _, member, sender := attentionPushFixture(t)
			if provider == "webpush" {
				svc := newFakePushService(t)
				s.opts.WebPush = svc.provider(t)
				s.opts.PushSender = nil
				financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Browser", "pushProvider": "webpush", "pushToken": svc.subscription()}, member)
				defer func() {
					if got := svc.count(); got != 1 {
						t.Fatalf("web push deliveries %d, want 1 (after DND only)", got)
					}
				}()
			}
			now := time.Now().UTC()
			deliverAttention(t, s, now)
			financeOK(t, s, "PUT", "/api/companies/"+cid+"/communication/notifications/dnd", map[string]any{"enabled": true}, member)
			if n := runAttentionPush(t, s, now); n != 0 {
				t.Fatal("attention push during DND", n)
			}
			items := financeOK(t, s, "GET", "/api/companies/"+cid+"/attention", nil, member)["items"].([]any)
			if len(items) == 0 {
				t.Fatal("the Inbox must still list the item during DND")
			}
			// Suppressed, not deferred: ending DND does not replay the alert, but a
			// new delivery of a new item alerts again.
			financeOK(t, s, "PUT", "/api/companies/"+cid+"/communication/notifications/dnd", map[string]any{"enabled": false}, member)
			if n := runAttentionPush(t, s, now.Add(time.Minute)); n != 0 {
				t.Fatal("suppressed attention push replayed after DND", n)
			}
			s.db.Model(&AttentionPush{}).Where("company_id=? AND user_id=?", cid, uid).Delete(&AttentionPush{})
			if n := runAttentionPush(t, s, now.Add(2*time.Minute)); n == 0 {
				t.Fatal("attention push after DND ended")
			}
			if provider == "fcm" && (len(sender.Hints) == 0 || sender.Hints[0].Badge == nil || *sender.Hints[0].Badge < 1) {
				t.Fatalf("work alerts carry the number of the app icon (BE-NOTIF-07): %+v", sender.Hints)
			}
		})
	}
}

// T026 fix round 1: APNs and FCM set the icon badge only when it is known; an
// expired call hint is reported as expired, never as accepted.
func TestPushBadgeOnlyWhenKnownAndExpiredCalls(t *testing.T) {
	key := testAPNSKey(t)
	for _, provider := range []string{"fcm", "apns"} {
		for _, badge := range []*int{nil, new(int), func() *int { n := 3; return &n }()} {
			var payload map[string]any
			sender := NativePushProviders{
				FCMProject: "test-workspace",
				FCMToken:   oauth2.StaticTokenSource(&oauth2.Token{AccessToken: "test-token"}),
				APNSKey:    key,
				client: &http.Client{Transport: pushTestTransport(func(req *http.Request) (*http.Response, error) {
					err := json.NewDecoder(req.Body).Decode(&payload)
					return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader("{}"))}, err
				})},
			}
			hint := PushHint{EventID: "e", CompanyID: "c", AttentionID: "item", Badge: badge, alertKind: "task:assignment"}
			if e := sender.Send(t.Context(), CommunicationDevice{PushProvider: provider, PushToken: strings.Repeat("a", 64)}, hint); e != nil {
				t.Fatal(e)
			}
			var got any
			var present bool
			if provider == "apns" {
				got, present = payload["aps"].(map[string]any)["badge"]
			} else {
				got, present = payload["message"].(map[string]any)["android"].(map[string]any)["notification"].(map[string]any)["notification_count"]
			}
			if badge == nil && present || badge != nil && (!present || got != float64(*badge)) {
				t.Fatalf("%s badge %v: payload %v (present %v)", provider, badge, got, present)
			}
		}
		expired := PushHint{EventID: "e", CompanyID: "c", ConversationID: "room", CallID: "call", callExpires: time.Now().Add(-time.Second)}
		sender := NativePushProviders{FCMProject: "p", FCMToken: oauth2.StaticTokenSource(&oauth2.Token{AccessToken: "x"}), APNSKey: key}
		if e := sender.Send(t.Context(), CommunicationDevice{PushProvider: provider, PushToken: strings.Repeat("a", 64)}, expired); !errors.Is(e, ErrPushExpired) {
			t.Fatalf("%s expired call: %v", provider, e)
		}
	}
	svc := newFakePushService(t)
	web := svc.provider(t)
	expired := PushHint{EventID: "e", CompanyID: "c", ConversationID: "room", CallID: "call", callExpires: time.Now().Add(-time.Second)}
	if e := web.Send(context.Background(), CommunicationDevice{ID: "d", PushProvider: "webpush", PushToken: svc.subscription()}, expired); !errors.Is(e, ErrPushExpired) {
		t.Fatalf("web push expired call: %v", e)
	}
	if svc.count() != 0 {
		t.Fatal("an expired call reached the push service")
	}
}

func (f *fakePushService) provider(t *testing.T) *WebPushProvider {
	t.Helper()
	public, private := testVAPID(t)
	p, e := newWebPushProvider(public, private, "mailto:ops@example.com")
	if e != nil {
		t.Fatal(e)
	}
	p.client = f.server.Client()
	host, _ := url.Parse(f.server.URL)
	p.allowEndpoint = func(u *url.URL) bool { return u.Scheme == "https" && u.Host == host.Host }
	return p
}

func (f *fakePushService) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.payloads)
}

func testAPNSKey(t *testing.T) *ecdsa.PrivateKey {
	t.Helper()
	key, e := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if e != nil {
		t.Fatal(e)
	}
	return key
}
