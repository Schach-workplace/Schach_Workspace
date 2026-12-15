package platform

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

// Connect 2.0 T017: delivery receipts and read sync.

func receiptsPath(cid string) string { return "/api/companies/" + cid + "/connect/v2/receipts" }

func registerTestDevice(t *testing.T, s *Server, c *http.Cookie, platform string) string {
	t.Helper()
	st, b, w := req(t, s, "POST", "/api/devices", map[string]any{"platform": platform, "name": "Test " + platform}, c)
	if st != 200 {
		t.Fatalf("device %d %s", st, w.Body.String())
	}
	return b["id"].(string)
}

func postReceipt(t *testing.T, s *Server, c *http.Cookie, cid string, body map[string]any) (int, map[string]any) {
	t.Helper()
	st, b, _ := req(t, s, "POST", receiptsPath(cid), body, c)
	return st, b
}

func roomUnread(t *testing.T, s *Server, c *http.Cookie, cid, room string) (unread, read int64) {
	t.Helper()
	st, b, w := req(t, s, "GET", "/api/companies/"+cid+"/communication/attention?conversationIds="+room, nil, c)
	if st != 200 {
		t.Fatalf("attention %d %s", st, w.Body.String())
	}
	rows := b["conversations"].([]any)
	if len(rows) != 1 {
		t.Fatalf("attention rows %v", rows)
	}
	row := rows[0].(map[string]any)
	return int64(row["unread"].(float64)), int64(row["readSequence"].(float64))
}

func readSync(t *testing.T, s *Server, cid, uid string) CommunicationReadSync {
	t.Helper()
	var row CommunicationReadSync
	s.db.Where("company_id = ? AND user_id = ?", cid, uid).Limit(1).Find(&row)
	return row
}

func deviceApplied(t *testing.T, s *Server, cid, room, uid, device string) int64 {
	t.Helper()
	var row DeviceRoomReceipt
	s.db.Where("company_id = ? AND conversation_id = ? AND user_id = ? AND device_id = ?", cid, room, uid, device).Limit(1).Find(&row)
	return row.AppliedSequence
}

func seenBy(t *testing.T, s *Server, c *http.Cookie, cid, room string) map[string]any {
	t.Helper()
	st, b, w := req(t, s, "GET", "/api/companies/"+cid+"/conversations/"+room+"/receipts", nil, c)
	if st != 200 {
		t.Fatalf("receipts %d %s", st, w.Body.String())
	}
	return b
}

func seenMember(view map[string]any, uid string) map[string]any {
	members, _ := view["members"].([]any)
	for _, raw := range members {
		m := raw.(map[string]any)
		if m["userId"] == uid {
			return m
		}
	}
	return nil
}

// T017.01 and QA-017-02: the device applied watermark is monotonic, bounded by
// the authorized head and bound to the caller's own device and session.
func TestReceiptDeviceWatermarkIsMonotonicBoundedAndOwnDeviceOnly(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	dm := newConversation(t, s, c, cid, []string{owner, uid}, "dm")
	for i := 1; i <= 3; i++ {
		sendMessage(t, s, c, cid, dm, fmt.Sprintf("r1-%d", i), "Message")
	}
	device := registerTestDevice(t, s, mc, "android")
	ownerDevice := registerTestDevice(t, s, c, "web")
	secondSession := login(t, s, "member@example.com")
	otherSessionDevice := registerTestDevice(t, s, secondSession, "ios")

	st, b := postReceipt(t, s, mc, cid, map[string]any{"deviceId": device, "conversationId": dm, "applied": 2})
	if st != 200 || b["applied"] != float64(2) || b["read"] != float64(0) {
		t.Fatalf("applied %d %v", st, b)
	}
	// A lower watermark never moves it back.
	st, b = postReceipt(t, s, mc, cid, map[string]any{"deviceId": device, "conversationId": dm, "applied": 1})
	if st != 200 || b["applied"] != float64(2) {
		t.Fatalf("lower %d %v", st, b)
	}
	// Delivery is not read: unread is unchanged by an applied watermark.
	if unread, read := roomUnread(t, s, mc, cid, dm); unread != 3 || read != 0 {
		t.Fatalf("delivery moved read state: unread %d read %d", unread, read)
	}
	before := readSync(t, s, cid, uid)
	for name, body := range map[string]map[string]any{
		"beyond head":        {"deviceId": device, "conversationId": dm, "applied": 4},
		"read beyond head":   {"deviceId": device, "conversationId": dm, "read": 99},
		"negative":           {"deviceId": device, "conversationId": dm, "applied": -1},
		"nothing to record":  {"deviceId": device, "conversationId": dm},
		"applied, no device": {"conversationId": dm, "applied": 3},
	} {
		if st, b := postReceipt(t, s, mc, cid, body); st != 422 {
			t.Fatalf("%s accepted: %d %v", name, st, b)
		}
	}
	for name, spoof := range map[string]string{"another user's device": ownerDevice, "another session's device": otherSessionDevice, "unknown device": "dev_unknown"} {
		if st, b := postReceipt(t, s, mc, cid, map[string]any{"deviceId": spoof, "conversationId": dm, "applied": 3, "read": 3}); st != 404 {
			t.Fatalf("%s accepted: %d %v", name, st, b)
		}
	}
	// Rejections changed nothing: counts, the watermark and the sync revision.
	if unread, read := roomUnread(t, s, mc, cid, dm); unread != 3 || read != 0 {
		t.Fatalf("rejected receipt changed counts: unread %d read %d", unread, read)
	}
	if got := deviceApplied(t, s, cid, dm, uid, device); got != 2 {
		t.Fatalf("rejected receipt moved watermark to %d", got)
	}
	if deviceApplied(t, s, cid, dm, uid, ownerDevice) != 0 || deviceApplied(t, s, cid, dm, owner, ownerDevice) != 0 {
		t.Fatal("spoofed device row written")
	}
	if after := readSync(t, s, cid, uid); after != before {
		t.Fatalf("rejected receipt bumped sync %v -> %v", before, after)
	}
	// A room the caller cannot read is not found, and nothing is written.
	private := newConversation(t, s, c, cid, []string{owner}, "group")
	sendMessage(t, s, c, cid, private, "r1-private", "Private")
	if st, b := postReceipt(t, s, mc, cid, map[string]any{"deviceId": device, "conversationId": private, "applied": 1}); st != 404 {
		t.Fatalf("unauthorized room %d %v", st, b)
	}
	var rows int64
	s.db.Model(&DeviceRoomReceipt{}).Where("conversation_id = ?", private).Count(&rows)
	if rows != 0 {
		t.Fatal("receipt written for an unreadable room")
	}
	// Reading implies the device applied what it read.
	st, b = postReceipt(t, s, mc, cid, map[string]any{"deviceId": device, "conversationId": dm, "read": 3})
	if st != 200 || b["applied"] != float64(3) || b["read"] != float64(3) {
		t.Fatalf("read %d %v", st, b)
	}
}

// T017.02 and T017.04: reading clears both unread counts on every device of
// the reader; the inbox ack and read state stay independent.
func TestReceiptReadClearsUnreadAcrossDevicesAndStaysSeparateFromInboxAck(t *testing.T) {
	s, c, cid, owner, uid, phone := conversationFixture(t)
	web := login(t, s, "member@example.com")
	dm := newConversation(t, s, c, cid, []string{owner, uid}, "dm")
	group := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	for i := 1; i <= 3; i++ {
		sendMessage(t, s, c, cid, dm, fmt.Sprintf("r2-%d", i), "Message")
	}
	sendMessage(t, s, c, cid, group, "r2-group", "Group message")
	if _, e := s.RunCommunicationOutbox(context.Background(), 100); e != nil {
		t.Fatal(e)
	}
	phoneDevice := registerTestDevice(t, s, phone, "android")
	registerTestDevice(t, s, web, "web")

	// Acknowledging the inbox does not mark messages read.
	st, b, w := req(t, s, "GET", "/api/companies/"+cid+"/communication/inbox", nil, web)
	if st != 200 {
		t.Fatalf("inbox %d %s", st, w.Body.String())
	}
	var dmEvent string
	for _, raw := range b["events"].([]any) {
		e := raw.(map[string]any)
		if e["conversationId"] == dm && e["read"] == false {
			dmEvent = e["eventId"].(string)
		}
	}
	if dmEvent == "" {
		t.Fatalf("no unread inbox event for the room: %v", b)
	}
	if st, _, w := req(t, s, "POST", "/api/companies/"+cid+"/communication/inbox/"+dmEvent+"/ack", map[string]any{}, web); st != 200 {
		t.Fatalf("ack %d %s", st, w.Body.String())
	}
	if unread, read := roomUnread(t, s, phone, cid, dm); unread != 3 || read != 0 {
		t.Fatalf("inbox ack changed read state: unread %d read %d", unread, read)
	}

	// Reading on the phone clears the room and the total on the web session.
	before := readSync(t, s, cid, uid)
	if st, b := postReceipt(t, s, phone, cid, map[string]any{"deviceId": phoneDevice, "conversationId": dm, "read": 3}); st != 200 {
		t.Fatalf("read %d %v", st, b)
	}
	for _, session := range []*http.Cookie{phone, web} {
		if unread, read := roomUnread(t, s, session, cid, dm); unread != 0 || read != 3 {
			t.Fatalf("room not cleared on every device: unread %d read %d", unread, read)
		}
	}
	after := readSync(t, s, cid, uid)
	if after.ReadRevision <= before.ReadRevision {
		t.Fatalf("own devices not told: %v -> %v", before, after)
	}
	// Reading does not acknowledge the inbox either.
	st, b, _ = req(t, s, "GET", "/api/companies/"+cid+"/communication/inbox", nil, web)
	unacked := 0
	for _, raw := range b["events"].([]any) {
		e := raw.(map[string]any)
		if e["conversationId"] == dm && e["read"] == false {
			unacked++
		}
	}
	if st != 200 || unacked != 2 {
		t.Fatalf("read acknowledged inbox rows: %d unacked %v", unacked, b)
	}
	// The other room keeps its unread count.
	if unread, _ := roomUnread(t, s, web, cid, group); unread != 1 {
		t.Fatalf("other room changed: %d", unread)
	}
	// A repeated or lower read changes nothing and wakes nobody.
	for _, sequence := range []int{3, 1} {
		if st, b := postReceipt(t, s, phone, cid, map[string]any{"conversationId": dm, "read": sequence}); st != 200 || b["read"] != float64(3) {
			t.Fatalf("lower read %d %v", st, b)
		}
	}
	if again := readSync(t, s, cid, uid); again != after {
		t.Fatalf("no-op read bumped sync %v -> %v", after, again)
	}
	// The legacy read endpoint (older builds) shares the same monotonic state.
	if st, _, w := req(t, s, "POST", "/api/companies/"+cid+"/conversations/"+group+"/read", map[string]any{"sequence": 1}, phone); st != 200 {
		t.Fatalf("legacy read %d %s", st, w.Body.String())
	}
	if unread, read := roomUnread(t, s, web, cid, group); unread != 0 || read != 1 {
		t.Fatalf("legacy read: unread %d read %d", unread, read)
	}
	if legacy := readSync(t, s, cid, uid); legacy.ReadRevision <= after.ReadRevision {
		t.Fatalf("legacy read did not sync devices: %v", legacy)
	}
	if st, _, _ := req(t, s, "POST", "/api/companies/"+cid+"/conversations/"+group+"/read", map[string]any{"sequence": 5}, phone); st != 422 {
		t.Fatalf("legacy read beyond head %d", st)
	}
}

// T017.03: seen-by only in DMs and small groups; other members' read
// positions are not exposed through the conversation either.
func TestReceiptSeenByOnlyInDirectMessagesAndSmallGroups(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	dm := newConversation(t, s, c, cid, []string{owner, uid}, "dm")
	small := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	people := []string{owner, uid}
	for i := 0; i < seenByMaxMembers-2; i++ {
		people = append(people, addPerson(t, s, c, cid, fmt.Sprintf("seen%d@example.com", i), "member"))
	}
	large := newConversation(t, s, c, cid, people, "group")
	st, b, w := req(t, s, "POST", "/api/companies/"+cid+"/conversations", map[string]any{"title": "Announcements", "kind": "channel", "participantIds": []string{owner, uid}}, c)
	if st != 200 {
		t.Fatalf("channel %d %s", st, w.Body.String())
	}
	channel := b["id"].(string)
	device := registerTestDevice(t, s, mc, "android")
	for _, room := range []string{dm, small, large, channel} {
		sendMessage(t, s, c, cid, room, "seen-"+room, "Hello")
		sendMessage(t, s, c, cid, room, "seen2-"+room, "Hello again")
		if st, b := postReceipt(t, s, mc, cid, map[string]any{"deviceId": device, "conversationId": room, "applied": 2, "read": 1}); st != 200 {
			t.Fatalf("receipt %d %v", st, b)
		}
	}
	for _, room := range []string{dm, small, large} {
		view := seenBy(t, s, c, cid, room)
		m := seenMember(view, uid)
		if view["available"] != true || m == nil || m["read"] != float64(1) || m["delivered"] != float64(2) {
			t.Fatalf("seen-by in %s: %v", room, view)
		}
		if seenMember(view, owner) != nil {
			t.Fatalf("viewer listed: %v", view)
		}
	}
	// One member more than the small-group limit, and every channel: none.
	extra := addPerson(t, s, c, cid, "seen-extra@example.com", "member")
	st, _, w = req(t, s, "POST", "/api/companies/"+cid+"/conversations/"+large+"/members", map[string]any{"expectedVersion": 1, "userId": extra, "role": "member", "active": true}, c)
	if st != 200 {
		t.Fatalf("add %d %s", st, w.Body.String())
	}
	for room, reason := range map[string]string{large: "group_too_large", channel: "channel"} {
		view := seenBy(t, s, c, cid, room)
		if view["available"] != false || view["reason"] != reason || len(view["members"].([]any)) != 0 {
			t.Fatalf("seen-by exposed in %s: %v", room, view)
		}
	}
	// The conversation keeps the viewer's own read position only.
	for _, room := range []string{dm, channel} {
		st, b, w := req(t, s, "GET", "/api/companies/"+cid+"/conversations/"+room, nil, c)
		if st != 200 {
			t.Fatalf("conversation %d %s", st, w.Body.String())
		}
		for _, raw := range b["members"].([]any) {
			m := raw.(map[string]any)
			if m["userId"] == uid && m["readSequence"] != float64(0) {
				t.Fatalf("another member's read position exposed: %v", m)
			}
		}
		st, b, _ = req(t, s, "GET", "/api/companies/"+cid+"/conversations/"+room, nil, mc)
		for _, raw := range b["members"].([]any) {
			m := raw.(map[string]any)
			if m["userId"] == uid && m["readSequence"] != float64(1) {
				t.Fatalf("own read position hidden: %v", m)
			}
		}
	}
	// A blocked DM shows no receipts, from either side.
	financeOK(t, s, "POST", "/api/companies/"+cid+"/communication/blocks", map[string]any{"userId": uid, "blocked": true}, c)
	for _, viewer := range []*http.Cookie{c, mc} {
		view := seenBy(t, s, viewer, cid, dm)
		if view["available"] != false || view["reason"] != "blocked" || len(view["members"].([]any)) != 0 {
			t.Fatalf("seen-by exposed in a blocked DM: %v", view)
		}
	}
}

// T002.04: a user who opts out does not share their receipts and does not
// see others' receipts. The preference is private to its owner.
func TestReceiptOptOutIsReciprocalAndPrivate(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	dm := newConversation(t, s, c, cid, []string{owner, uid}, "dm")
	sendMessage(t, s, c, cid, dm, "opt-1", "Hello")
	sendMessage(t, s, mc, cid, dm, "opt-2", "Reply")
	pref := "/api/companies/" + cid + "/connect/v2/receipts/preference"
	st, b, _ := req(t, s, "GET", pref, nil, mc)
	if st != 200 || b["shareReceipts"] != true {
		t.Fatalf("default %d %v", st, b)
	}
	if st, b, _ := req(t, s, "PATCH", pref, map[string]any{"shareReceipts": false}, mc); st != 200 || b["shareReceipts"] != false {
		t.Fatalf("opt out %d %v", st, b)
	}
	if st, _, _ := req(t, s, "PATCH", pref, map[string]any{"shareReceipts": "no"}, mc); st == 200 {
		t.Fatal("invalid preference accepted")
	}
	// The owner still shares; the member's preference is not visible to them.
	if st, b, _ := req(t, s, "GET", pref, nil, c); st != 200 || b["shareReceipts"] != true {
		t.Fatalf("owner preference %d %v", st, b)
	}
	ownerBefore := readSync(t, s, cid, owner)
	if st, b := postReceipt(t, s, mc, cid, map[string]any{"conversationId": dm, "read": 2}); st != 200 {
		t.Fatalf("read %d %v", st, b)
	}
	// Opted-out reads still clear the reader's own unread count.
	if unread, _ := roomUnread(t, s, mc, cid, dm); unread != 0 {
		t.Fatalf("unread %d", unread)
	}
	if after := readSync(t, s, cid, owner); after.ReceiptRevision != ownerBefore.ReceiptRevision {
		t.Fatalf("opted-out read hinted to the peer: %v -> %v", ownerBefore, after)
	}
	view := seenBy(t, s, c, cid, dm)
	if view["available"] != true || seenMember(view, uid) != nil {
		t.Fatalf("opted-out member revealed: %v", view)
	}
	// Counted as hidden, so no client may claim "seen by everyone".
	if view["hidden"] != float64(1) {
		t.Fatalf("hidden participant not counted: %v", view)
	}
	if st, b := postReceipt(t, s, c, cid, map[string]any{"conversationId": dm, "read": 2}); st != 200 {
		t.Fatalf("owner read %d %v", st, b)
	}
	if view := seenBy(t, s, mc, cid, dm); view["available"] != false || view["reason"] != "opted_out" || len(view["members"].([]any)) != 0 {
		t.Fatalf("opted-out viewer sees receipts: %v", view)
	}
	// Opting back in shares again.
	if st, _, _ := req(t, s, "PATCH", pref, map[string]any{"shareReceipts": true}, mc); st != 200 {
		t.Fatal(st)
	}
	view = seenBy(t, s, c, cid, dm)
	if m := seenMember(view, uid); m == nil || m["read"] != float64(2) || view["hidden"] != float64(0) {
		t.Fatalf("opt-in not visible: %v", view)
	}
}

// T013 fences: receipts never outlive membership, and a removed member's
// earlier device watermark is not shown after rejoin.
func TestReceiptsRespectRevocationAndRejoin(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	group := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	sendMessage(t, s, c, cid, group, "rev-1", "One")
	device := registerTestDevice(t, s, mc, "android")
	if st, b := postReceipt(t, s, mc, cid, map[string]any{"deviceId": device, "conversationId": group, "applied": 1}); st != 200 {
		t.Fatalf("applied %d %v", st, b)
	}
	st, _, w := req(t, s, "POST", "/api/companies/"+cid+"/conversations/"+group+"/members", map[string]any{"expectedVersion": 1, "userId": uid, "role": "member", "active": false}, c)
	if st != 200 {
		t.Fatalf("remove %d %s", st, w.Body.String())
	}
	sendMessage(t, s, c, cid, group, "rev-2", "Two")
	if st, b := postReceipt(t, s, mc, cid, map[string]any{"deviceId": device, "conversationId": group, "applied": 2, "read": 2}); st != 404 {
		t.Fatalf("removed member wrote a receipt: %d %v", st, b)
	}
	if st, _, _ := req(t, s, "POST", "/api/companies/"+cid+"/conversations/"+group+"/read", map[string]any{"sequence": 2}, mc); st != 404 {
		t.Fatalf("removed member legacy read %d", st)
	}
	if view := seenBy(t, s, c, cid, group); seenMember(view, uid) != nil {
		t.Fatalf("removed member listed: %v", view)
	}
	if st, _, _ := req(t, s, "GET", "/api/companies/"+cid+"/conversations/"+group+"/receipts", nil, mc); st != 404 {
		t.Fatalf("removed member reads receipts: %d", st)
	}
	st, _, w = req(t, s, "POST", "/api/companies/"+cid+"/conversations/"+group+"/members", map[string]any{"expectedVersion": 2, "userId": uid, "role": "member", "active": true}, c)
	if st != 200 {
		t.Fatalf("rejoin %d %s", st, w.Body.String())
	}
	m := seenMember(seenBy(t, s, c, cid, group), uid)
	if m == nil || m["delivered"].(float64) > m["read"].(float64) {
		t.Fatalf("previous epoch's device watermark shown after rejoin: %v", m)
	}
}

// T017.04 over the v2 gateway: a read reaches the reader's other devices as an
// ID-free sync frame; the peer gets a receipt frame only where seen-by is
// allowed.
func TestRealtimeSyncFrameReachesOwnDevicesAndAllowedPeersOnly(t *testing.T) {
	f := realtimeFixture(t, nil)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	dm := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid}, "dm")
	st, b, w := req(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations", map[string]any{"title": "All hands", "kind": "channel", "participantIds": []string{f.owner, f.uid}}, f.oc.c)
	if st != 200 {
		t.Fatalf("channel %d %s", st, w.Body.String())
	}
	channel := b["id"].(string)
	sendMessage(t, f.s, f.oc.c, f.cid, dm, "sync-dm", "Hello")
	sendMessage(t, f.s, f.oc.c, f.cid, channel, "sync-ch", "Hello")

	phone := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	web := mustDialV2(t, ctx, f.server, f.cid, login(t, f.s, "member@example.com"))
	owner := mustDialV2(t, ctx, f.server, f.cid, f.oc.c)
	other := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	isSync := func(read, receipt float64) func(map[string]any) bool {
		return func(m map[string]any) bool {
			return m["type"] == "sync" && m["readRevision"].(float64) >= read && m["receiptRevision"].(float64) >= receipt
		}
	}
	// A channel read: the reader's devices only.
	if st, b := postReceipt(t, f.s, f.mc.c, f.cid, map[string]any{"conversationId": channel, "read": 1}); st != 200 {
		t.Fatalf("read %d %v", st, b)
	}
	for _, device := range []*v2Client{phone, web} {
		frame := device.waitFor(isSync(1, 0), 3*time.Second)
		keys := fmt.Sprint(len(frame.body))
		if keys != "4" || frame.body["v"] != float64(2) {
			t.Fatalf("sync frame carries more than revisions: %s", frame.raw)
		}
	}
	time.Sleep(300 * time.Millisecond)
	for _, peer := range []*v2Client{owner, other} {
		for _, frame := range peer.snapshot() {
			if frame.body["type"] == "sync" {
				t.Fatalf("channel read reached another user: %s", frame.raw)
			}
		}
	}
	// A DM read: the peer learns that receipts changed, nobody else does.
	if st, b := postReceipt(t, f.s, f.mc.c, f.cid, map[string]any{"conversationId": dm, "read": 1}); st != 200 {
		t.Fatalf("read %d %v", st, b)
	}
	owner.waitFor(isSync(0, 1), 3*time.Second)
	phone.waitFor(isSync(2, 0), 3*time.Second)
	time.Sleep(300 * time.Millisecond)
	for _, frame := range other.snapshot() {
		if frame.body["type"] == "sync" {
			t.Fatalf("DM read reached a non-participant: %s", frame.raw)
		}
	}
}

// Concurrent receipts in one small group run under a shared room lock; each
// bumps its own read revision and the others' receipt revisions. On
// PostgreSQL two passes (own row, then the others) deadlocked; one sorted
// pass must not. Run with TEST_DATABASE_URL for the real check.
func TestReceiptConcurrentReadsInOneRoomDoNotDeadlock(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	third := addPerson(t, s, c, cid, "third@example.com", "member")
	tc := login(t, s, "third@example.com")
	if raw, _ := s.db.DB(); s.db.Dialector.Name() == "postgres" {
		raw.SetMaxOpenConns(32)
	}
	group := newConversation(t, s, c, cid, []string{owner, uid, third}, "group")
	const messages = 8
	for i := 1; i <= messages; i++ {
		sendMessage(t, s, c, cid, group, fmt.Sprintf("dl-%d", i), "Message")
	}
	sessions := []*http.Cookie{c, mc, tc}
	devices := make([]string, len(sessions))
	for i, session := range sessions {
		devices[i] = registerTestDevice(t, s, session, "android")
	}
	var wg sync.WaitGroup
	var mu sync.Mutex
	failures := []string{}
	for i, session := range sessions {
		wg.Add(1)
		go func(i int, session *http.Cookie) {
			defer wg.Done()
			for seq := 1; seq <= messages; seq++ {
				var st int
				if seq%2 == 0 {
					st, _, _ = req(t, s, "POST", "/api/companies/"+cid+"/conversations/"+group+"/read", map[string]any{"sequence": seq}, session)
				} else {
					st, _, _ = req(t, s, "POST", receiptsPath(cid), map[string]any{"deviceId": devices[i], "conversationId": group, "applied": seq, "read": seq}, session)
				}
				if st != 200 {
					mu.Lock()
					failures = append(failures, fmt.Sprintf("session %d seq %d: %d", i, seq, st))
					mu.Unlock()
				}
			}
		}(i, session)
	}
	wg.Wait()
	if len(failures) > 0 {
		t.Fatal(failures)
	}
	for _, session := range sessions {
		if unread, read := roomUnread(t, s, session, cid, group); unread != 0 || read != messages {
			t.Fatalf("not every read landed: unread %d read %d", unread, read)
		}
	}
}

// T017 review: a viewer whose history window starts after a rejoin never
// learns how far others read before that window, neither as read nor as
// delivered; positions inside the window are shown.
func TestReceiptSeenByClampsToTheViewersHistoryWindow(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	third := addPerson(t, s, c, cid, "window@example.com", "member")
	tc := login(t, s, "window@example.com")
	group := newConversation(t, s, c, cid, []string{owner, uid, third}, "group")
	sendMessage(t, s, c, cid, group, "win-1", "Before one")
	sendMessage(t, s, c, cid, group, "win-2", "Before two")
	thirdDevice := registerTestDevice(t, s, tc, "android")
	if st, b := postReceipt(t, s, tc, cid, map[string]any{"deviceId": thirdDevice, "conversationId": group, "applied": 2, "read": 2}); st != 200 {
		t.Fatalf("third read %d %v", st, b)
	}
	// The viewer leaves and rejoins: their window starts at sequence 3.
	for i, active := range []bool{false, true} {
		st, _, w := req(t, s, "POST", "/api/companies/"+cid+"/conversations/"+group+"/members", map[string]any{"expectedVersion": i + 1, "userId": uid, "role": "member", "active": active}, c)
		if st != 200 {
			t.Fatalf("membership %v %d %s", active, st, w.Body.String())
		}
	}
	m := seenMember(seenBy(t, s, mc, cid, group), third)
	if m == nil || m["read"] != float64(0) || m["delivered"] != float64(0) {
		t.Fatalf("a position before the viewer's window was exposed: %v", m)
	}
	// Before the rejoin the same member is visible to a full-history viewer.
	if o := seenMember(seenBy(t, s, c, cid, group), third); o == nil || o["read"] != float64(2) {
		t.Fatalf("full-history viewer: %v", o)
	}
	sendMessage(t, s, c, cid, group, "win-3", "Inside the window")
	if st, b := postReceipt(t, s, tc, cid, map[string]any{"deviceId": thirdDevice, "conversationId": group, "applied": 3}); st != 200 {
		t.Fatalf("third applied %d %v", st, b)
	}
	m = seenMember(seenBy(t, s, mc, cid, group), third)
	if m == nil || m["read"] != float64(0) || m["delivered"] != float64(3) {
		t.Fatalf("delivery inside the window: %v", m)
	}
	if st, b := postReceipt(t, s, tc, cid, map[string]any{"deviceId": thirdDevice, "conversationId": group, "read": 3}); st != 200 {
		t.Fatalf("third read %d %v", st, b)
	}
	if m = seenMember(seenBy(t, s, mc, cid, group), third); m == nil || m["read"] != float64(3) {
		t.Fatalf("read inside the window: %v", m)
	}
}

// T017 review: a public room that is not a channel never shows seen-by.
// The API refuses to create one, and on PostgreSQL migration 3's
// CHECK (NOT public OR kind = 'channel') refuses one outright. The test
// asserts that refusal there; schemas without the check (SQLite
// AutoMigrate, older data) exercise the seen-by rule itself.
func TestReceiptSeenByDisabledInPublicNonChannelRoom(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	if st, _, _ := req(t, s, "POST", "/api/companies/"+cid+"/conversations", map[string]any{"title": "Open group", "kind": "group", "public": true, "participantIds": []string{owner, uid}}, c); st == 200 {
		t.Fatal("the API created a public group")
	}
	group := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	sendMessage(t, s, c, cid, group, "pub-1", "Hello")
	if e := s.db.Model(&Conversation{}).Where("id = ?", group).Update("public", true).Error; e != nil {
		if s.db.Dialector.Name() == "postgres" && strings.Contains(e.Error(), "23514") {
			return // check_violation: a public group cannot exist
		}
		t.Fatal(e)
	}
	if st, _, w := req(t, s, "POST", "/api/companies/"+cid+"/conversations/"+group+"/read", map[string]any{"sequence": 1}, mc); st != 200 {
		t.Fatalf("read %d %s", st, w.Body.String())
	}
	for _, viewer := range []*http.Cookie{c, mc} {
		view := seenBy(t, s, viewer, cid, group)
		if view["available"] != false || view["reason"] != "channel" || len(view["members"].([]any)) != 0 {
			t.Fatalf("seen-by in a public group: %v", view)
		}
	}
	// No peer was told that receipts changed.
	if got := readSync(t, s, cid, owner); got.ReceiptRevision != 0 {
		t.Fatalf("peer receipt revision moved in a public room: %v", got)
	}
}

// T002.04 explicit deny: a company admin who is not in a private room cannot
// read its receipts or write receipts for it.
func TestReceiptsDenyNonMemberAdmin(t *testing.T) {
	s, c, cid, _, uid, mc := conversationFixture(t)
	peer := addPerson(t, s, c, cid, "peer@example.com", "member")
	addPerson(t, s, c, cid, "receipt-admin@example.com", "admin")
	ac := login(t, s, "receipt-admin@example.com")
	for _, kind := range []string{"dm", "group"} {
		room := newConversation(t, s, mc, cid, []string{uid, peer}, kind)
		sendMessage(t, s, mc, cid, room, "adm-"+kind, "Private")
		if st, b, _ := req(t, s, "GET", "/api/companies/"+cid+"/conversations/"+room+"/receipts", nil, ac); st != 404 {
			t.Fatalf("%s: admin read receipts %d %v", kind, st, b)
		}
		device := registerTestDevice(t, s, ac, "web")
		if st, b := postReceipt(t, s, ac, cid, map[string]any{"deviceId": device, "conversationId": room, "applied": 1, "read": 1}); st != 404 {
			t.Fatalf("%s: admin wrote a receipt %d %v", kind, st, b)
		}
	}
}

// T017 review: rapid advances by one reader cannot fan out unbounded peer
// bumps. The reader's own state is written each time; the peer hint is sent
// at most once per interval, and the coalesced advance follows, not lost.
func TestReceiptPeerHintsAreCoalescedNotLost(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	s.receiptPeers.interval = 300 * time.Millisecond
	dm := newConversation(t, s, c, cid, []string{owner, uid}, "dm")
	for i := 1; i <= 5; i++ {
		sendMessage(t, s, c, cid, dm, fmt.Sprintf("burst-%d", i), "Message")
	}
	device := registerTestDevice(t, s, mc, "android")
	before := readSync(t, s, cid, owner)
	for seq := 1; seq <= 5; seq++ {
		if st, b := postReceipt(t, s, mc, cid, map[string]any{"deviceId": device, "conversationId": dm, "applied": seq, "read": seq}); st != 200 {
			t.Fatalf("read %d: %d %v", seq, st, b)
		}
	}
	// Every read landed for the reader at once.
	if unread, read := roomUnread(t, s, mc, cid, dm); unread != 0 || read != 5 {
		t.Fatalf("reader state: unread %d read %d", unread, read)
	}
	if got := readSync(t, s, cid, owner).ReceiptRevision - before.ReceiptRevision; got != 1 {
		t.Fatalf("peer bumped %d times by a burst of 5, want 1", got)
	}
	// Another reader in the same room is not held back by this one.
	ownerReader := readSync(t, s, cid, uid)
	if st, b := postReceipt(t, s, c, cid, map[string]any{"conversationId": dm, "read": 5}); st != 200 {
		t.Fatalf("owner read %d %v", st, b)
	}
	if got := readSync(t, s, cid, uid).ReceiptRevision - ownerReader.ReceiptRevision; got != 1 {
		t.Fatalf("other reader's hint coalesced: %d", got)
	}
	// The coalesced advance follows once the interval ends.
	deadline := time.Now().Add(3 * time.Second)
	for readSync(t, s, cid, owner).ReceiptRevision-before.ReceiptRevision < 2 {
		if time.Now().After(deadline) {
			t.Fatal("coalesced peer hint never sent")
		}
		time.Sleep(20 * time.Millisecond)
	}
	if m := seenMember(seenBy(t, s, c, cid, dm), uid); m == nil || m["read"] != float64(5) {
		t.Fatalf("peer does not see the latest read: %v", m)
	}
	// Exactly one deferred bump, and a later advance is admitted at once.
	time.Sleep(400 * time.Millisecond)
	if got := readSync(t, s, cid, owner).ReceiptRevision - before.ReceiptRevision; got != 2 {
		t.Fatalf("deferred bumps %d, want exactly one", got-1)
	}
	sendMessage(t, s, c, cid, dm, "burst-6", "Later")
	if st, b := postReceipt(t, s, mc, cid, map[string]any{"deviceId": device, "conversationId": dm, "read": 6}); st != 200 {
		t.Fatalf("later read %d %v", st, b)
	}
	if got := readSync(t, s, cid, owner).ReceiptRevision - before.ReceiptRevision; got != 3 {
		t.Fatalf("later advance not admitted at once: %d", got)
	}
}
