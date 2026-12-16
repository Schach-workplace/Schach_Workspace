package platform

import (
	"fmt"
	"math/rand"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"

	"schach.local/workspace/backend/migrations"
)

// Connect 2.0 T023.04: search SLO measurement on PostgreSQL.
//
// 04_DELIVERY_AND_GATES.md: "Search | p95 ≤750 ms at representative 1M
// synthetic messages, no ACL leak/stale snippets".
//
// Opt-in: TEST_DATABASE_URL (PostgreSQL) and CONNECT_SEARCH_SLO=1
// (CONNECT_SEARCH_SLO_MESSAGES overrides the 1,000,000 messages). The
// fixture is one company of 500 people and 2,000 rooms (300 public channels,
// 700 private channels, 200 groups, 800 DMs) with 500 messages each, written
// in bulk SQL in the shape the application writes (search_text holds the
// words; 5% of rows have NULL search_text like rows from before migration
// 76; 1% removed; 3% with attachments, some of them pending, rejected or
// expired). The searcher is a plain member of 50 public channels, 40 private
// channels (10 of them with a history floor at sequence 250 and 5 more
// left), 10 groups and 30 DMs. Every request goes through the HTTP handler,
// including the read boundary and per-room re-authorization. The test also
// checks every hit against an independent visibility model of the fixture
// and that the rare word's results page through exactly the visible matches.
//
// Flow: fixture, online indexes, backfill to completion, steady-state SLO,
// plans and sends; then migration 76 down and up on the loaded table (timed:
// the lock footprint), the online index build while messages are sent, the
// SLO again with no row backfilled (body fallback), and the full backfill
// timed.
const sloSearchP95 = 750 * time.Millisecond

var sloCommonWords = strings.Fields(`the a to and of in for is on that with this it we be are at as by from have
not or will can project status update meeting plan team review release customer budget report design deploy
build test issue ticket sprint roadmap launch invoice contract client office travel schedule today tomorrow
week month quarter q1 q2 q3 q4 deadline draft final approve approved pending blocked done ready check please
thanks note notes call agenda summary action item owner follow up data analysis metric goal risk support sales
marketing finance legal hiring onboarding training feedback question answer idea proposal estimate cost price
order delivery shipping warehouse stock supplier vendor quality incident outage fix bug feature request change
server database api mobile web android ios backend frontend login password access security privacy policy
document file upload share link folder slide sheet chart number total revenue margin forecast target lead`)

func sloVocabulary() []string {
	words := append([]string{}, sloCommonWords...)
	syllables := strings.Fields("ka lo mi ne ta ru vo si pe da fu ge hi jo ba co le mu ni po")
	r := rand.New(rand.NewSource(7))
	seen := map[string]bool{}
	for _, w := range words {
		seen[w] = true
	}
	for len(words) < 2000 {
		n := 2 + r.Intn(3)
		w := ""
		for i := 0; i < n; i++ {
			w += syllables[r.Intn(len(syllables))]
		}
		if !seen[w] && !strings.HasPrefix(w, "zephyr") && w != "aurora" {
			seen[w] = true
			words = append(words, w)
		}
	}
	return words
}

type sloFixture struct {
	cid, searcher string
	public        map[string]bool  // public channels
	floors        map[string]int64 // rooms the searcher reads, with its floor
	rooms         []string
	users         []string
}

func sloRoomID(i int) string { return fmt.Sprintf("slo_r_%04d", i) }
func sloUserID(i int) string { return fmt.Sprintf("slo_u_%03d", i) }

func buildSearchSLOFixture(t *testing.T, s *Server, db *gorm.DB, cid, searcher string, messages int) *sloFixture {
	t.Helper()
	f := &sloFixture{cid: cid, searcher: searcher, public: map[string]bool{}, floors: map[string]int64{}}
	first := strings.Fields("Ana Bruno Carla Diego Elena Felix Greta Hugo Ines Jonas Kira Luca Maya Nils Olga Paul Rosa Sven Tara Ugo")
	last := strings.Fields("Lima Souza Meyer Rossi Novak Berg Costa Dahl Ito Klein")
	users, members := []User{}, []Membership{}
	for i := 0; i < 499; i++ {
		id := sloUserID(i)
		f.users = append(f.users, id)
		users = append(users, User{ID: id, Name: fmt.Sprintf("%s %s %d", first[i%len(first)], last[i%len(last)], i), Email: id + "@slo.example", PasswordHash: "x", SessionEpoch: 1})
		members = append(members, Membership{ID: "slo_mb_" + id, CompanyID: cid, UserID: id, Role: "member", Active: true, CapacityHours: 40, Version: 1, AccessEpoch: 1})
	}
	must := func(e error) {
		t.Helper()
		if e != nil {
			t.Fatal(e)
		}
	}
	must(db.CreateInBatches(users, 500).Error)
	must(db.CreateInBatches(members, 500).Error)
	rooms, roomMembers := []Conversation{}, []ConversationMember{}
	r := rand.New(rand.NewSource(11))
	for i := 0; i < 2000; i++ {
		id := sloRoomID(i)
		f.rooms = append(f.rooms, id)
		c := Conversation{ID: id, CompanyID: cid, Title: fmt.Sprintf("room %04d", i), Kind: "channel", Forwarding: "deny", Version: 1, NextSequence: int64(messages / 2000), CreatedBy: searcher, CreatedAt: "2026-01-01T00:00:00Z", PostingPolicy: postingOpen}
		size := 8
		switch {
		case i < 300:
			c.Public = true
			c.Title = fmt.Sprintf("launch %04d", i)
			f.public[id] = true
		case i < 1000:
		case i < 1200:
			c.Kind = "group"
		default:
			c.Kind, size = "dm", 2
			c.PairKey = "slo-pair-" + id
		}
		rooms = append(rooms, c)
		joined := map[string]bool{}
		for len(joined) < size {
			joined[f.users[r.Intn(len(f.users))]] = true
		}
		for uid := range joined {
			roomMembers = append(roomMembers, ConversationMember{CompanyID: cid, ConversationID: id, UserID: uid, Role: "member", Active: true, HistoryFromSequence: 1, Epoch: 1})
		}
		// The searcher's memberships.
		in := (i < 50) || (i >= 300 && i < 345) || (i >= 1000 && i < 1010) || (i >= 1200 && i < 1230)
		if in {
			cm := ConversationMember{CompanyID: cid, ConversationID: id, UserID: searcher, Role: "member", Active: true, HistoryFromSequence: 1, Epoch: 1}
			if i >= 330 && i < 340 {
				cm.HistoryFromSequence = 250
			}
			if i >= 340 && i < 345 {
				cm.Active = false // left: nothing from this room
			}
			roomMembers = append(roomMembers, cm)
			if cm.Active {
				f.floors[id] = cm.HistoryFromSequence
			}
		}
		if c.Public {
			f.floors[id] = 1
		}
	}
	must(db.CreateInBatches(rooms, 500).Error)
	must(db.CreateInBatches(roomMembers, 1000).Error)
	vocabulary := strings.Join(sloVocabulary(), " ")
	started := time.Now()
	const batch = 100000
	must(db.Transaction(func(tx *gorm.DB) error {
		if e := tx.Exec("SELECT setseed(0.23)").Error; e != nil {
			return e
		}
		for start := 0; start < messages; start += batch {
			end := start + batch - 1
			if end >= messages {
				end = messages - 1
			}
			e := tx.Exec(`INSERT INTO messages (id, company_id, conversation_id, sender_id, client_message_id, request_hash, body, format, reply_to_id, sequence, revision, removed, created_at, updated_at, mention_ids, mention_all, media_ids, content_purged, search_text)
SELECT 'slo_m_' || lpad(i::text, 7, '0'), ?, 'slo_r_' || lpad((i % 2000)::text, 4, '0'), 'slo_u_' || lpad(((i * 7) % 499)::text, 3, '0'),
  'slo-' || i, 'h', CASE WHEN i % 100 = 50 THEN '' ELSE b.words END, '', '', (i / 2000) + 1, 1, i % 100 = 50,
  to_char(timestamp '2026-01-01' + i * interval '30 seconds', 'YYYY-MM-DD"T"HH24:MI:SS') || '.' || lpad((i % 1000)::text, 3, '0') || 'Z',
  to_char(timestamp '2026-01-01' + i * interval '30 seconds', 'YYYY-MM-DD"T"HH24:MI:SS') || '.' || lpad((i % 1000)::text, 3, '0') || 'Z',
  '[]', false, CASE WHEN i % 33 = 0 THEN jsonb_build_array('slo_f_' || i) ELSE '[]'::jsonb END, false,
  CASE WHEN i % 100 = 50 THEN '' WHEN i % 20 = 0 THEN NULL ELSE b.words END
FROM generate_series(?::int, ?::int) AS i
CROSS JOIN LATERAL (
  SELECT string_agg(w.arr[1 + floor(2000 * power(random(), 2.5))::int], ' ')
    || CASE WHEN i = 11 THEN ' quillon' WHEN i % 50000 = 500 THEN ' vexillum' WHEN i % 10000 = 7 THEN ' zephyrine' WHEN i % 100 = 3 THEN ' aurora' ELSE '' END AS words
  FROM generate_series(1, 4 + (i % 17)) AS g, (SELECT string_to_array(?, ' ') AS arr) AS w
) AS b`, cid, start, end, vocabulary).Error
			if e != nil {
				return e
			}
		}
		// The attachments the media_ids above name: most clean, some not
		// shown by the room (uploaded and not scanned, rejected, expired).
		return tx.Exec(`INSERT INTO communication_media (id, company_id, conversation_id, user_id, message_id, history_sequence, file_name, size, sha256, mime_type, state, created_at, expires_at)
SELECT 'slo_f_' || i, ?, 'slo_r_' || lpad((i % 2000)::text, 4, '0'), 'slo_u_' || lpad(((i * 7) % 499)::text, 3, '0'), 'slo_m_' || lpad(i::text, 7, '0'),
  (i / 2000) + 1, 'file.png', 100, repeat('0', 64), 'image/png',
  CASE WHEN i % 99 = 0 THEN 'uploaded' WHEN i % 165 = 0 THEN 'rejected' ELSE 'clean' END,
  '2026-01-01T00:00:00Z', CASE WHEN i % 231 = 0 THEN '2026-01-02T00:00:00Z' ELSE '2099-01-01T00:00:00Z' END
FROM generate_series(0, ?::int - 1) AS i WHERE i % 33 = 0`, cid, messages).Error
	}))
	must(db.Exec("ANALYZE").Error)
	t.Logf("fixture: %d messages written in %s", messages, time.Since(started).Round(time.Second))
	return f
}

// visible is the independent model: may the searcher see this hit?
func (f *sloFixture) visible(room string, sequence int64) bool {
	floor, ok := f.floors[room]
	return ok && sequence >= floor
}

// percentile is shared with communication_profile_test.go (nearest rank
// below: index floor((n-1)·p) of the sorted samples).

func TestSearchSLOOnPostgres(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" || os.Getenv("CONNECT_SEARCH_SLO") != "1" {
		t.Skip("set TEST_DATABASE_URL (PostgreSQL) and CONNECT_SEARCH_SLO=1 to measure the search SLO")
	}
	messages := 1000000
	if raw := os.Getenv("CONNECT_SEARCH_SLO_MESSAGES"); raw != "" {
		fmt.Sscanf(raw, "%d", &messages)
	}
	s, db := testServer(t)
	owner := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, owner)
	searcher := addPerson(t, s, owner, cid, "searcher@example.com", "member")
	c := login(t, s, "searcher@example.com")
	f := buildSearchSLOFixture(t, s, db, cid, searcher, messages)
	ctx := t.Context()
	// The online indexes, as cmd/migrate builds them after the migration.
	started := time.Now()
	built, e := migrations.ApplyOnline(ctx, db)
	if e != nil || len(built) != len(migrations.OnlineIndexes) {
		t.Fatalf("online indexes %v %v", built, e)
	}
	t.Logf("online indexes on %d messages (CREATE INDEX CONCURRENTLY): %s", messages, time.Since(started).Round(time.Millisecond))
	// Fill the 5%% of rows the fixture left without words, as the job does.
	backfill := func() (int, time.Duration) {
		started, total := time.Now(), 0
		for {
			n, e := s.RunSearchBackfill(ctx, searchBackfillBatch)
			if e != nil {
				t.Fatalf("backfill: %v", e)
			}
			total += n
			if s.searchIndexed.Load() {
				return total, time.Since(started)
			}
		}
	}
	filled, took := backfill()
	t.Logf("backfill: %d rows in %s", filled, took.Round(time.Millisecond))
	must := func(e error) {
		t.Helper()
		if e != nil {
			t.Fatal(e)
		}
	}
	must(db.Exec("ANALYZE messages").Error)
	var stats struct {
		Table, Vector, Recent, Sender, Pending, Body string
	}
	db.Raw("SELECT pg_size_pretty(pg_total_relation_size('messages')) AS table, pg_size_pretty(pg_relation_size('communication_message_search_vector')) AS vector, pg_size_pretty(pg_relation_size('communication_message_search_recent')) AS recent, pg_size_pretty(pg_relation_size('communication_message_search_sender')) AS sender, pg_size_pretty(pg_relation_size('communication_message_search_pending')) AS pending, pg_size_pretty(pg_relation_size('communication_message_search')) AS body").Scan(&stats)
	t.Logf("messages total %s; GIN search_vector %s; GIN body (migration 7) %s; recent B-tree %s; sender B-tree %s; pending %s", stats.Table, stats.Vector, stats.Body, stats.Recent, stats.Sender, stats.Pending)

	base := "/api/companies/" + cid + "/connect/v2/search/"
	type class struct {
		name, kind string
		params     url.Values
		page2      bool
	}
	classes := []class{
		{"rare word", "messages", url.Values{"q": {"zephyrine"}}, false},
		// Worst cases for a newest-first walk: one match in the oldest
		// message, matches only in a private room the searcher is not in,
		// and no match at all.
		{"one oldest match", "messages", url.Values{"q": {"quillon"}}, false},
		{"rare word, invisible rooms", "messages", url.Values{"q": {"vexillum"}}, false},
		{"absent word", "messages", url.Values{"q": {"zzyzxq"}}, false},
		{"1% word", "messages", url.Values{"q": {"aurora"}}, false},
		{"common word", "messages", url.Values{"q": {"the"}}, false},
		{"common word, page 2", "messages", url.Values{"q": {"the"}}, true},
		{"two words", "messages", url.Values{"q": {"project status"}}, false},
		{"prefix", "messages", url.Values{"q": {"deplo"}}, false},
		{"word + sender", "messages", url.Values{"q": {"meeting"}, "sender": {sloUserID(14)}}, false},
		{"sender only", "messages", url.Values{"sender": {sloUserID(21)}}, false},
		{"word + public room", "messages", url.Values{"q": {"budget"}, "room": {sloRoomID(120)}}, false},
		{"word + private room (floor)", "messages", url.Values{"q": {"plan"}, "room": {sloRoomID(333)}}, false},
		{"word + date range", "messages", url.Values{"q": {"release"}, "from": {"2026-03-01"}, "to": {"2026-03-31"}}, false},
		{"word + has file", "messages", url.Values{"q": {"invoice"}, "hasFile": {"true"}}, false},
		{"room discovery", "rooms", url.Values{"q": {"launch 01"}}, false},
		{"people", "people", url.Values{"q": {"ana"}}, false},
	}
	call := func(kind string, params url.Values) (time.Duration, int, map[string]any) {
		started := time.Now()
		st, b, _ := req(t, s, http.MethodGet, base+kind+"?"+params.Encode(), nil, c)
		return time.Since(started), st, b
	}
	checkHits := func(name string, files bool, b map[string]any) {
		for _, raw := range asList(b["results"]) {
			hit := raw.(map[string]any)
			if !f.visible(hit["conversationId"].(string), int64(hit["sequence"].(float64))) {
				t.Errorf("%s: ACL leak %v", name, hit["id"])
			}
			// The fixture's shown attachments: clean and unexpired.
			var i int
			fmt.Sscanf(hit["id"].(string), "slo_m_%d", &i)
			shown := i%33 == 0 && i%99 != 0 && i%165 != 0 && i%231 != 0
			if hit["hasFile"] != shown || (files && !shown) {
				t.Errorf("%s: %v hasFile %v, fixture shows a file: %v", name, hit["id"], hit["hasFile"], shown)
			}
		}
	}
	// measure times every class. gated: the SLO applies (steady state); the
	// window before the backfill has filled any row is measured and reported
	// but not gated (it is transient and correct, only slower). Hit checks
	// apply to both.
	measure := func(label string, gated bool) {
		// Warm up once per class.
		for _, k := range classes {
			call(k.kind, k.params)
		}
		const runs = 30
		all := []time.Duration{}
		var table strings.Builder
		table.WriteString("\n" + label + "\n\n| query | n | p50 ms | p95 ms | p99 ms | max ms | hits/page |\n|---|---|---|---|---|---|---|\n")
		failed := false
		for _, k := range classes {
			durations := []time.Duration{}
			hits := 0
			for i := 0; i < runs; i++ {
				params := url.Values{}
				for key, v := range k.params {
					params[key] = v
				}
				if k.page2 {
					_, st, b := call(k.kind, params)
					if st != 200 || b["nextCursor"] == nil {
						t.Fatalf("%s: first page %d", k.name, st)
					}
					params.Set("cursor", b["nextCursor"].(string))
				}
				d, st, b := call(k.kind, params)
				if st != 200 {
					t.Fatalf("%s: %d %v", k.name, st, b)
				}
				checkHits(k.name, k.params.Get("hasFile") == "true", b)
				hits = len(asList(b["results"]))
				if k.kind != "messages" {
					hits = len(asList(b[k.kind]))
				}
				durations = append(durations, d)
			}
			if want, ok := map[string]int{"one oldest match": 1, "rare word, invisible rooms": 0, "absent word": 0}[k.name]; ok && hits != want {
				t.Errorf("%s: %d hits, want %d", k.name, hits, want)
			}
			sort.Slice(durations, func(i, j int) bool { return durations[i] < durations[j] })
			all = append(all, durations...)
			ms := func(d time.Duration) string { return fmt.Sprintf("%.1f", float64(d.Microseconds())/1000) }
			p95 := percentile(durations, 0.95)
			if p95 > sloSearchP95 {
				failed = true
			}
			fmt.Fprintf(&table, "| %s | %d | %s | %s | %s | %s | %d |\n", k.name, runs, ms(percentile(durations, 0.5)), ms(p95), ms(percentile(durations, 0.99)), ms(durations[len(durations)-1]), hits)
		}
		sort.Slice(all, func(i, j int) bool { return all[i] < all[j] })
		fmt.Fprintf(&table, "| **all** | %d | %.1f | %.1f | %.1f | %.1f | |\n", len(all), float64(percentile(all, 0.5).Microseconds())/1000, float64(percentile(all, 0.95).Microseconds())/1000, float64(percentile(all, 0.99).Microseconds())/1000, float64(all[len(all)-1].Microseconds())/1000)
		t.Log(table.String())
		if failed || percentile(all, 0.95) > sloSearchP95 {
			if gated {
				t.Errorf("%s: search p95 above the %s SLO", label, sloSearchP95)
			} else {
				t.Logf("%s: p95 above the %s SLO in this transient window (reported, not gated)", label, sloSearchP95)
			}
		}
	}
	measure("After the backfill (steady state):", true)

	// Completeness: paging the rare word yields exactly the visible matches.
	var expected []struct {
		ID             string
		ConversationID string
		Sequence       int64
	}
	db.Raw("SELECT id, conversation_id, sequence FROM messages WHERE company_id = ? AND NOT removed AND body LIKE ?", cid, "%zephyrine%").Scan(&expected)
	want := map[string]bool{}
	for _, m := range expected {
		if f.visible(m.ConversationID, m.Sequence) {
			want[m.ID] = true
		}
	}
	got := map[string]bool{}
	cursor := ""
	for pages := 0; pages < 100; pages++ {
		params := url.Values{"q": {"zephyrine"}, "limit": {"10"}}
		if cursor != "" {
			params.Set("cursor", cursor)
		}
		_, st, b := call("messages", params)
		if st != 200 {
			t.Fatalf("rare paging %d", st)
		}
		for _, raw := range asList(b["results"]) {
			id := raw.(map[string]any)["id"].(string)
			if got[id] {
				t.Errorf("duplicate across pages %s", id)
			}
			got[id] = true
		}
		next, _ := b["nextCursor"].(string)
		if next == "" {
			break
		}
		cursor = next
	}
	if len(got) != len(want) || len(want) == 0 {
		t.Errorf("rare word: %d results, %d visible matches", len(got), len(want))
	}
	for id := range got {
		if !want[id] {
			t.Errorf("unexpected result %s", id)
		}
	}
	t.Logf("rare word: %d visible of %d matches, all returned once", len(want), len(expected))

	// Query plans of the main statement.
	a := &conversationScope{CompanyID: cid, UserID: searcher}
	for _, k := range []struct {
		name string
		in   messageSearch
	}{
		{"rare word", messageSearch{Terms: []string{"zephyrine"}, Limit: 20}},
		{"one oldest match", messageSearch{Terms: []string{"quillon"}, Limit: 20}},
		{"common word", messageSearch{Terms: []string{"the"}, Limit: 20}},
		{"word + sender", messageSearch{Terms: []string{"meeting"}, Sender: sloUserID(14), Limit: 20}},
		{"sender only", messageSearch{Sender: sloUserID(21), Limit: 20}},
	} {
		backend := s.searchBackend(db)
		dry := messageSearchStatement(db.Session(&gorm.Session{DryRun: true}), backend, a, k.in, nil, time.Now()).Scan(&[]searchRow{}).Statement
		sql := db.Dialector.Explain(dry.SQL.String(), dry.Vars...)
		var plan []string
		explained := db.Transaction(func(tx *gorm.DB) error {
			// The same plan choice as findMessages.
			restore, e := backend.prepare(tx, a, k.in, nil)
			if e != nil {
				return e
			}
			if e := tx.Raw("EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) " + sql).Scan(&plan).Error; e != nil {
				return e
			}
			return restore()
		})
		if explained != nil {
			t.Fatalf("explain %s: %v", k.name, explained)
		}
		t.Logf("plan (%s):\n%s", k.name, strings.Join(plan, "\n"))
	}

	// Sends on the 1M table: the index is maintained in the send statement.
	room := sloRoomID(305)
	sends := []time.Duration{}
	for i := 0; i < 100; i++ {
		started := time.Now()
		st, _, w := req(t, s, http.MethodPost, "/api/companies/"+cid+"/conversations/"+room+"/messages", map[string]any{"clientMessageId": fmt.Sprintf("slo-send-%d", i), "body": "status update for the launch plan " + fmt.Sprint(i)}, c)
		if st != 200 {
			t.Fatalf("send %d %s", st, w.Body.String())
		}
		sends = append(sends, time.Since(started))
	}
	sort.Slice(sends, func(i, j int) bool { return sends[i] < sends[j] })
	t.Logf("send on the loaded table (100): p50 %.1f ms, p95 %.1f ms", float64(percentile(sends, 0.5).Microseconds())/1000, float64(percentile(sends, 0.95).Microseconds())/1000)
	// A just-sent message is found at once (same transaction indexing).
	if _, st, b := call("messages", url.Values{"q": {"launch plan 99"}, "room": {room}}); st != 200 || len(asList(b["results"])) == 0 {
		t.Fatalf("fresh message not found %d %v", st, b)
	}

	// Upgrade on the loaded table, as production meets it: migration 76
	// down, then up, each file in one transaction like the runner (the up
	// step's duration is the time messages is locked). Afterwards every row
	// is a row from before the migration: no words, no vector.
	for _, step := range []string{"down", "up"} {
		raw, e := os.ReadFile("../migrations/76_message_search." + step + ".sql")
		if e != nil {
			t.Fatal(e)
		}
		started := time.Now()
		if e := db.Transaction(func(tx *gorm.DB) error { return tx.Exec(string(raw)).Error }); e != nil {
			t.Fatalf("migration 76 %s: %v", step, e)
		}
		t.Logf("migration 76 %s on %d messages (one transaction): %s", step, messages, time.Since(started).Round(time.Millisecond))
	}
	s.searchIndexed.Store(false)
	// Online index builds while the room keeps writing: sends must not wait
	// for the builds.
	done := make(chan []time.Duration)
	stop := make(chan struct{})
	go func() {
		var during []time.Duration
		for i := 0; ; i++ {
			select {
			case <-stop:
				done <- during
				return
			default:
			}
			started := time.Now()
			if st, _, _ := req(t, s, http.MethodPost, "/api/companies/"+cid+"/conversations/"+room+"/messages", map[string]any{"clientMessageId": fmt.Sprintf("slo-online-%d", i), "body": "written during the index build " + fmt.Sprint(i)}, c); st != 200 {
				t.Errorf("send during the index build: %d", st)
			}
			during = append(during, time.Since(started))
			time.Sleep(20 * time.Millisecond)
		}
	}()
	started = time.Now()
	built, e = migrations.ApplyOnline(ctx, db)
	buildTime := time.Since(started)
	close(stop)
	during := <-done
	if e != nil || len(built) != len(migrations.OnlineIndexes) {
		t.Fatalf("online indexes after the upgrade %v %v", built, e)
	}
	sort.Slice(during, func(i, j int) bool { return during[i] < during[j] })
	t.Logf("online indexes after the upgrade: %s; %d sends meanwhile: p50 %.1f ms, p95 %.1f ms, max %.1f ms", buildTime.Round(time.Millisecond), len(during),
		float64(percentile(during, 0.5).Microseconds())/1000, float64(percentile(during, 0.95).Microseconds())/1000, float64(during[len(during)-1].Microseconds())/1000)
	must(db.Exec("ANALYZE messages").Error)
	// Search while nothing is backfilled yet: unfilled rows are matched on
	// their body, results stay complete and visible-only.
	measure("During the backfill (no row filled yet, body fallback):", false)
	if _, st, b := call("messages", url.Values{"q": {"zephyrine"}, "limit": {"50"}}); st != 200 || len(asList(b["results"])) == 0 {
		t.Fatalf("search before the backfill: %d %v", st, b)
	}
	filled, took = backfill()
	t.Logf("full backfill: %d rows in %s (%.0f rows/s, batches of %d)", filled, took.Round(time.Millisecond), float64(filled)/took.Seconds(), searchBackfillBatch)
	if _, st, b := call("messages", url.Values{"q": {"quillon"}}); st != 200 || len(asList(b["results"])) != 1 {
		t.Fatalf("search after the backfill: %d %v", st, b)
	}
}

func asList(v any) []any {
	out, _ := v.([]any)
	return out
}
