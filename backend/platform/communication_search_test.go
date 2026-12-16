package platform

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"

	"schach.local/workspace/backend/migrations"
)

// Connect 2.0 T023: search and discovery.

func searchV2(t *testing.T, s *Server, c *http.Cookie, cid, kind string, params url.Values) (int, map[string]any) {
	t.Helper()
	st, b, _ := req(t, s, "GET", "/api/companies/"+cid+"/connect/v2/search/"+kind+"?"+params.Encode(), nil, c)
	return st, b
}

func searchHitIDs(t *testing.T, b map[string]any, field string) []string {
	t.Helper()
	out := []string{}
	rows, _ := b[field].([]any)
	for _, raw := range rows {
		out = append(out, raw.(map[string]any)["id"].(string))
	}
	return out
}

func setRoomMember(t *testing.T, s *Server, c *http.Cookie, cid, id, uid string, active bool) {
	t.Helper()
	financeOK(t, s, "POST", "/api/companies/"+cid+"/conversations/"+id+"/members", map[string]any{"expectedVersion": roomVersion(t, s, cid, id), "userId": uid, "role": "member", "active": active}, c)
}

func sameIDs(a, b []string) bool {
	x, y := append([]string{}, a...), append([]string{}, b...)
	sort.Strings(x)
	sort.Strings(y)
	return strings.Join(x, ",") == strings.Join(y, ",")
}

func TestSearchTokensFollowPlainTextWords(t *testing.T) {
	cases := []struct{ format, body, want string }{
		{"", "Quarterly Budget, v2!", "quarterly budget v2"},
		{"", "snake_case e-mail don't", "snake case e mail don t"},
		{richTextFormat, "**Bold** _it_ ~~gone~~ `x = 1`", "bold it gone x 1"},
		{richTextFormat, "[Release notes](https://example.com/notes) @Ana", "release notes https example com notes ana"},
		{richTextFormat, "```go\nfmt.Println(zephyr)\n```\nafter", "fmt println zephyr after"},
		{richTextFormat, "```\nunclosed fence keeps content", "unclosed fence keeps content"},
		{"", "```go\nplain keeps fences", "go plain keeps fences"},
		{"", "ab‎cd ‮evil‬", "abcd evil"},
		{"", "Über straße 東京 ١٢٣", "über straße 東京 ١٢٣"},
		{richTextFormat, "> quoted\n- item\n1. first", "quoted item 1 first"},
	}
	for _, c := range cases {
		if got := messageSearchText(c.format, c.body, false); got != c.want {
			t.Errorf("messageSearchText(%q, %q) = %q, want %q", c.format, c.body, got, c.want)
		}
	}
	if got := messageSearchText("", "anything", true); got != "" {
		t.Errorf("a removed message must index nothing, got %q", got)
	}
	long := strings.Repeat("a", searchMaxTermRunes+20)
	if got := searchTokens(long); len(got) != 1 || len([]rune(got[0])) != searchMaxTermRunes {
		t.Errorf("long words are bounded: %v", got)
	}
}

// The words the server indexes equal the words of the shared
// messagePlainText for every T021 corpus case. The golden file is written by
// the shared client suite (search.cases.ts), which checks it against the
// TypeScript parser, so both sides agree with one source.
func TestSearchTokensMatchSharedPlainText(t *testing.T) {
	dir := filepath.Join("..", "..", "shared", "communication")
	var corpus struct {
		Cases []struct {
			Name   string          `json:"name"`
			Format string          `json:"format"`
			Body   string          `json:"body"`
			Prefix string          `json:"prefix"`
			Repeat json.RawMessage `json:"repeat"`
		} `json:"cases"`
	}
	var golden struct {
		Words map[string]string `json:"words"`
	}
	for name, into := range map[string]any{"richText.corpus.json": &corpus, "search.golden.json": &golden} {
		raw, e := os.ReadFile(filepath.Join(dir, name))
		if e != nil {
			t.Fatalf("read %s: %v", name, e)
		}
		if e := json.Unmarshal(raw, into); e != nil {
			t.Fatalf("parse %s: %v", name, e)
		}
	}
	checked := 0
	for _, c := range corpus.Cases {
		if c.Prefix != "" || len(c.Repeat) > 0 {
			continue
		}
		want, ok := golden.Words[c.Name]
		if !ok {
			t.Errorf("%s: missing from search.golden.json (regenerate it from the shared suite)", c.Name)
			continue
		}
		checked++
		if got := messageSearchText(c.Format, c.Body, false); got != want {
			t.Errorf("%s: server words %q, shared plain-text words %q", c.Name, got, want)
		}
	}
	if checked < 50 || checked != len(golden.Words) {
		t.Fatalf("checked %d corpus cases, golden has %d", checked, len(golden.Words))
	}
}

type searchFixture struct {
	s                       *Server
	ownerC, memberC, otherC *http.Cookie
	cid, owner, member, oth string
	group, public, hidden   string
	dm                      string
}

// newSearchFixture: owner and member share a private group, a public channel
// and a DM; a private room holds only the owner and "other"; a second
// company holds the same word.
func newSearchFixture(t *testing.T) *searchFixture {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	f := &searchFixture{s: s, ownerC: c, memberC: mc, cid: cid, owner: owner, member: uid}
	f.oth = addPerson(t, s, c, cid, "other@example.com", "member")
	f.otherC = login(t, s, "other@example.com")
	f.group = newConversation(t, s, c, cid, []string{owner, uid}, "group")
	f.public = createRoom(t, s, c, cid, map[string]any{"title": "Launch room", "kind": "channel", "public": true, "topic": "Rocket launch planning", "participantIds": []string{owner}})
	f.hidden = createRoom(t, s, c, cid, map[string]any{"title": "Board secrets", "kind": "channel", "participantIds": []string{owner, f.oth}})
	f.dm = createRoom(t, s, c, cid, map[string]any{"title": "Direct message", "kind": "dm", "participantIds": []string{owner, uid}})
	return f
}

func TestSearchMessagesReturnOnlyVisibleCurrentText(t *testing.T) {
	f := newSearchFixture(t)
	s := f.s
	inGroup := sendMessage(t, s, f.ownerC, f.cid, f.group, "g1", "zephyr in the group")["id"].(string)
	inPublic := sendMessage(t, s, f.ownerC, f.cid, f.public, "p1", "zephyr announced publicly")["id"].(string)
	inHidden := sendMessage(t, s, f.ownerC, f.cid, f.hidden, "h1", "zephyr board secret")["id"].(string)
	inDM := sendMessage(t, s, f.memberC, f.cid, f.dm, "d1", "zephyr between us")["id"].(string)
	// The same word in another company.
	st, other, _ := req(t, s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)
	if st != 200 {
		t.Fatal(st)
	}
	otherCID := other["id"].(string)
	otherRoom := newConversation(t, s, f.ownerC, otherCID, []string{f.owner}, "group")
	sendMessage(t, s, f.ownerC, otherCID, otherRoom, "x1", "zephyr elsewhere")

	q := url.Values{"q": {"Zephyr"}}
	st, b := searchV2(t, s, f.memberC, f.cid, "messages", q)
	if st != 200 || !sameIDs(searchHitIDs(t, b, "results"), []string{inGroup, inPublic, inDM}) {
		t.Fatalf("member search %d %v", st, b)
	}
	if _, has := b["total"]; has {
		t.Fatal("search must not report totals")
	}
	if b["nextCursor"] != nil {
		t.Fatal("a complete page must not offer a cursor")
	}
	// Rooms carry only visible rooms; the public channel is not joined.
	for _, raw := range b["rooms"].([]any) {
		room := raw.(map[string]any)
		if room["id"] == f.hidden {
			t.Fatal("hidden room described")
		}
		if room["id"] == f.public && room["joined"] != false {
			t.Fatalf("public channel joined flag %v", room)
		}
	}
	// The owner (company owner, member of everything here) sees all four.
	st, b = searchV2(t, s, f.ownerC, f.cid, "messages", q)
	if st != 200 || !sameIDs(searchHitIDs(t, b, "results"), []string{inGroup, inPublic, inHidden, inDM}) {
		t.Fatalf("owner search %d %v", st, b)
	}
	// "other" sees the hidden room and the public channel only.
	st, b = searchV2(t, s, f.otherC, f.cid, "messages", q)
	if st != 200 || !sameIDs(searchHitIDs(t, b, "results"), []string{inPublic, inHidden}) {
		t.Fatalf("other search %d %v", st, b)
	}
	// Cross tenant: the member has no membership in company B.
	if st, _ := searchV2(t, s, f.memberC, otherCID, "messages", q); st != 404 {
		t.Fatalf("cross-tenant search %d", st)
	}
	// The legacy endpoint keeps its shape and the same visibility.
	st, legacy, _ := req(t, s, "GET", "/api/companies/"+f.cid+"/communication/search?q=zephyr", nil, f.memberC)
	if st != 200 || !sameIDs(searchHitIDs(t, legacy, "messages"), []string{inGroup, inPublic, inDM}) {
		t.Fatalf("legacy search %d %v", st, legacy)
	}
	if st, legacy, _ = req(t, s, "GET", "/api/companies/"+f.cid+"/communication/search?q=%2A%2A", nil, f.memberC); st != 200 || len(legacy["messages"].([]any)) != 0 {
		t.Fatalf("punctuation-only legacy search %d %v", st, legacy)
	}

	// Edit: the old text is no longer found, the new text is.
	path := "/api/companies/" + f.cid + "/conversations/" + f.group + "/messages/" + inGroup
	financeOK(t, s, "PATCH", path, map[string]any{"expectedRevision": 1, "body": "renamed to aurora"}, f.ownerC)
	st, b = searchV2(t, s, f.memberC, f.cid, "messages", q)
	if st != 200 || sameIDs(searchHitIDs(t, b, "results"), []string{inGroup, inPublic, inDM}) || strings.Contains(string(mustJSON(b)), "zephyr in the group") {
		t.Fatalf("stale hit after edit %v", b)
	}
	st, b = searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"aurora"}})
	if st != 200 || !sameIDs(searchHitIDs(t, b, "results"), []string{inGroup}) {
		t.Fatalf("edited text not found %v", b)
	}
	hit := b["results"].([]any)[0].(map[string]any)
	if hit["body"] != "renamed to aurora" || hit["revision"] != float64(2) {
		t.Fatalf("hit must carry the current revision %v", hit)
	}
	// Delete: the tombstone is never found.
	financeOK(t, s, "PATCH", path, map[string]any{"expectedRevision": 2, "removed": true}, f.ownerC)
	st, b = searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"aurora"}})
	if st != 200 || len(searchHitIDs(t, b, "results")) != 0 {
		t.Fatalf("tombstone found %v", b)
	}
	// Retention purge unindexes too.
	if e := s.db.Model(&Message{}).Where("id = ?", inDM).Update("created_at", "2001-01-01T00:00:00Z").Error; e != nil {
		t.Fatal(e)
	}
	s.opts.MessageRetentionDays = 30
	if _, e := s.RunMessageRetention(t.Context()); e != nil {
		t.Fatal(e)
	}
	var row struct{ SearchText *string }
	if e := s.db.Table("messages").Select("search_text").Where("id = ?", inDM).Scan(&row).Error; e != nil || row.SearchText == nil || *row.SearchText != "" {
		t.Fatalf("purged message keeps indexed text %v %v", row.SearchText, e)
	}
	st, b = searchV2(t, s, f.memberC, f.cid, "messages", q)
	if st != 200 || !sameIDs(searchHitIDs(t, b, "results"), []string{inPublic}) {
		t.Fatalf("after purge %v", b)
	}
}

func TestSearchMessagesRespectHistoryFloorAndRemoval(t *testing.T) {
	f := newSearchFixture(t)
	s := f.s
	before := sendMessage(t, s, f.ownerC, f.cid, f.group, "before", "nebula before leaving")["id"].(string)
	setRoomMember(t, s, f.ownerC, f.cid, f.group, f.member, false)
	sendMessage(t, s, f.ownerC, f.cid, f.group, "during", "nebula while away")
	// Removed: nothing from the room, including through a room filter.
	st, b := searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"nebula"}})
	if st != 200 || len(searchHitIDs(t, b, "results")) != 0 {
		t.Fatalf("removed member finds %v", b)
	}
	if st, _ = searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"nebula"}, "room": {f.group}}); st != 404 {
		t.Fatalf("room filter on a room the caller left: %d", st)
	}
	// Re-added: a new history floor; earlier messages stay hidden.
	setRoomMember(t, s, f.ownerC, f.cid, f.group, f.member, true)
	after := sendMessage(t, s, f.ownerC, f.cid, f.group, "after", "nebula after rejoin")["id"].(string)
	st, b = searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"nebula"}})
	if st != 200 || !sameIDs(searchHitIDs(t, b, "results"), []string{after}) {
		t.Fatalf("rejoined member results %v (before=%s)", b, before)
	}
	// A hidden room as a filter answers 404 like any room read; a foreign
	// or unknown room id gives the same answer.
	for _, room := range []string{f.hidden, "conv_unknown"} {
		if st, _ := searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"nebula"}, "room": {room}}); st != 404 {
			t.Fatalf("room filter %s: %d", room, st)
		}
	}
}

func TestSearchMessageFilters(t *testing.T) {
	f := newSearchFixture(t)
	s := f.s
	mine := sendMessage(t, s, f.memberC, f.cid, f.group, "m1", "orbit report from member")["id"].(string)
	theirs := sendMessage(t, s, f.ownerC, f.cid, f.group, "o1", "orbit report from owner")["id"].(string)
	public := sendMessage(t, s, f.ownerC, f.cid, f.public, "o2", "orbit report in public")["id"].(string)
	if e := s.db.Create(&CommunicationMedia{ID: "media_1", CompanyID: f.cid, ConversationID: f.group, UserID: f.owner, MessageID: theirs, HistorySequence: 1, FileName: "a.png", Size: 4, SHA256: strings.Repeat("0", 64), MimeType: "image/png", State: "clean", CreatedAt: nowString(), ExpiresAt: time.Now().UTC().Add(time.Hour).Format(time.RFC3339Nano)}).Error; e != nil {
		t.Fatal(e)
	}
	if e := s.db.Model(&Message{}).Where("id = ?", theirs).Update("media_ids", `["media_1"]`).Error; e != nil {
		t.Fatal(e)
	}
	if e := s.db.Model(&Message{}).Where("id = ?", public).Update("created_at", "2026-01-15T10:00:00.5Z").Error; e != nil {
		t.Fatal(e)
	}
	check := func(name string, params url.Values, want ...string) {
		t.Helper()
		st, b := searchV2(t, s, f.memberC, f.cid, "messages", params)
		if st != 200 || !sameIDs(searchHitIDs(t, b, "results"), want) {
			t.Errorf("%s: %d %v, want %v", name, st, searchHitIDs(t, b, "results"), want)
		}
	}
	check("sender", url.Values{"q": {"orbit"}, "sender": {f.member}}, mine)
	check("sender without words", url.Values{"sender": {f.owner}}, theirs, public)
	check("room", url.Values{"q": {"orbit"}, "room": {f.public}}, public)
	check("has file", url.Values{"hasFile": {"true"}}, theirs)
	check("date range (days)", url.Values{"q": {"orbit"}, "from": {"2026-01-15"}, "to": {"2026-01-15"}}, public)
	check("from instant", url.Values{"q": {"orbit"}, "from": {"2026-01-16T00:00:00+01:00"}}, mine, theirs)
	check("to instant", url.Values{"q": {"orbit"}, "to": {"2026-01-16T00:00:00Z"}}, public)
	check("prefix words", url.Values{"q": {"orb rep"}}, mine, theirs, public)
	check("every word", url.Values{"q": {"orbit owner"}}, theirs)
	for _, bad := range []url.Values{
		{},
		{"q": {"!!!"}},
		{"q": {strings.Repeat("x", 201)}},
		{"q": {"a b c d e f g h i"}},
		{"q": {"orbit"}, "from": {"yesterday"}},
		{"q": {"orbit"}, "from": {"2026-02-01"}, "to": {"2026-01-01"}},
		{"q": {"orbit"}, "hasFile": {"maybe"}},
		{"q": {"orbit"}, "limit": {"51"}},
		{"q": {"orbit"}, "cursor": {"not-a-cursor"}},
	} {
		if st, _ := searchV2(t, s, f.memberC, f.cid, "messages", bad); st != 422 {
			t.Errorf("invalid query %v: %d, want 422", bad, st)
		}
	}
}

func TestSearchPaginationIsStableAndCursorsAreBound(t *testing.T) {
	f := newSearchFixture(t)
	s := f.s
	sent := []string{}
	for i := 0; i < 25; i++ {
		sent = append(sent, sendMessage(t, s, f.ownerC, f.cid, f.group, "page-"+string(rune('a'+i)), "comet number")["id"].(string))
	}
	// Give several rows the same timestamp: the id breaks the tie.
	if e := s.db.Model(&Message{}).Where("id IN ?", sent[5:12]).Update("created_at", "2026-06-01T00:00:00Z").Error; e != nil {
		t.Fatal(e)
	}
	q := url.Values{"q": {"comet"}, "limit": {"10"}}
	seen := []string{}
	cursor := ""
	pages := 0
	var first string
	for {
		params := url.Values{"q": q["q"], "limit": q["limit"]}
		if cursor != "" {
			params.Set("cursor", cursor)
		}
		st, b := searchV2(t, s, f.memberC, f.cid, "messages", params)
		if st != 200 {
			t.Fatalf("page %d: %d %v", pages, st, b)
		}
		seen = append(seen, searchHitIDs(t, b, "results")...)
		pages++
		next, _ := b["nextCursor"].(string)
		if pages == 1 {
			first = next
		}
		if next == "" {
			break
		}
		cursor = next
	}
	if pages != 3 || len(seen) != 25 || !sameIDs(seen, sent) {
		t.Fatalf("pages %d, %d results, want 3 pages and every message once", pages, len(seen))
	}
	// A cursor carries no query text, totals or other people's data.
	payload, _ := base64.RawURLEncoding.DecodeString(strings.Split(first, ".")[1])
	if strings.Contains(string(payload), "comet") {
		t.Fatalf("cursor reveals the query: %s", payload)
	}
	reason := func(c *http.Cookie, cid string, params url.Values) (int, any) {
		st, b := searchV2(t, s, c, cid, "messages", params)
		if e, ok := b["error"].(map[string]any); ok {
			return st, e["reason"]
		}
		return st, nil
	}
	with := func(extra url.Values) url.Values {
		p := url.Values{"q": {"comet"}, "limit": {"10"}, "cursor": {first}}
		for k, v := range extra {
			p[k] = v
		}
		return p
	}
	// Another user replaying the cursor.
	if st, r := reason(f.ownerC, f.cid, with(nil)); st != 409 || r != replayCursorScope {
		t.Fatalf("other user's cursor %d %v", st, r)
	}
	// Other filters or words.
	if st, r := reason(f.memberC, f.cid, with(url.Values{"q": {"comet number"}})); st != 409 || r != replayCursorScope {
		t.Fatalf("changed query %d %v", st, r)
	}
	if st, r := reason(f.memberC, f.cid, with(url.Values{"room": {f.group}})); st != 409 || r != replayCursorScope {
		t.Fatalf("changed filter %d %v", st, r)
	}
	// Another kind of search.
	if st, b := searchV2(t, s, f.memberC, f.cid, "rooms", url.Values{"cursor": {first}}); st != 409 {
		t.Fatalf("message cursor on room search %d %v", st, b)
	}
	// Tampered.
	parts := strings.Split(first, ".")
	forged := strings.Replace(string(payload), f.member, f.owner, 1)
	tampered := parts[0] + "." + base64.RawURLEncoding.EncodeToString([]byte(forged)) + "." + parts[2]
	if st, r := reason(f.ownerC, f.cid, with(url.Values{"cursor": {tampered}})); st != 409 || r != replayCursorInvalid {
		t.Fatalf("tampered cursor %d %v", st, r)
	}
	// Another session of the same user.
	again := login(t, s, "member@example.com")
	if st, r := reason(again, f.cid, with(nil)); st != 409 || r != replayCursorSession {
		t.Fatalf("other session %d %v", st, r)
	}
	// A company access change.
	if e := s.db.Model(&Membership{}).Where("company_id = ? AND user_id = ?", f.cid, f.member).Update("access_epoch", 7).Error; e != nil {
		t.Fatal(e)
	}
	if st, r := reason(f.memberC, f.cid, with(nil)); st != 409 || r != replayAccessChanged {
		t.Fatalf("access epoch %d %v", st, r)
	}
}

func TestSearchCursorExpiresAndDoesNotOutliveAccess(t *testing.T) {
	f := newSearchFixture(t)
	s := f.s
	for i := 0; i < 3; i++ {
		sendMessage(t, s, f.ownerC, f.cid, f.group, "x"+string(rune('a'+i)), "quasar")
	}
	st, b := searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"quasar"}, "limit": {"1"}})
	cursor, _ := b["nextCursor"].(string)
	if st != 200 || cursor == "" {
		t.Fatalf("first page %d %v", st, b)
	}
	// Removed from the room after the first page: the cursor is still well
	// formed, but the next page shows nothing from the room.
	setRoomMember(t, s, f.ownerC, f.cid, f.group, f.member, false)
	st, b = searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"quasar"}, "limit": {"1"}, "cursor": {cursor}})
	if st != 200 || len(searchHitIDs(t, b, "results")) != 0 || b["nextCursor"] != nil {
		t.Fatalf("cursor outlived room access %d %v", st, b)
	}
	// Expiry.
	a := &conversationScope{CompanyID: f.cid, UserID: f.member, sessionHash: "h"}
	claims := searchCursorClaims{Version: searchCursorVersion, Company: f.cid, User: f.member, Session: s.sessionTag("h"), Kind: "messages", Query: s.searchQueryTag("q"), Key: "k", ID: "i", Issued: time.Now().Add(-2 * searchCursorTTL).Unix()}
	raw, _ := json.Marshal(claims)
	payload := base64.RawURLEncoding.EncodeToString(raw)
	old := searchCursorPrefix + "." + payload + "." + s.searchMAC("cursor", searchCursorPrefix+"."+payload)
	if _, e := s.parseSearchCursor(a, old, "messages", "q"); e == nil || e.(*replayRejection).Reason != replayCursorExpired {
		t.Fatalf("expired cursor accepted: %v", e)
	}
}

func TestSearchRoomsDiscoversPublicAndMemberRoomsOnly(t *testing.T) {
	f := newSearchFixture(t)
	s := f.s
	archived := createRoom(t, s, f.ownerC, f.cid, map[string]any{"title": "Launch archive", "kind": "channel", "public": true, "participantIds": []string{f.owner}})
	financeOK(t, s, "PATCH", "/api/companies/"+f.cid+"/conversations/"+archived, map[string]any{"expectedVersion": roomVersion(t, s, f.cid, archived), "archived": true}, f.ownerC)
	st, b := searchV2(t, s, f.memberC, f.cid, "rooms", url.Values{"q": {"launch"}})
	if st != 200 || !sameIDs(searchHitIDs(t, b, "rooms"), []string{f.public}) {
		t.Fatalf("discovery %d %v", st, b)
	}
	if b["rooms"].([]any)[0].(map[string]any)["joined"] != false {
		t.Fatalf("not joined %v", b)
	}
	// The topic is searchable for a public channel.
	if st, b = searchV2(t, s, f.memberC, f.cid, "rooms", url.Values{"q": {"rocket"}}); st != 200 || !sameIDs(searchHitIDs(t, b, "rooms"), []string{f.public}) {
		t.Fatalf("topic search %v", b)
	}
	// A private room never appears to a non-member, by title or topic.
	if st, b = searchV2(t, s, f.memberC, f.cid, "rooms", url.Values{"q": {"board"}}); st != 200 || len(searchHitIDs(t, b, "rooms")) != 0 {
		t.Fatalf("private room discovered %v", b)
	}
	if st, b = searchV2(t, s, f.otherC, f.cid, "rooms", url.Values{"q": {"board"}}); st != 200 || !sameIDs(searchHitIDs(t, b, "rooms"), []string{f.hidden}) {
		t.Fatalf("member cannot find own private room %v", b)
	}
	// A DM is found by the other participant's name ("owner" is the
	// founder's display name? use the member's name from the owner's side).
	if st, b = searchV2(t, s, f.ownerC, f.cid, "rooms", url.Values{"q": {"member"}}); st != 200 || !strings.Contains(strings.Join(searchHitIDs(t, b, "rooms"), ","), f.dm) {
		t.Fatalf("dm by peer name %v", b)
	}
	// The owner sees the archived channel (member); others do not discover it.
	if st, b = searchV2(t, s, f.ownerC, f.cid, "rooms", url.Values{"q": {"launch"}}); st != 200 || !sameIDs(searchHitIDs(t, b, "rooms"), []string{f.public, archived}) {
		t.Fatalf("owner rooms %v", b)
	}
	// Browse (no words) pages through everything visible, in name order.
	all := []string{}
	cursor := ""
	for i := 0; i < 10; i++ {
		params := url.Values{"limit": {"2"}}
		if cursor != "" {
			params.Set("cursor", cursor)
		}
		st, b = searchV2(t, s, f.memberC, f.cid, "rooms", params)
		if st != 200 {
			t.Fatalf("browse %d %v", st, b)
		}
		all = append(all, searchHitIDs(t, b, "rooms")...)
		cursor, _ = b["nextCursor"].(string)
		if cursor == "" {
			break
		}
	}
	if !sameIDs(all, []string{f.group, f.public, f.dm}) {
		t.Fatalf("browse %v, want group, public and dm", all)
	}
	// Cross tenant.
	if st, _ = searchV2(t, s, f.memberC, "company_foreign", "rooms", url.Values{"q": {"launch"}}); st != 404 {
		t.Fatalf("cross-tenant rooms %d", st)
	}
}

func TestSearchPeopleListsActiveCompanyMembersOnly(t *testing.T) {
	f := newSearchFixture(t)
	s := f.s
	gone := addPerson(t, s, f.ownerC, f.cid, "gone@example.com", "member")
	financeOK(t, s, "PATCH", "/api/companies/"+f.cid+"/people/"+gone, map[string]any{"active": false}, f.ownerC)
	if e := s.db.Model(&User{}).Where("id = ?", gone).Update("name", "Member Gone").Error; e != nil {
		t.Fatal(e)
	}
	st, other, _ := req(t, s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)
	if st != 200 {
		t.Fatal(st)
	}
	stranger := addPerson(t, s, f.ownerC, other["id"].(string), "stranger@example.com", "member")
	if e := s.db.Model(&User{}).Where("id = ?", stranger).Update("name", "Member Stranger").Error; e != nil {
		t.Fatal(e)
	}
	st, b := searchV2(t, s, f.memberC, f.cid, "people", url.Values{"q": {"member"}})
	ids := searchHitIDs(t, b, "people")
	if st != 200 || !sameIDs(ids, []string{f.member, f.oth}) {
		t.Fatalf("people %d %v", st, b)
	}
	for _, raw := range b["people"].([]any) {
		for field := range raw.(map[string]any) {
			if !in(field, "id", "name", "title") {
				t.Fatalf("person carries %q", field)
			}
		}
	}
	// Paging by one.
	st, b = searchV2(t, s, f.memberC, f.cid, "people", url.Values{"q": {"member"}, "limit": {"1"}})
	cursor, _ := b["nextCursor"].(string)
	if st != 200 || cursor == "" || len(searchHitIDs(t, b, "people")) != 1 {
		t.Fatalf("first people page %v", b)
	}
	st, b2 := searchV2(t, s, f.memberC, f.cid, "people", url.Values{"q": {"member"}, "limit": {"1"}, "cursor": {cursor}})
	if st != 200 || b2["nextCursor"] != nil || !sameIDs(append(searchHitIDs(t, b, "people"), searchHitIDs(t, b2, "people")...), []string{f.member, f.oth}) {
		t.Fatalf("second people page %v", b2)
	}
}

func TestSearchRichTextIndexesWordsNotMarkup(t *testing.T) {
	f := newSearchFixture(t)
	s := f.s
	st, b, w := req(t, s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.group+"/messages", map[string]any{"clientMessageId": "rich", "body": "**Pulsar** deploy\n```yaml\nkey: value\n```", "format": richTextFormat}, f.ownerC)
	if st != 200 {
		t.Fatalf("rich send %d %s", st, w.Body.String())
	}
	id := b["message"].(map[string]any)["id"].(string)
	if st, b = searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"pulsar key"}}); st != 200 || !sameIDs(searchHitIDs(t, b, "results"), []string{id}) {
		t.Fatalf("rich words %v", b)
	}
	// The fence language is markup, not text.
	if st, b = searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"yaml"}}); st != 200 || len(searchHitIDs(t, b, "results")) != 0 {
		t.Fatalf("fence language indexed %v", b)
	}
}

// searchHit returns the result with this id.
func searchHit(t *testing.T, b map[string]any, id string) map[string]any {
	t.Helper()
	for _, raw := range asList(b["results"]) {
		if hit := raw.(map[string]any); hit["id"] == id {
			return hit
		}
	}
	t.Fatalf("no result %s in %v", id, b)
	return nil
}

// Results are the room's projection (T002.01): a reply names its parent only
// while the caller may read the parent.
func TestSearchResultsUseTheRoomProjectionForReplies(t *testing.T) {
	f := newSearchFixture(t)
	s := f.s
	setRoomMember(t, s, f.ownerC, f.cid, f.group, f.member, false)
	early := sendMessage(t, s, f.ownerC, f.cid, f.group, "early", "before the member came back")["id"].(string)
	setRoomMember(t, s, f.ownerC, f.cid, f.group, f.member, true)
	reply := func(key, parent, body string) string {
		st, b, w := req(t, s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.group+"/messages", map[string]any{"clientMessageId": key, "body": body, "replyToId": parent}, f.ownerC)
		if st != 200 {
			t.Fatalf("reply %d %s", st, w.Body.String())
		}
		return b["message"].(map[string]any)["id"].(string)
	}
	toEarly := reply("r1", early, "quasar answer to the early message")
	gone := sendMessage(t, s, f.ownerC, f.cid, f.group, "gone", "a parent that will be removed")["id"].(string)
	toGone := reply("r2", gone, "quasar answer to a removed message")
	financeOK(t, s, "PATCH", "/api/companies/"+f.cid+"/conversations/"+f.group+"/messages/"+gone, map[string]any{"expectedRevision": 1, "removed": true}, f.ownerC)
	kept := sendMessage(t, s, f.ownerC, f.cid, f.group, "kept", "a visible parent")["id"].(string)
	toKept := reply("r3", kept, "quasar answer to a visible message")

	st, b := searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"quasar"}})
	if st != 200 {
		t.Fatalf("search %d %v", st, b)
	}
	if strings.Contains(string(mustJSON(b)), early) || searchHit(t, b, toEarly)["replyToId"] != nil {
		t.Fatalf("a parent before the history floor leaked: %v", b)
	}
	if searchHit(t, b, toGone)["replyToId"] != nil {
		t.Fatalf("a removed parent leaked: %v", b)
	}
	if searchHit(t, b, toKept)["replyToId"] != kept {
		t.Fatalf("a visible parent is kept: %v", b)
	}
	// The owner reads the early parent, so it keeps it.
	if _, b = searchV2(t, s, f.ownerC, f.cid, "messages", url.Values{"q": {"quasar"}}); searchHit(t, b, toEarly)["replyToId"] != early {
		t.Fatalf("owner projection %v", b)
	}
	// The legacy endpoint already projected; it still does.
	_, legacy, _ := req(t, s, "GET", "/api/companies/"+f.cid+"/communication/search?q=quasar", nil, f.memberC)
	if strings.Contains(string(mustJSON(legacy)), early) {
		t.Fatalf("legacy search leaked the early parent %v", legacy)
	}
}

// hasFile (flag and filter) counts only attachments the room shows: clean
// or unavailable, unexpired, listed by the message. Uploaded (not scanned),
// rejected (quarantined) and expired attachments never count.
func TestSearchHasFileCountsOnlyShownAttachments(t *testing.T) {
	f := newSearchFixture(t)
	s := f.s
	future := time.Now().UTC().Add(time.Hour).Format(time.RFC3339Nano)
	past := time.Now().UTC().Add(-time.Hour).Format(time.RFC3339Nano)
	cases := []struct {
		name, state, expires string
		shown                bool
	}{
		{"clean", "clean", future, true},
		{"unavailable", "unavailable", future, true},
		{"pending", "uploaded", future, false},
		{"quarantined", "rejected", future, false},
		{"expired", "clean", past, false},
	}
	ids := map[string]string{}
	want := []string{}
	for _, c := range cases {
		id := sendMessage(t, s, f.ownerC, f.cid, f.group, "file-"+c.name, "photon "+c.name)["id"].(string)
		mid := "med_" + c.name
		if e := s.db.Create(&CommunicationMedia{ID: mid, CompanyID: f.cid, ConversationID: f.group, UserID: f.owner, MessageID: id, HistorySequence: 1, FileName: c.name + ".png", Size: 4, SHA256: strings.Repeat("0", 64), MimeType: "image/png", State: c.state, CreatedAt: nowString(), ExpiresAt: c.expires}).Error; e != nil {
			t.Fatal(e)
		}
		if e := s.db.Model(&Message{}).Where("id = ?", id).Update("media_ids", `["`+mid+`"]`).Error; e != nil {
			t.Fatal(e)
		}
		ids[c.name] = id
		if c.shown {
			want = append(want, id)
		}
	}
	st, b := searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"photon"}})
	if st != 200 || len(searchHitIDs(t, b, "results")) != len(cases) {
		t.Fatalf("search %d %v", st, b)
	}
	for _, c := range cases {
		if got := searchHit(t, b, ids[c.name])["hasFile"]; got != c.shown {
			t.Errorf("%s attachment: hasFile %v, want %v", c.name, got, c.shown)
		}
	}
	st, b = searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"photon"}, "hasFile": {"true"}})
	if st != 200 || !sameIDs(searchHitIDs(t, b, "results"), want) {
		t.Fatalf("hasFile filter %d %v, want %v", st, searchHitIDs(t, b, "results"), want)
	}
	// Filters alone (no words) take the same rule.
	st, b = searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"room": {f.group}, "hasFile": {"true"}})
	if st != 200 || !sameIDs(searchHitIDs(t, b, "results"), want) {
		t.Fatalf("hasFile room filter %d %v, want %v", st, searchHitIDs(t, b, "results"), want)
	}
}

// A former participant's name no longer finds a group or direct message.
func TestSearchRoomsIgnoreFormerParticipants(t *testing.T) {
	f := newSearchFixture(t)
	s := f.s
	if e := s.db.Model(&User{}).Where("id = ?", f.oth).Update("name", "Zelda Formerly").Error; e != nil {
		t.Fatal(e)
	}
	group := newConversation(t, s, f.ownerC, f.cid, []string{f.owner, f.member, f.oth}, "group")
	if st, b := searchV2(t, s, f.memberC, f.cid, "rooms", url.Values{"q": {"zelda"}}); st != 200 || !sameIDs(searchHitIDs(t, b, "rooms"), []string{group}) {
		t.Fatalf("current participant's name %d %v", st, b)
	}
	setRoomMember(t, s, f.ownerC, f.cid, group, f.oth, false)
	if st, b := searchV2(t, s, f.memberC, f.cid, "rooms", url.Values{"q": {"zelda"}}); st != 200 || len(searchHitIDs(t, b, "rooms")) != 0 {
		t.Fatalf("former participant's name still finds the room %d %v", st, b)
	}
}

// Rows from before migration 76 (no words, no vector) are found on their
// body until the backfill fills them; the backfill is bounded, resumable and
// leaves rows that already have words alone.
func TestSearchBackfillFillsOldRowsAndSearchStaysComplete(t *testing.T) {
	f := newSearchFixture(t)
	s := f.s
	postgres := s.db.Dialector.Name() == "postgres"
	old := []string{}
	for i, body := range []string{"legacy comet one", "legacy comet two", "legacy comet three", "**legacy** comet rich"} {
		old = append(old, sendMessage(t, s, f.ownerC, f.cid, f.group, "old-"+string(rune('a'+i)), body)["id"].(string))
	}
	current := sendMessage(t, s, f.ownerC, f.cid, f.group, "current", "fresh comet")["id"].(string)
	// Make them rows from before the migration.
	reset := func(tx *gorm.DB) error {
		return tx.Exec("UPDATE messages SET search_text = NULL WHERE id IN ?", old).Error
	}
	if postgres {
		e := s.db.Transaction(func(tx *gorm.DB) error {
			for _, sql := range []string{"ALTER TABLE messages DISABLE TRIGGER communication_message_search_vector", "UPDATE messages SET search_text = NULL, search_vector = NULL WHERE id IN ?", "ALTER TABLE messages ENABLE TRIGGER communication_message_search_vector"} {
				var args []any
				if strings.Contains(sql, "?") {
					args = append(args, old)
				}
				if e := tx.Exec(sql, args...).Error; e != nil {
					return e
				}
			}
			return nil
		})
		if e != nil {
			t.Fatal(e)
		}
	} else if e := reset(s.db); e != nil {
		t.Fatal(e)
	}
	s.searchIndexed.Store(false)
	all := append(append([]string{}, old...), current)
	if st, b := searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"comet"}}); st != 200 || !sameIDs(searchHitIDs(t, b, "results"), all) {
		t.Fatalf("before the backfill %d %v", st, b)
	}
	runs, written := 0, 0
	for !s.searchIndexed.Load() {
		n, e := s.RunSearchBackfill(t.Context(), 3)
		if e != nil {
			t.Fatal(e)
		}
		written += n
		if runs++; runs > 10 {
			t.Fatal("backfill does not finish")
		}
	}
	// Keyset passes: 3 rows, then 1 (the pass ends short), then a new pass
	// from the beginning finds nothing left and sets searchIndexed.
	if written != len(old) || runs != 3 {
		t.Fatalf("backfill wrote %d rows in %d runs, want %d in 3 batches of at most 3", written, runs, len(old))
	}
	var pending int64
	s.db.Model(&Message{}).Where("search_text IS NULL").Count(&pending)
	if pending != 0 {
		t.Fatalf("%d rows still unfilled", pending)
	}
	if postgres {
		var vectors int64
		s.db.Model(&Message{}).Where("id IN ? AND search_vector IS NOT NULL", old).Count(&vectors)
		if vectors != int64(len(old)) {
			t.Fatalf("vectors %d", vectors)
		}
	}
	// The rich row now has its words, not its markers.
	var words string
	s.db.Table("messages").Select("search_text").Where("id = ?", old[3]).Scan(&words)
	if words != messageSearchText("", "**legacy** comet rich", false) {
		t.Fatalf("backfilled words %q", words)
	}
	if st, b := searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"comet"}}); st != 200 || !sameIDs(searchHitIDs(t, b, "results"), all) {
		t.Fatalf("after the backfill %d %v", st, b)
	}
	// Re-running is a no-op.
	s.searchBackfillChecked.Store(0)
	if n, e := s.RunSearchBackfill(t.Context(), 3); e != nil || n != 0 {
		t.Fatalf("re-run wrote %d (%v)", n, e)
	}
	// The worker tick runs consecutive batches until the rows run out.
	if e := reset(s.db); e != nil {
		t.Fatal(e)
	}
	s.searchIndexed.Store(false)
	if n, e := s.RunSearchBackfillFor(t.Context(), time.Minute); e != nil || n != len(old) || !s.searchIndexed.Load() {
		t.Fatalf("one tick wrote %d (%v), indexed %v", n, e, s.searchIndexed.Load())
	}
}

// PostgreSQL: a body change that does not write search_text (a binary from
// before this release during a rolling deploy) never leaves stale words.
func TestSearchTriggerNeverKeepsStaleWords(t *testing.T) {
	f := newSearchFixture(t)
	s := f.s
	if s.db.Dialector.Name() != "postgres" {
		t.Skip("the search_vector trigger is PostgreSQL only")
	}
	id := sendMessage(t, s, f.ownerC, f.cid, f.group, "stale", "original pulsar words")["id"].(string)
	if e := s.db.Exec("UPDATE messages SET body = 'rewritten quasar words', revision = revision + 1 WHERE id = ?", id).Error; e != nil {
		t.Fatal(e)
	}
	var row struct {
		SearchText *string
		Vector     bool
	}
	s.db.Raw("SELECT search_text, search_vector @@ to_tsquery('simple', 'quasar') AS vector FROM messages WHERE id = ?", id).Scan(&row)
	if row.SearchText != nil || !row.Vector {
		t.Fatalf("after a body-only update: search_text %v, vector matches new body %v", row.SearchText, row.Vector)
	}
	s.searchIndexed.Store(true)
	if _, b := searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"pulsar"}}); len(searchHitIDs(t, b, "results")) != 0 {
		t.Fatalf("stale words found %v", b)
	}
	if _, b := searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"quasar"}}); !sameIDs(searchHitIDs(t, b, "results"), []string{id}) {
		t.Fatalf("new words not found %v", b)
	}
	if n, e := s.RunSearchBackfill(t.Context(), 10); e != nil || n != 1 {
		t.Fatalf("backfill refills the row: %d %v", n, e)
	}
}

// PostgreSQL: an edit by a binary from before this release that lands
// between a backfill batch's read and its write waits for the batch's row
// lock, so the words of the previous body never stay indexed.
func TestSearchBackfillNeverWritesWordsOfAPreviousBody(t *testing.T) {
	f := newSearchFixture(t)
	s := f.s
	if s.db.Dialector.Name() != "postgres" {
		t.Skip("row locks are PostgreSQL only")
	}
	id := sendMessage(t, s, f.ownerC, f.cid, f.group, "race", "original pulsar words")["id"].(string)
	if e := s.db.Exec("UPDATE messages SET search_text = NULL WHERE id = ?", id).Error; e != nil {
		t.Fatal(e)
	}
	s.searchIndexed.Store(false)
	edited := make(chan error, 1)
	s.searchBackfillAfterRead = func() {
		s.searchBackfillAfterRead = nil
		go func() {
			edited <- s.db.Exec("UPDATE messages SET body = 'rewritten quasar words', revision = revision + 1 WHERE id = ?", id).Error
		}()
		select {
		case e := <-edited:
			t.Errorf("the edit did not wait for the batch's row lock (%v)", e)
			edited <- e
		case <-time.After(300 * time.Millisecond):
		}
	}
	if n, e := s.RunSearchBackfill(t.Context(), 10); e != nil || n != 1 {
		t.Fatalf("backfill batch: %d %v", n, e)
	}
	if e := <-edited; e != nil {
		t.Fatal(e)
	}
	var row struct {
		SearchText *string
		New, Old   bool
	}
	read := func() {
		t.Helper()
		if e := s.db.Raw("SELECT search_text, search_vector @@ to_tsquery('simple', 'quasar') AS new, search_vector @@ to_tsquery('simple', 'pulsar') AS old FROM messages WHERE id = ?", id).Scan(&row).Error; e != nil {
			t.Fatal(e)
		}
	}
	read()
	if row.SearchText != nil || !row.New || row.Old {
		t.Fatalf("after the edit: search_text %v, vector has new words %v, old words %v", row.SearchText, row.New, row.Old)
	}
	// No body fallback: the vector alone must be right.
	s.searchIndexed.Store(true)
	if _, b := searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"pulsar"}}); len(searchHitIDs(t, b, "results")) != 0 {
		t.Fatalf("words of the previous body found %v", b)
	}
	if _, b := searchV2(t, s, f.memberC, f.cid, "messages", url.Values{"q": {"quasar"}}); !sameIDs(searchHitIDs(t, b, "results"), []string{id}) {
		t.Fatalf("new words not found %v", b)
	}
	// The next pass writes the new words.
	s.searchBackfillChecked.Store(0)
	if n, e := s.RunSearchBackfill(t.Context(), 10); e != nil || n != 1 {
		t.Fatalf("refill: %d %v", n, e)
	}
	read()
	if row.SearchText == nil || *row.SearchText != messageSearchText("", "rewritten quasar words", false) || !row.New || row.Old {
		t.Fatalf("after the refill: search_text %v, new %v, old %v", row.SearchText, row.New, row.Old)
	}
}

// PostgreSQL: two processes running the backfill at once share the rows
// (SKIP LOCKED): every row is written exactly once and none is left.
func TestSearchBackfillConcurrentRunnersShareTheWork(t *testing.T) {
	f := newSearchFixture(t)
	s := f.s
	if s.db.Dialector.Name() != "postgres" {
		t.Skip("SKIP LOCKED is PostgreSQL only")
	}
	for i := 0; i < 40; i++ {
		sendMessage(t, s, f.ownerC, f.cid, f.group, fmt.Sprintf("bulk-%d", i), fmt.Sprintf("nebula bulk %d", i))
	}
	if e := s.db.Exec("UPDATE messages SET search_text = NULL").Error; e != nil {
		t.Fatal(e)
	}
	var want int64
	s.db.Model(&Message{}).Where("search_text IS NULL").Count(&want)
	other := &Server{db: s.db}
	slow := func() { time.Sleep(20 * time.Millisecond) }
	s.searchBackfillAfterRead, other.searchBackfillAfterRead = slow, slow
	s.searchIndexed.Store(false)
	runners := []*Server{s, other}
	written := make([]int, len(runners))
	errs := make([]error, len(runners))
	var wg sync.WaitGroup
	for i, r := range runners {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for k := 0; k < 200 && !r.searchIndexed.Load(); k++ {
				n, e := r.RunSearchBackfill(t.Context(), 3)
				written[i] += n
				if e != nil {
					errs[i] = e
					return
				}
			}
		}()
	}
	wg.Wait()
	for i := range runners {
		if errs[i] != nil {
			t.Fatalf("runner %d: %v", i, errs[i])
		}
		if !runners[i].searchIndexed.Load() {
			t.Fatalf("runner %d did not finish", i)
		}
	}
	if int64(written[0]+written[1]) != want || written[0] == 0 || written[1] == 0 {
		t.Fatalf("written %v, want %d in total, shared by both runners", written, want)
	}
	var left int64
	s.db.Model(&Message{}).Where("search_text IS NULL").Count(&left)
	if left != 0 {
		t.Fatalf("%d rows left", left)
	}
}

// PostgreSQL: a runner that finds the online index lock held reports it
// (ErrOnlineIndexBusy) instead of returning as if it had built; a bounded
// wait builds once the lock is released; a build cut short by its context
// still releases the lock, and the next run replaces the invalid index.
func TestOnlineIndexesReportBusyRunnersAndResume(t *testing.T) {
	f := newSearchFixture(t)
	s := f.s
	if s.db.Dialector.Name() != "postgres" {
		t.Skip("online indexes are PostgreSQL only")
	}
	ctx := t.Context()
	raw, e := s.db.DB()
	if e != nil {
		t.Fatal(e)
	}
	holder, e := raw.Conn(ctx)
	if e != nil {
		t.Fatal(e)
	}
	defer holder.Close()
	const lock = "(hashtext(current_schema()), 19487212)"
	if _, e := holder.ExecContext(ctx, "SELECT pg_advisory_lock"+lock); e != nil {
		t.Fatal(e)
	}
	if built, e := migrations.ApplyOnline(ctx, s.db); !errors.Is(e, migrations.ErrOnlineIndexBusy) || len(built) != 0 {
		t.Fatalf("held lock: built %v, error %v", built, e)
	}
	if _, e := migrations.ApplyOnlineWait(ctx, s.db, 300*time.Millisecond, 100*time.Millisecond); !errors.Is(e, migrations.ErrOnlineIndexBusy) {
		t.Fatalf("bounded wait: %v", e)
	}
	go func() {
		time.Sleep(300 * time.Millisecond)
		holder.ExecContext(context.Background(), "SELECT pg_advisory_unlock"+lock)
	}()
	built, e := migrations.ApplyOnlineWait(ctx, s.db, 30*time.Second, 100*time.Millisecond)
	if e != nil || len(built) != len(migrations.OnlineIndexes) {
		t.Fatalf("after release: built %v, error %v", built, e)
	}
	valid := func() {
		t.Helper()
		state, e := migrations.OnlineIndexState(ctx, s.db)
		if e != nil {
			t.Fatal(e)
		}
		for _, index := range migrations.OnlineIndexes {
			if !state[index.Name] {
				t.Fatalf("%s not valid: %v", index.Name, state)
			}
		}
	}
	valid()
	// Cut a build short: an open writer on messages makes CREATE INDEX
	// CONCURRENTLY wait, and the runner's context ends meanwhile.
	if e := s.db.Exec("DROP INDEX communication_message_search_pending").Error; e != nil {
		t.Fatal(e)
	}
	if _, e := holder.ExecContext(ctx, "BEGIN"); e != nil {
		t.Fatal(e)
	}
	if _, e := holder.ExecContext(ctx, "UPDATE messages SET body = body WHERE false"); e != nil {
		t.Fatal(e)
	}
	short, cancel := context.WithTimeout(ctx, 500*time.Millisecond)
	_, e = migrations.ApplyOnline(short, s.db)
	cancel()
	if e == nil {
		t.Fatal("a build cut short reported success")
	}
	if _, e := holder.ExecContext(ctx, "ROLLBACK"); e != nil {
		t.Fatal(e)
	}
	// The lock was released (or its session ended): the next run builds.
	deadline := time.Now().Add(5 * time.Second)
	for {
		built, e = migrations.ApplyOnline(ctx, s.db)
		if !errors.Is(e, migrations.ErrOnlineIndexBusy) || time.Now().After(deadline) {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	// The server may still finish the cut statement once the writer is gone
	// (then nothing is left to build); otherwise the invalid index is
	// dropped and built again. Either way every index ends up valid.
	if e != nil || len(built) > 1 || (len(built) == 1 && built[0] != "communication_message_search_pending") {
		t.Fatalf("after the cut build: built %v, error %v", built, e)
	}
	valid()
}

// T020 integration: search follows resolveRoomWindow in SQL (bans,
// from_join, leaving a full public channel, rejoin floors), so pages are
// full and nothing a room would not show reaches hits, snippets or cursors.
func TestSearchFollowsT020RoomRules(t *testing.T) {
	f := newMembershipFixture(t)
	s := f.s
	words := func(c *http.Cookie, params url.Values) []string {
		t.Helper()
		st, b := searchV2(t, s, c, f.cid, "messages", params)
		if st != 200 {
			t.Fatalf("search %v: %d %v", params, st, b)
		}
		return searchHitIDs(t, b, "results")
	}
	q := func(extra ...string) url.Values {
		v := url.Values{"q": {"kestrel"}}
		for i := 0; i+1 < len(extra); i += 2 {
			v.Set(extra[i], extra[i+1])
		}
		return v
	}
	roomListed := func(c *http.Cookie, title, room string) (bool, bool) {
		t.Helper()
		st, b := searchV2(t, s, c, f.cid, "rooms", url.Values{"q": {title}})
		if st != 200 {
			t.Fatalf("room search %d %v", st, b)
		}
		for _, raw := range asList(b["rooms"]) {
			if hit := raw.(map[string]any); hit["id"] == room {
				return true, hit["joined"] == true
			}
		}
		return false, false
	}

	// A full public channel: Carol is banned, Bob joins and leaves.
	square := f.room(map[string]any{"title": "Kestrel square", "kind": "channel", "public": true, "historyVisibility": historyFull, "participantIds": []string{f.owner}})
	open := f.post(f.ownerC, square, "kestrel open")
	financeOK(t, s, "POST", f.root()+"/conversations/"+square+"/join", map[string]any{}, f.bobC)
	financeOK(t, s, "POST", f.root()+"/conversations/"+square+"/leave", map[string]any{}, f.bobC)
	// A full public channel Carol may read, with older matches only.
	plaza := f.room(map[string]any{"title": "Kestrel plaza", "kind": "channel", "public": true, "historyVisibility": historyFull, "participantIds": []string{f.owner}})
	older := []string{f.post(f.ownerC, plaza, "kestrel plaza one"), f.post(f.ownerC, plaza, "kestrel plaza two")}
	// Newer matches in the channel Carol is then banned from.
	for i := 0; i < 3; i++ {
		f.post(f.ownerC, square, fmt.Sprintf("kestrel square %d", i))
	}
	financeOK(t, s, "POST", f.root()+"/conversations/"+square+"/bans", map[string]any{"userId": f.carol, "reason": "test"}, f.ownerC)

	// Banned: nothing from the room, the page is full of visible rows (the
	// limit counts only rows Carol may read), no further cursor.
	st, b := searchV2(t, s, f.carolC, f.cid, "messages", q("limit", "2"))
	if st != 200 || !sameIDs(searchHitIDs(t, b, "results"), older) || b["nextCursor"] != nil {
		t.Fatalf("banned reader: %d %v, want %v and no cursor", st, b, older)
	}
	for _, raw := range asList(b["rooms"]) {
		if raw.(map[string]any)["id"] == square {
			t.Fatal("banned room in the rooms of a page")
		}
	}
	// The room filter answers what the room read answers: T020's 403.
	st, _, w := req(t, s, "GET", f.root()+"/connect/v2/search/messages?"+q("room", square).Encode(), nil, f.carolC)
	if st != 403 || !strings.Contains(w.Body.String(), "room_banned") {
		t.Fatalf("banned room filter: %d %s", st, w.Body.String())
	}
	if rst, _, rw := req(t, s, "GET", f.root()+"/conversations/"+square+"/messages", nil, f.carolC); rst != st || !strings.Contains(rw.Body.String(), "room_banned") {
		t.Fatalf("room read %d, room filter %d", rst, st)
	}
	if listed, _ := roomListed(f.carolC, "Kestrel square", square); listed {
		t.Fatal("room search lists a channel the caller is banned from")
	}
	if listed, _ := roomListed(f.carolC, "Kestrel plaza", plaza); !listed {
		t.Fatal("room search hides a readable public channel")
	}
	// People search is company-wide; a room ban does not change it.
	var ownerName string
	s.db.Model(&User{}).Select("name").Where("id = ?", f.owner).Scan(&ownerName)
	if st, b := searchV2(t, s, f.carolC, f.cid, "people", url.Values{"q": {ownerName}}); st != 200 || !containsString(searchHitIDs(t, b, "people"), f.owner) {
		t.Fatalf("people search for a banned reader: %d %v", st, b)
	}

	// Left a full public channel: reads the whole history (T020: unfollow
	// keeps the read policy); the room hit says not joined.
	got := words(f.bobC, q("room", square))
	if len(got) != 4 || !containsString(got, open) {
		t.Fatalf("left reader of a full channel: %v", got)
	}
	if listed, joined := roomListed(f.bobC, "Kestrel square", square); !listed || joined {
		t.Fatalf("left reader: listed %v joined %v", listed, joined)
	}

	// A from_join channel: a non-member reads nothing (preview), the room is
	// discoverable and joinable; members read from their floor; a rejoin
	// starts a new floor.
	hall := f.room(map[string]any{"title": "Kestrel hall", "kind": "channel", "public": true, "historyVisibility": historyFromJoin, "participantIds": []string{f.owner}})
	f.post(f.ownerC, hall, "kestrel before")
	if got := words(f.bobC, q("room", hall)); len(got) != 0 {
		t.Fatalf("from_join non-member reads %v", got)
	}
	if listed, joined := roomListed(f.bobC, "Kestrel hall", hall); !listed || joined {
		t.Fatalf("from_join preview: listed %v joined %v", listed, joined)
	}
	financeOK(t, s, "POST", f.root()+"/conversations/"+hall+"/join", map[string]any{}, f.bobC)
	during := f.post(f.ownerC, hall, "kestrel during")
	if got := words(f.bobC, q("room", hall)); !sameIDs(got, []string{during}) {
		t.Fatalf("from_join member: %v, want %v", got, during)
	}
	financeOK(t, s, "POST", f.root()+"/conversations/"+hall+"/leave", map[string]any{}, f.bobC)
	if got := words(f.bobC, q()); containsString(got, during) {
		t.Fatalf("from_join leaver still finds %v", got)
	}
	financeOK(t, s, "POST", f.root()+"/conversations/"+hall+"/join", map[string]any{}, f.bobC)
	after := f.post(f.ownerC, hall, "kestrel after")
	if got := words(f.bobC, q("room", hall)); !sameIDs(got, []string{after}) {
		t.Fatalf("from_join rejoin floor: %v, want %v", got, after)
	}
	if _, joined := roomListed(f.bobC, "Kestrel hall", hall); !joined {
		t.Fatal("rejoined member not marked joined")
	}
	// The legacy endpoint follows the same rules.
	_, legacy, _ := req(t, s, "GET", f.root()+"/communication/search?q=kestrel", nil, f.carolC)
	for _, raw := range asList(legacy["messages"]) {
		if raw.(map[string]any)["conversationId"] == square {
			t.Fatal("legacy search: banned room")
		}
	}
}
