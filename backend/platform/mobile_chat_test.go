package platform

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// M7-T03: server work for the chat of the mobile app.

// mobileChatRow is one message as c reads it in the message list.
func mobileChatRow(t *testing.T, s *Server, c *http.Cookie, cid, room, id string) map[string]any {
	t.Helper()
	for _, raw := range financeOK(t, s, "GET", "/api/companies/"+cid+"/conversations/"+room+"/messages", nil, c)["messages"].([]any) {
		if m := raw.(map[string]any); m["id"] == id {
			return m
		}
	}
	t.Fatal("message is not in the list")
	return nil
}

// mobileChatUpload reserves and sends one file and returns its ID and the
// status of the upload. An accepted file is scanned too.
func mobileChatUpload(t *testing.T, s *Server, c *http.Cookie, cid, room, name string, content []byte, durationMs int) (string, int) {
	t.Helper()
	sum := sha256.Sum256(content)
	root := "/api/companies/" + cid + "/conversations/" + room + "/media"
	body := map[string]any{"fileName": name, "size": len(content), "sha256": hex.EncodeToString(sum[:])}
	if durationMs != 0 {
		body["durationMs"] = durationMs
	}
	id := financeOK(t, s, "POST", root, body, c)["id"].(string)
	r := httptest.NewRequest("POST", root+"/"+id+"/upload", bytes.NewReader(content))
	r.AddCookie(c)
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	if w.Code == 200 {
		financeOK(t, s, "POST", root+"/"+id+"/finalize", map[string]any{}, c)
	}
	return id, w.Code
}

// Migration 118 is the same file for both migration owners.
func TestMobileChatMigrationMirror(t *testing.T) {
	for _, direction := range []string{"up", "down"} {
		name := "118_mobile_chat." + direction + ".sql"
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || string(a) != string(b) {
			t.Fatal(name, "differs", e1, e2)
		}
	}
}

// M7-T03.1
func TestMobileChatSummaryHasTimeOfLastMessage(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	room := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	empty := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	sendMessage(t, s, mc, cid, room, "one", "First")
	last := sendMessage(t, s, mc, cid, room, "two", "Second")
	path := "/api/companies/" + cid + "/communication/attention"
	rows := map[string]map[string]any{}
	for _, raw := range financeOK(t, s, "GET", path+"?conversationIds="+room+","+empty, nil, c)["conversations"].([]any) {
		row := raw.(map[string]any)
		rows[row["conversationId"].(string)] = row
	}
	if rows[room]["latestAt"] != last["createdAt"] || rows[room]["latestText"] != "Second" || rows[room]["unread"] != float64(2) {
		t.Fatal(rows[room], last["createdAt"])
	}
	if _, found := rows[empty]["latestAt"]; found {
		t.Fatal("an empty chat has a time", rows[empty])
	}
	// The short summary of older clients stays as it was.
	for _, raw := range financeOK(t, s, "GET", path, nil, c)["conversations"].([]any) {
		if _, found := raw.(map[string]any)["latestAt"]; found {
			t.Fatal("the summary without conversations changed", raw)
		}
	}
}

// M7-T03.2
func TestMobileChatListHasReactionsAndTasks(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	room := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	allowPublication(t, s, c, cid, room)
	root := "/api/companies/" + cid + "/conversations/" + room
	hidden := sendMessage(t, s, mc, cid, room, "hidden", "Work for the owner")
	shared := sendMessage(t, s, mc, cid, room, "shared", "Work for the member")
	plain := sendMessage(t, s, mc, cid, room, "plain", "Nothing here")
	hiddenID, sharedID := hidden["id"].(string), shared["id"].(string)

	cursor := financeOK(t, s, "GET", root+"/messages", nil, mc)["eventsCursor"].(string)
	react := func(id, emoji string, active bool, who *http.Cookie) {
		t.Helper()
		financeOK(t, s, "POST", root+"/messages/"+id+"/reactions", map[string]any{"emoji": emoji, "active": active}, who)
	}
	react(sharedID, "🙏", true, c)
	react(sharedID, "🎉", true, c)
	react(sharedID, "🎉", true, mc)
	react(sharedID, "🎉", true, mc) // the same request twice counts once
	want := "[map[count:2 emoji:🎉 reacted:true] map[count:1 emoji:🙏 reacted:false]]"
	if got := fmt.Sprint(mobileChatRow(t, s, mc, cid, room, sharedID)["reactions"]); got != want {
		t.Fatalf("reactions %s, want %s", got, want)
	}
	// The replay brings the new counts too.
	page := financeOK(t, s, "GET", root+"/sync?include=messages&cursor="+url.QueryEscape(cursor), nil, mc)["messages"].([]any)
	if len(page) != 1 || fmt.Sprint(page[0].(map[string]any)["reactions"]) != want {
		t.Fatal("replay after a reaction", page)
	}
	react(sharedID, "🙏", false, c)
	if got := mobileChatRow(t, s, mc, cid, room, sharedID)["reactions"].([]any); len(got) != 1 {
		t.Fatal("a reaction taken back is still there", got)
	}

	convert := func(m map[string]any, taskOwner, key string, who *http.Cookie) string {
		t.Helper()
		return financeOK(t, s, "POST", root+"/task-conversions", conversionInput(m, taskBody(taskOwner), key), who)["id"].(string)
	}
	ownerTask, memberTask := convert(hidden, owner, "hidden", c), convert(shared, uid, "shared", mc)
	if _, found := mobileChatRow(t, s, mc, cid, room, hiddenID)["tasks"]; found {
		t.Fatal("the list names a task that the reader may not open")
	}
	for id, task := range map[string]string{hiddenID: ownerTask, sharedID: memberTask} {
		var row Task
		if e := s.db.First(&row, "id=?", task).Error; e != nil {
			t.Fatal(e)
		}
		tasks, _ := mobileChatRow(t, s, c, cid, room, id)["tasks"].([]any)
		if len(tasks) != 1 || tasks[0].(map[string]any)["id"] != task || tasks[0].(map[string]any)["code"] != row.Code {
			t.Fatal("tasks of the message", tasks, row.Code)
		}
	}
	// A message without additions has the fields of before.
	row := mobileChatRow(t, s, c, cid, room, plain["id"].(string))
	for _, field := range []string{"reactions", "tasks", "documents"} {
		if _, found := row[field]; found {
			t.Fatal("empty field sent", field)
		}
	}
	// A removed message keeps nothing.
	financeOK(t, s, "PATCH", root+"/messages/"+sharedID, map[string]any{"expectedRevision": 1, "removed": true}, mc)
	row = mobileChatRow(t, s, c, cid, room, sharedID)
	if row["reactions"] != nil || row["tasks"] != nil {
		t.Fatal("a removed message shows its additions", row)
	}
}

func TestMobileChatListNeedsFixedNumberOfQueries(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	room := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	allowPublication(t, s, c, cid, room)
	root := "/api/companies/" + cid + "/conversations/" + room
	add := func(from, to int) {
		for i := from; i < to; i++ {
			m := sendMessage(t, s, mc, cid, room, fmt.Sprint("k", i), "Work")
			financeOK(t, s, "POST", root+"/messages/"+m["id"].(string)+"/reactions", map[string]any{"emoji": "👏", "active": true}, c)
			financeOK(t, s, "POST", root+"/task-conversions", conversionInput(m, taskBody(uid), fmt.Sprint("t", i)), mc)
		}
	}
	measure := func() int {
		var metric RequestMetric
		s.opts.MetricSink = func(m RequestMetric) { metric = m }
		financeOK(t, s, "GET", root+"/messages", nil, c)
		s.opts.MetricSink = nil
		return metric.Queries
	}
	add(0, 1)
	small := measure()
	add(1, 12)
	if large := measure(); large > small {
		t.Fatalf("%d queries for one message, %d for twelve", small, large)
	}
}

// M7-T03.3
func TestMobileChatReactionEmoji(t *testing.T) {
	for name, text := range map[string]string{
		"clapping":        "\U0001F44F",
		"folded hands":    "\U0001F64F",
		"laughing":        "\U0001F602",
		"skin colour":     "\U0001F44D\U0001F3FD",
		"sign":            "\u270C\uFE0F",
		"flag":            "\U0001F1EE\U0001F1F3",
		"England":         "\U0001F3F4\U000E0067\U000E0062\U000E0065\U000E006E\U000E0067\U000E007F",
		"key":             "1\uFE0F\u20E3",
		"family":          "\U0001F468\u200D\U0001F469\u200D\U0001F467\u200D\U0001F466",
		"builder":         "\U0001F477\U0001F3FD\u200D\u2642\uFE0F",
		"rainbow flag":    "\U0001F3F3\uFE0F\u200D\U0001F308",
		"kiss with skins": "\U0001F469\U0001F3FB\u200D\u2764\uFE0F\u200D\U0001F48B\u200D\U0001F468\U0001F3FB",
	} {
		if got, ok := reactionEmoji(text); !ok || got != text {
			t.Errorf("%s refused", name)
		}
	}
	for _, first := range communicationReactionEmoji {
		if got, ok := reactionEmoji(strings.ReplaceAll(first, "\uFE0F", "")); !ok || got != first {
			t.Errorf("%s without the picture mark is stored as %q", first, got)
		}
	}
	for name, text := range map[string]string{
		"nothing":       "",
		"letter":        "a",
		"word":          "ok",
		"digit":         "1",
		"space":         "\U0001F44F ",
		"text after":    "\U0001F44Fa",
		"two emoji":     "\U0001F44F\U0001F44F",
		"two glued":     "\U0001F44F\u200D\U0001F44F",
		"only a joiner": "\u200D",
		"half a flag":   "\U0001F1EE",
		"sign as text":  "\u270C",
		"too long":      "\U0001F3F4" + strings.Repeat("\U000E0067", 30) + "\U000E007F",
		"not UTF-8":     "\xF0\x9F\x91",
	} {
		if _, ok := reactionEmoji(text); ok {
			t.Errorf("%s accepted", name)
		}
	}
}

func TestMobileChatReactionRights(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	viewer := addPerson(t, s, c, cid, "chat-viewer@example.com", "viewer")
	vc := login(t, s, "chat-viewer@example.com")
	addPerson(t, s, c, cid, "chat-outside@example.com", "member")
	oc := login(t, s, "chat-outside@example.com")
	room := newConversation(t, s, c, cid, []string{owner, uid, viewer}, "group")
	mid := sendMessage(t, s, c, cid, room, "one", "React")["id"].(string)
	path := "/api/companies/" + cid + "/conversations/" + room + "/messages/" + mid + "/reactions"
	react := func(path, emoji string, who *http.Cookie, want int) {
		t.Helper()
		if st, _, w := req(t, s, "POST", path, map[string]any{"emoji": emoji, "active": true}, who); st != want {
			t.Fatalf("%s: %d, want %d: %s", emoji, st, want, w.Body.String())
		}
	}
	react(path, "👏", vc, 403)
	react(path, "👏", oc, 404)
	react(path, "nice", mc, 422)
	react(path, "👏👏", mc, 422)
	other := financeOK(t, s, "POST", "/api/companies", map[string]any{"name": "Second company", "slug": "second-chat", "timezone": "UTC", "color": "#F97316"}, c)["id"].(string)
	react("/api/companies/"+other+"/conversations/"+room+"/messages/"+mid+"/reactions", "👏", c, 404)

	// The first seven stay, others follow only while they are used.
	react(path, "👏", mc, 200)
	rows := financeOK(t, s, "GET", strings.TrimSuffix(path, "reactions")+"interactions", nil, mc)["reactions"].([]any)
	if len(rows) != len(communicationReactionEmoji)+1 || fmt.Sprint(rows[len(rows)-1]) != "map[count:1 emoji:👏 reacted:true]" {
		t.Fatal("reactions of one message", rows)
	}
	// A message has a limit of different emoji, not of people.
	for i := 1; i < maxMessageEmoji; i++ {
		react(path, string(rune(0x1F300+i)), mc, 200)
	}
	react(path, "🚀", c, 422)
	react(path, "👏", c, 200)
}

// Web and phone read the same rule from shared/communication/reactions.ts.
func TestMobileChatReactionRuleMatchesSharedRule(t *testing.T) {
	raw, e := os.ReadFile("../../shared/communication/reactions.ts")
	if e != nil {
		t.Fatal(e)
	}
	for name, want := range map[string]string{"SKIN": reactionSkin, "PICTURE": reactionPicture, "OLD_PICTURE": reactionOldPicture, "SIGN": reactionSign, "JOINED": reactionJoined} {
		found := regexp.MustCompile(`const ` + name + ` =\s+"([^"]*)"`).FindSubmatch(raw)
		if found == nil {
			t.Fatal(name, "not found")
		}
		if got := strings.ReplaceAll(string(found[1]), `\\u{`, `\x{`); got != want {
			t.Errorf("%s drifted\nshared: %s\ngo:     %s", name, got, want)
		}
	}
}

// M7-T03.4
func TestMobileChatDocumentAndVoiceFacts(t *testing.T) {
	f := newForwardFixture(t)
	documents := f.secret["documents"].([]any)
	if len(documents) != 1 || documents[0].(map[string]any)["fileName"] != "plan.txt" || documents[0].(map[string]any)["kind"] != "text" || documents[0].(map[string]any)["size"] != float64(len("private attachment")) {
		t.Fatal("document of a sent message", documents)
	}
	row := mobileChatRow(t, f.s, f.aliceC, f.cid, f.source, f.secret["id"].(string))
	if fmt.Sprint(row["documents"]) != fmt.Sprint(documents) || row["images"] != nil || row["recordings"] != nil {
		t.Fatal("document in the list", row)
	}

	voice := []byte("RIFF\x24\x00\x00\x00WAVEfmt voice")
	send := func(key string, durationMs int) map[string]any {
		t.Helper()
		id, st := mobileChatUpload(t, f.s, f.bobC, f.cid, f.source, "Voice note.wav", voice, durationMs)
		if st != 200 {
			t.Fatal("voice note refused", st)
		}
		m := financeOK(t, f.s, "POST", f.root()+"/conversations/"+f.source+"/messages", map[string]any{"clientMessageId": key, "body": "Voice note.wav", "mediaIds": []string{id}}, f.bobC)["message"].(map[string]any)
		return mobileChatRow(t, f.s, f.aliceC, f.cid, f.source, m["id"].(string))["recordings"].([]any)[0].(map[string]any)
	}
	if v := send("voice", 42500); v["durationMs"] != float64(42500) || v["kind"] != "audio" {
		t.Fatal("length of a voice note", v)
	}
	// An older client sends no length.
	if _, found := send("voice-old", 0)["durationMs"]; found {
		t.Fatal("an unknown length was sent")
	}
	for _, length := range []int{-1, maxMediaDurationMs + 1} {
		if st, _, _ := req(t, f.s, "POST", f.root()+"/conversations/"+f.source+"/media", map[string]any{"fileName": "a.wav", "size": 1, "sha256": strings.Repeat("0", 64), "durationMs": length}, f.bobC); st != 422 {
			t.Fatal("length", length, st)
		}
	}
}

// M7-T03.5: last seen and online go to everyone in the company, also when an
// old client asked to hide them, and to nobody outside.
func TestMobileChatLastSeenIsForTheWholeCompanyOnly(t *testing.T) {
	f := realtimeFixture(t, presenceOptions)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	other := financeOK(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b-last-seen", "timezone": "UTC", "color": "#6366F1"}, f.oc.c)["id"].(string)
	addPerson(t, f.s, f.oc.c, other, "eve-last-seen@example.com", "member")
	addPerson(t, f.s, f.oc.c, f.cid, "viewer-last-seen@example.com", "viewer")
	financeOK(t, f.s, "PATCH", "/api/companies/"+f.cid+"/connect/v2/presence/preference", map[string]any{"shareLastSeen": false}, f.mc2.c)

	watch := func(cid string, c *http.Cookie) *v2Client {
		t.Helper()
		w := mustDialV2(t, ctx, f.server, cid, c)
		w.send(map[string]any{"type": "presence_subscribe", "users": []string{f.uid2}})
		w.waitSnapshot(0, 3*time.Second)
		return w
	}
	inside := []*v2Client{watch(f.cid, f.oc.c), watch(f.cid, f.mc.c), watch(f.cid, login(t, f.s, "viewer-last-seen@example.com"))}
	outside := watch(other, login(t, f.s, "eve-last-seen@example.com"))

	device := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	for _, w := range inside {
		w.waitPresence(f.uid2, presenceOnline, 3*time.Second)
	}
	device.ws.Close(websocket.StatusNormalClosure, "")
	for _, w := range inside {
		if entry := w.waitPresence(f.uid2, presenceOffline, 3*time.Second); entry["lastSeenAt"] == nil {
			t.Fatal("a person of the company does not get last seen", entry)
		}
	}
	for _, raw := range outside.raw() {
		if strings.Contains(raw, f.uid2) {
			t.Fatal("another company learned of the person", raw)
		}
	}
}

// ---- M7-T03.6: forward files ----

func (f *forwardFixture) forwardFiles(c *http.Cookie, dest, key, message string) (int, map[string]any) {
	st, b, _ := req(f.t, f.s, "POST", f.root()+"/conversations/"+dest+"/forwards", map[string]any{"clientMessageId": key, "sourceConversationId": f.source, "sourceMessageId": message, "includeFiles": true}, c)
	return st, b
}

// destFiles counts the files of the destination that are not purged.
func (f *forwardFixture) destFiles() int64 {
	f.t.Helper()
	var n int64
	if e := f.s.db.Model(&CommunicationMedia{}).Where("conversation_id=? AND state<>?", f.dest, "purged").Count(&n).Error; e != nil {
		f.t.Fatal(e)
	}
	return n
}

func TestMobileChatForwardCopiesFiles(t *testing.T) {
	f := newForwardFixture(t)
	secret := f.secret["id"].(string)
	original := f.secret["mediaIds"].([]any)[0].(string)
	preview := f.root() + "/conversations/" + f.dest + "/forwards/preview?sourceConversationId=" + f.source + "&sourceMessageId=" + secret
	if financeOK(t, f.s, "GET", preview, nil, f.aliceC)["omittedAttachments"] != float64(1) || financeOK(t, f.s, "GET", preview+"&includeFiles=true", nil, f.aliceC)["omittedAttachments"] != float64(0) {
		t.Fatal("preview counts the files wrongly")
	}
	st, b := f.forwardFiles(f.aliceC, f.dest, "files", secret)
	if st != 200 {
		t.Fatal(st, b)
	}
	message := b["message"].(map[string]any)
	file := message["documents"].([]any)[0].(map[string]any)
	if file["id"] == original || file["fileName"] != "plan.txt" || message["body"] != f.secret["body"] {
		t.Fatal("the copy", message)
	}
	if ref := message["forwardedFrom"].(map[string]any); ref["omittedAttachments"] != nil {
		t.Fatal("a copied file counts as left out", ref)
	}
	download := func(room, id string, want int) {
		t.Helper()
		st, _, w := req(t, f.s, "GET", f.root()+"/conversations/"+room+"/media/"+id+"/download", nil, f.carolC)
		if st != want || st == 200 && w.Body.String() != "private attachment" {
			t.Fatalf("Carol's download %d, want %d", st, want)
		}
	}
	// Carol opens the copy; the original stays closed to her in both chats.
	download(f.dest, file["id"].(string), 200)
	download(f.source, original, 404)
	download(f.dest, original, 404)
	// The same request again: the same message and no second copy.
	st, again := f.forwardFiles(f.aliceC, f.dest, "files", secret)
	if st != 200 || again["message"].(map[string]any)["id"] != message["id"] || f.destFiles() != 1 {
		t.Fatal("retry", st, again, f.destFiles())
	}
	// The same key for a forward without files is another request.
	if st, _, _ := f.forward(f.aliceC, f.dest, "files", f.source, secret); st != 409 {
		t.Fatal("reused key", st)
	}
	// The copy lives on when the original is removed.
	financeOK(t, f.s, "PATCH", f.root()+"/conversations/"+f.source+"/messages/"+secret, map[string]any{"expectedRevision": 1, "removed": true}, f.bobC)
	download(f.dest, file["id"].(string), 200)
	if st, _ := f.forwardFiles(f.aliceC, f.dest, "after", secret); st != 404 {
		t.Fatal("a removed message was forwarded", st)
	}
}

func TestMobileChatForwardTwiceAtTheSameTime(t *testing.T) {
	f := newForwardFixture(t)
	ids, codes := make([]any, 2), make([]int, 2)
	var wait sync.WaitGroup
	for i := range ids {
		wait.Add(1)
		go func() {
			defer wait.Done()
			st, b := f.forwardFiles(f.aliceC, f.dest, "double", f.secret["id"].(string))
			codes[i] = st
			if m, ok := b["message"].(map[string]any); ok {
				ids[i] = m["id"]
			}
		}()
	}
	wait.Wait()
	if codes[0] != 200 || codes[1] != 200 || ids[0] != ids[1] || f.destFiles() != 1 {
		t.Fatal("two forwards", codes, ids, f.destFiles())
	}
}

func TestMobileChatForwardFilesRights(t *testing.T) {
	f := newForwardFixture(t)
	secret := f.secret["id"].(string)
	if st, _ := f.forwardFiles(f.carolC, f.dest, "carol", secret); st != 404 {
		t.Fatal("a person outside the source chat", st)
	}
	if st, _ := f.forwardFiles(f.bobC, f.dest, "bob", secret); st != 404 {
		t.Fatal("a person outside the new chat", st)
	}
	other := financeOK(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b-forward", "timezone": "UTC", "color": "#6366F1"}, f.founderC)["id"].(string)
	foreign := newConversation(t, f.s, f.founderC, other, []string{f.founder}, "group")
	if st, _, _ := req(t, f.s, "POST", "/api/companies/"+other+"/conversations/"+foreign+"/forwards", map[string]any{"clientMessageId": "x", "sourceConversationId": f.source, "sourceMessageId": secret, "includeFiles": true}, f.founderC); st != 404 {
		t.Fatal("into another company", st)
	}
	f.setForwarding(f.source, "deny")
	if st, b := f.forwardFiles(f.aliceC, f.dest, "deny", secret); st != 403 || errorCode(b) != "forwarding_not_allowed" {
		t.Fatal("not allowed by the owner", st, b)
	}
	if n := f.destFiles(); n != 0 {
		t.Fatal("a refused forward left files", n)
	}
}

type mobileChatScanner struct{ err error }

func (s mobileChatScanner) Scan(context.Context, io.Reader) error { return s.err }

func TestMobileChatForwardedFileIsScannedAgain(t *testing.T) {
	f := newForwardFixture(t)
	secret := f.secret["id"].(string)
	for _, c := range []struct {
		err  error
		want int
	}{{ErrMediaScanRejected, 422}, {errors.New("scanner is off"), 503}} {
		f.s.opts.MediaScanner = mobileChatScanner{c.err}
		if st, b := f.forwardFiles(f.aliceC, f.dest, "scan", secret); st != c.want {
			t.Fatal(st, b)
		}
		var posted int64
		f.s.db.Model(&Message{}).Where("conversation_id=?", f.dest).Count(&posted)
		if posted != 0 || f.destFiles() != 0 {
			t.Fatal("something stayed behind", posted, f.destFiles())
		}
	}
	// The same key works once the scanner is back.
	f.s.opts.MediaScanner = cleanTestScanner{}
	if st, b := f.forwardFiles(f.aliceC, f.dest, "scan", secret); st != 200 {
		t.Fatal(st, b)
	}
}

// ---- M7-T03.7: Excel and Word ----

func officeTestFile(t *testing.T, mainType string, parts ...string) []byte {
	t.Helper()
	var out bytes.Buffer
	z := zip.NewWriter(&out)
	for _, name := range append(parts, "[Content_Types].xml") {
		w, e := z.Create(name)
		if e != nil {
			t.Fatal(e)
		}
		if _, e := io.WriteString(w, `<Types><Override PartName="/main.xml" ContentType="`+mainType+`"/></Types>`); e != nil {
			t.Fatal(e)
		}
	}
	if e := z.Close(); e != nil {
		t.Fatal(e)
	}
	return out.Bytes()
}

func TestMobileChatOfficeFiles(t *testing.T) {
	excel, word := officeKinds[".xlsx"], officeKinds[".docx"]
	sheet, letter := officeTestFile(t, excel.main, "xl/workbook.xml"), officeTestFile(t, word.main, "word/document.xml")
	program := append([]byte("MZ\x90\x00"), bytes.Repeat([]byte{0}, 600)...)
	for name, c := range map[string]struct {
		file    string
		content []byte
	}{
		"program":               {"plan.xlsx", program},
		"program with a sheet":  {"plan.xlsx", append(program, sheet...)},
		"other archive":         {"plan.xlsx", officeTestFile(t, "text/plain", "readme.txt")},
		"Word named as Excel":   {"plan.xlsx", letter},
		"Excel named as Word":   {"plan.docx", sheet},
		"macros":                {"plan.xlsx", officeTestFile(t, excel.main, "xl/workbook.xml", "xl/vbaProject.bin")},
		"macro type":            {"plan.xlsx", officeTestFile(t, "application/vnd.ms-excel.sheet.macroEnabled.main+xml", "xl/workbook.xml")},
		"cut off":               {"plan.xlsx", sheet[:len(sheet)/2]},
		"macro file by its end": {"plan.xlsm", sheet},
	} {
		if _, e := officeType(c.file, c.content); e == nil {
			t.Errorf("%s accepted", name)
		}
	}

	f := newForwardFixture(t)
	if _, st := mobileChatUpload(t, f.s, f.bobC, f.cid, f.source, "plan.xlsx", program, 0); st != 422 {
		t.Fatal("a renamed program was accepted", st)
	}
	for kind, c := range map[string]struct {
		file    string
		content []byte
	}{"excel": {"Quantities.XLSX", sheet}, "word": {"Letter.docx", letter}} {
		id, st := mobileChatUpload(t, f.s, f.bobC, f.cid, f.source, c.file, c.content, 0)
		if st != 200 {
			t.Fatal(kind, "refused", st)
		}
		m := financeOK(t, f.s, "POST", f.root()+"/conversations/"+f.source+"/messages", map[string]any{"clientMessageId": kind, "body": c.file, "mediaIds": []string{id}}, f.bobC)["message"].(map[string]any)
		file := mobileChatRow(t, f.s, f.aliceC, f.cid, f.source, m["id"].(string))["documents"].([]any)[0].(map[string]any)
		if file["kind"] != kind || file["fileName"] != c.file || file["size"] != float64(len(c.content)) {
			t.Fatal("facts of the file", file)
		}
		st, _, w := req(t, f.s, "GET", f.root()+"/conversations/"+f.source+"/media/"+id+"/download", nil, f.aliceC)
		if st != 200 || !bytes.Equal(w.Body.Bytes(), c.content) || w.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Fatal("download", st)
		}
		if st, b := f.forwardFiles(f.aliceC, f.dest, "forward-"+kind, m["id"].(string)); st != 200 {
			t.Fatal("forward", kind, st, b)
		}
	}
	// Receipts and task files keep their own list.
	if _, e := uploadType("plan.xlsx", sheet); e == nil {
		t.Fatal("the list of task files and receipts changed")
	}
}
