package platform

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

type richCorpusCase struct {
	Name   string `json:"name"`
	Format string `json:"format"`
	Body   string `json:"body"`
	Prefix string `json:"prefix"`
	Repeat *struct {
		Unit  string `json:"unit"`
		Count int    `json:"count"`
	} `json:"repeat"`
	Server string `json:"server"`
}

func (c richCorpusCase) body() string {
	out := c.Prefix
	if c.Repeat != nil {
		out += strings.Repeat(c.Repeat.Unit, c.Repeat.Count)
	}
	return out + c.Body
}

func loadRichCorpus(t *testing.T) []richCorpusCase {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "shared", "communication", "richText.corpus.json"))
	if err != nil {
		t.Fatalf("read shared corpus: %v", err)
	}
	var corpus struct {
		Cases []richCorpusCase `json:"cases"`
	}
	if err := json.Unmarshal(raw, &corpus); err != nil {
		t.Fatalf("parse shared corpus: %v", err)
	}
	if len(corpus.Cases) < 40 {
		t.Fatalf("corpus has %d cases", len(corpus.Cases))
	}
	return corpus.Cases
}

// The shared adversarial corpus (also rendered by the web and native
// clients) gives the same accept/reject verdict here as in the client's
// messageBodyProblem.
func TestRichTextCorpusMatchesServerValidation(t *testing.T) {
	for _, c := range loadRichCorpus(t) {
		t.Run(c.Name, func(t *testing.T) {
			err := validateMessageContent(c.Format, c.body())
			if got := map[bool]string{true: "accept", false: "reject"}[err == nil]; got != c.Server {
				t.Fatalf("server %s (%v), corpus expects %s", got, err, c.Server)
			}
		})
	}
}

// The format name, the line bound and the forbidden ranges match the shared
// grammar, so a client and the server cannot drift apart.
func TestRichTextRulesMatchSharedGrammar(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "shared", "communication", "richText.ts"))
	if err != nil {
		t.Fatal(err)
	}
	source := string(raw)
	if !strings.Contains(source, `export const RICH_TEXT_FORMAT = "`+richTextFormat+`";`) {
		t.Fatalf("shared RICH_TEXT_FORMAT differs from %q", richTextFormat)
	}
	if !strings.Contains(source, "maxLines: "+strconv.Itoa(richTextMaxLines)+",") {
		t.Fatalf("shared maxLines differs from %d", richTextMaxLines)
	}
	block := regexp.MustCompile(`const FORBIDDEN_SOURCE =\s*"\[(.*?)\]";`).FindStringSubmatch(source)
	if block == nil {
		t.Fatal("FORBIDDEN_SOURCE not found")
	}
	shared := []string{}
	for _, m := range regexp.MustCompile(`\\\\u([0-9A-F]{4})(?:-\\\\u([0-9A-F]{4}))?`).FindAllStringSubmatch(block[1], -1) {
		end := m[2]
		if end == "" {
			end = m[1]
		}
		shared = append(shared, m[1]+"-"+end)
	}
	server := []string{}
	for _, span := range richTextForbiddenRanges {
		server = append(server, fmt.Sprintf("%04X-%04X", span[0], span[1]))
	}
	// The shared source lists 000B and 000C separately; the server joins them.
	if strings.Join(shared, ",") != "0000-0008,000B-000B,000C-000C,000E-001F,007F-009F,061C-061C,200E-200F,202A-202E,2066-2069,FFF9-FFFB" ||
		strings.Join(server, ",") != "0000-0008,000B-000C,000E-001F,007F-009F,061C-061C,200E-200F,202A-202E,2066-2069,FFF9-FFFB" {
		t.Fatalf("forbidden ranges drift\nshared: %v\nserver: %v", shared, server)
	}
}

// A legacy send hashes exactly as before the optional format field existed,
// so a retry that crosses the deploy is not answered with a conflict.
func TestLegacySendRetryHashIsUnchanged(t *testing.T) {
	type legacyInput struct {
		MentionIDs      []string `json:"mentionIds"`
		MentionAll      bool     `json:"mentionAll"`
		MediaIDs        []string `json:"mediaIds"`
		ClientMessageID string   `json:"clientMessageId"`
		Body            string   `json:"body"`
		ReplyToID       string   `json:"replyToId"`
	}
	now := SendMessageInput{MentionIDs: []string{"u"}, MediaIDs: []string{}, ClientMessageID: "c", Body: "hi", ReplyToID: "r"}
	before := legacyInput{MentionIDs: []string{"u"}, MediaIDs: []string{}, ClientMessageID: "c", Body: "hi", ReplyToID: "r"}
	if payloadHash(now) != payloadHash(before) {
		t.Fatal("legacy retry hash changed")
	}
	now.Format = richTextFormat
	if payloadHash(now) == payloadHash(before) {
		t.Fatal("the format must be part of the retry identity")
	}
}

func messageRows(t *testing.T, s *Server, c *http.Cookie, cid, conv string) map[string]map[string]any {
	t.Helper()
	st, b, w := req(t, s, "GET", "/api/companies/"+cid+"/conversations/"+conv+"/messages", nil, c)
	if st != 200 {
		t.Fatalf("list %d %s", st, w.Body.String())
	}
	out := map[string]map[string]any{}
	for _, raw := range b["messages"].([]any) {
		m := raw.(map[string]any)
		out[m["id"].(string)] = m
	}
	return out
}

func TestRichMessagesAreAdditiveAndValidated(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	conv := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	path := "/api/companies/" + cid + "/conversations/" + conv + "/messages"

	// Rich send: the format is stored and returned with the readable source.
	rich := financeOK(t, s, "POST", path, map[string]any{"clientMessageId": "rich-1", "body": "**Ship** it @member", "format": richTextFormat, "mentionIds": []string{uid}}, c)["message"].(map[string]any)
	if rich["format"] != richTextFormat || rich["body"] != "**Ship** it @member" || rich["revision"] != float64(1) {
		t.Fatalf("rich send %v", rich)
	}
	// Legacy send: no format key at all, as older builds expect.
	_, _, w := req(t, s, "POST", path, map[string]any{"clientMessageId": "plain-1", "body": "plain"}, c)
	if strings.Contains(w.Body.String(), `"format"`) {
		t.Fatalf("legacy message gained a format key: %s", w.Body.String())
	}
	rows := messageRows(t, s, mc, cid, conv)
	if rows[rich["id"].(string)]["format"] != richTextFormat {
		t.Fatalf("history lost the format: %v", rows[rich["id"].(string)])
	}

	// Server-side validation.
	for name, body := range map[string]map[string]any{
		"unknown format":  {"clientMessageId": "bad-1", "body": "x", "format": "text/html"},
		"bidi override":   {"clientMessageId": "bad-2", "body": "invoice\u202egnp.exe", "format": richTextFormat},
		"control":         {"clientMessageId": "bad-3", "body": "a\u0007", "format": richTextFormat},
		"too many lines":  {"clientMessageId": "bad-4", "body": strings.Repeat("a\n", 1000) + "a", "format": richTextFormat},
		"blank rich":      {"clientMessageId": "bad-5", "body": " \n ", "format": richTextFormat},
		"too long legacy": {"clientMessageId": "bad-6", "body": strings.Repeat("a", 10001)},
	} {
		if st, _, w := req(t, s, "POST", path, body, c); st != 422 {
			t.Errorf("%s: %d %s", name, st, w.Body.String())
		}
	}
	// The same hidden control is still accepted in legacy text (clients
	// remove it on display), so older builds keep working unchanged.
	if st, _, w := req(t, s, "POST", path, map[string]any{"clientMessageId": "plain-2", "body": "invoice\u202egnp.exe"}, c); st != 200 {
		t.Fatalf("legacy body %d %s", st, w.Body.String())
	}

	// Retry identity includes the format: same payload replays, a changed
	// format is a conflicting reuse.
	again := financeOK(t, s, "POST", path, map[string]any{"clientMessageId": "rich-1", "body": "**Ship** it @member", "format": richTextFormat, "mentionIds": []string{uid}}, c)["message"].(map[string]any)
	if again["id"] != rich["id"] {
		t.Fatal("retry created a second message")
	}
	if st, _, _ := req(t, s, "POST", path, map[string]any{"clientMessageId": "rich-1", "body": "**Ship** it @member", "mentionIds": []string{uid}}, c); st != 409 {
		t.Fatalf("changed format reuse %d", st)
	}

	mid := rich["id"].(string)
	edit := func(body map[string]any) (int, map[string]any, string) {
		st, b, w := req(t, s, "PATCH", path+"/"+mid, body, c)
		m, _ := b["message"].(map[string]any)
		return st, m, w.Body.String()
	}
	// An older build edits the source without a format: the format stays.
	st, m, out := edit(map[string]any{"expectedRevision": 1, "body": "**Ship** it now @member"})
	if st != 200 || m["format"] != richTextFormat || m["revision"] != float64(2) {
		t.Fatalf("legacy edit %d %s", st, out)
	}
	// Edits are validated for the resulting format.
	if st, _, out := edit(map[string]any{"expectedRevision": 2, "body": "x\u202e"}); st != 422 {
		t.Fatalf("rich edit with override %d %s", st, out)
	}
	if st, _, out := edit(map[string]any{"expectedRevision": 2, "body": "x", "format": "connect.rich.v9"}); st != 422 {
		t.Fatalf("unknown format edit %d %s", st, out)
	}
	// Mentions can only narrow: adding a person or @everyone is refused.
	if st, _, out := edit(map[string]any{"expectedRevision": 2, "body": "x", "mentionIds": []string{uid, owner}}); st != 422 {
		t.Fatalf("edit added a mention %d %s", st, out)
	}
	if st, _, out := edit(map[string]any{"expectedRevision": 2, "body": "x", "mentionAll": true}); st != 422 {
		t.Fatalf("edit added everyone %d %s", st, out)
	}
	st, m, out = edit(map[string]any{"expectedRevision": 2, "body": "Ship it now", "format": "", "mentionIds": []string{}})
	if st != 200 || m["format"] != nil || len(m["mentionIds"].([]any)) != 0 || m["revision"] != float64(3) {
		t.Fatalf("plain edit %d %s", st, out)
	}
	var revisions []MessageRevision
	if e := s.db.Where("message_id=?", mid).Order("revision").Find(&revisions).Error; e != nil || len(revisions) != 3 {
		t.Fatalf("revisions %v %v", revisions, e)
	}
	if revisions[0].Format != richTextFormat || revisions[1].Format != richTextFormat || revisions[2].Format != "" {
		t.Fatalf("revision formats %q %q %q", revisions[0].Format, revisions[1].Format, revisions[2].Format)
	}
	// A tombstone carries no format.
	st, m, out = edit(map[string]any{"expectedRevision": 3, "removed": true})
	if st != 200 || m["format"] != nil || m["body"] != "" || m["removed"] != true {
		t.Fatalf("removal %d %s", st, out)
	}
}

func TestConnectCapabilitiesAdvertiseFormatsOnlyInsideTheCompany(t *testing.T) {
	s, c, cid, _, _, mc := conversationFixture(t)
	for _, cookie := range []*http.Cookie{c, mc} {
		st, b, w := req(t, s, "GET", "/api/companies/"+cid+"/connect/v2/capabilities", nil, cookie)
		if st != 200 || fmt.Sprint(b["messageFormats"]) != "[connect.rich.v1]" || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("capabilities %d %s", st, w.Body.String())
		}
		// T024: the offline storage policy is advertised; "device" by default.
		if b["offlineStorage"] != "device" {
			t.Fatalf("offline storage %s", w.Body.String())
		}
	}
	if st, _, _ := req(t, s, "GET", "/api/companies/"+cid+"/connect/v2/capabilities", nil, nil); st != 401 {
		t.Fatalf("anonymous capabilities %d", st)
	}
	st, other, _ := req(t, s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, c)
	if st != 200 {
		t.Fatal(st)
	}
	addPerson(t, s, c, other["id"].(string), "eve@example.com", "member")
	eve := login(t, s, "eve@example.com")
	st, b, w := req(t, s, "GET", "/api/companies/"+cid+"/connect/v2/capabilities", nil, eve)
	if problem, _ := b["error"].(map[string]any); st != 404 || problem["code"] != "not_found" {
		t.Fatalf("cross-tenant capabilities %d %s", st, w.Body.String())
	}
}

// T024.02: a deployment can keep drafts and queued sends out of device
// storage (memory-only mode for restricted tenants).
func TestConnectOfflineStoragePolicyIsConfigurable(t *testing.T) {
	for _, tc := range []struct{ env, want string }{{"", "device"}, {"device", "device"}, {"memory", "memory"}, {" Memory ", "memory"}} {
		t.Setenv("CONNECT_OFFLINE_STORAGE", tc.env)
		options := Options{}
		if e := ConfigureCommunication(&options); e != nil {
			t.Fatalf("%q: %v", tc.env, e)
		}
		if got := offlineStoragePolicy(options); got != tc.want {
			t.Fatalf("%q: %q", tc.env, got)
		}
	}
	t.Setenv("CONNECT_OFFLINE_STORAGE", "disk")
	if e := ConfigureCommunication(&Options{}); e == nil {
		t.Fatal("an unknown offline storage policy was accepted")
	}
	t.Setenv("CONNECT_OFFLINE_STORAGE", "memory")
	options := Options{}
	if e := ConfigureCommunication(&options); e != nil {
		t.Fatal(e)
	}
	s, c, cid, _, _, _ := conversationFixture(t)
	s.opts.OfflineStorage = options.OfflineStorage
	st, b, w := req(t, s, "GET", "/api/companies/"+cid+"/connect/v2/capabilities", nil, c)
	if st != 200 || b["offlineStorage"] != "memory" {
		t.Fatalf("memory policy %d %s", st, w.Body.String())
	}
}

// Migration 72 constrains the stored format on PostgreSQL. The CHECK is
// added NOT VALID (no scan under ACCESS EXCLUSIVE) but still refuses every
// new or updated row with an unknown format.
func TestMessageFormatColumnIsConstrainedOnPostgres(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("PostgreSQL only: SQLite tests use the GORM schema")
	}
	s, c, cid, owner, uid, _ := conversationFixture(t)
	conv := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	path := "/api/companies/" + cid + "/conversations/" + conv + "/messages"
	sent := financeOK(t, s, "POST", path, map[string]any{"clientMessageId": "pg-1", "body": "**x**", "format": richTextFormat}, c)["message"].(map[string]any)
	for _, table := range []string{"messages", "message_revisions"} {
		column := "id"
		if table == "message_revisions" {
			column = "message_id"
		}
		if e := s.db.Exec("UPDATE "+table+" SET format = 'text/html' WHERE "+column+" = ?", sent["id"]).Error; e == nil || !strings.Contains(e.Error(), table+"_format_check") {
			t.Fatalf("%s accepted an unknown format: %v", table, e)
		}
		var validated []bool
		if e := s.db.Raw("SELECT convalidated FROM pg_constraint WHERE conname = ? AND connamespace = current_schema()::regnamespace", table+"_format_check").Scan(&validated).Error; e != nil || len(validated) != 1 || validated[0] {
			t.Fatalf("%s_format_check should exist NOT VALID: %v %v", table, validated, e)
		}
	}
}
