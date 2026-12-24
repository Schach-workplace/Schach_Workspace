package platform

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
)

// Connect 2.0 T023: search and discovery.
//
// Routes (additive; GET /communication/search keeps its request and response
// shape for older builds and now runs on the same core):
//
//	GET /api/companies/{cid}/connect/v2/search/messages?q=&sender=&room=&from=&to=&hasFile=&limit=&cursor=
//	GET /api/companies/{cid}/connect/v2/search/rooms?q=&limit=&cursor=
//	GET /api/companies/{cid}/connect/v2/search/people?q=&limit=&cursor=
//	GET /api/companies/{cid}/connect/v2/search/meetings?q=&limit=&cursor=
//
// Authority. Every request passes the fail-closed read boundary
// (withCommunicationRead: session, company membership, user state) and reads
// one snapshot. Visibility is applied in SQL before ordering and LIMIT
// (scope first), with the rule of conversationAccess (T020 resolveRoomWindow,
// through the shared publicFullReadSQL / publicVisibleSQL): a full-history
// public channel is readable by every active company member it has not
// banned, whether or not they joined or left; a from_join public channel and
// any other room only by active members, from their history floor
// (HistoryFromSequence) on. Removed and
// purged messages are never candidates, and only the current revision is
// indexed (search_text is rewritten with every edit). Each page is then
// re-authorized room by room through conversationAccess itself, so a rule
// added there later also filters search. Results never carry counts, and the
// next cursor exists only when a further visible row exists.
const (
	searchDefaultLimit  = 20
	searchMaxLimit      = 50
	legacySearchLimit   = 100
	searchCursorPrefix  = "c2s"
	searchCursorVersion = 1
	searchCursorTTL     = time.Hour
	searchCursorMaxLen  = 1024
)

// searchBackend is the one place the database engine matters.
type searchBackend interface {
	// matchWords keeps messages (alias m) that contain every term as a word
	// prefix (terms of one character must match a whole word).
	matchWords(q *gorm.DB, terms []string) *gorm.DB
	// withFile keeps messages (alias m) that list attachments. It is a cheap
	// pre-filter; withVisibleFile and the projection decide.
	withFile(q *gorm.DB) *gorm.DB
	// prepare runs before the page query in the same transaction and returns
	// what undoes it; the undo's error must fail the request.
	prepare(tx *gorm.DB, a *conversationScope, in messageSearch, after *searchPosition) (func() error, error)
}

// searchBackend picks the engine. On PostgreSQL the body fallback for rows
// the backfill has not reached stays in the query until the backfill job has
// seen every row (s.searchIndexed).
func (s *Server) searchBackend(db *gorm.DB) searchBackend {
	if db.Dialector.Name() == "postgres" {
		return postgresSearch{indexed: s.searchIndexed.Load()}
	}
	return likeSearch{}
}

// postgresSearch matches search_vector (migration 76, maintained by its
// trigger: to_tsvector('simple', coalesce(search_text, body))) through the
// GIN index communication_message_search_vector. Rows untouched since before
// migration 76 have no vector yet; until the backfill is complete they are
// matched on their body through communication_message_search (migration 7),
// so results are complete while indexing runs.
type postgresSearch struct {
	indexed bool
}

// match is the word condition on alias with its arguments.
func (p postgresSearch) match(alias string, terms []string) (string, []any) {
	query := postgresTSQuery(terms)
	if p.indexed {
		return alias + ".search_vector @@ to_tsquery('simple', ?)", []any{query}
	}
	return "(" + alias + ".search_vector @@ to_tsquery('simple', ?) OR (" + alias + ".search_vector IS NULL AND to_tsvector('simple', " + alias + ".body) @@ to_tsquery('simple', ?)))", []any{query, query}
}

func postgresTSQuery(terms []string) string {
	parts := make([]string, len(terms))
	for i, t := range terms {
		// Terms hold only letters, marks and digits (searchTokens), so they
		// cannot carry tsquery operators.
		parts[i] = t
		if utf8.RuneCountInString(t) > 1 {
			parts[i] += ":*"
		}
	}
	return strings.Join(parts, " & ")
}

func (p postgresSearch) matchWords(q *gorm.DB, terms []string) *gorm.DB {
	sql, args := p.match("m", terms)
	return q.Where(sql, args...)
}

func (postgresSearch) withFile(q *gorm.DB) *gorm.DB {
	return q.Where("m.media_ids::text NOT IN ('[]', 'null')")
}

// The plan probe reads the newest searchProbeWindow candidate rows (where a
// newest-first walk would start); with fewer than searchProbeDense matches
// among them the words count as sparse.
const (
	searchProbeWindow = 5000
	searchProbeDense  = 50
)

// prepare picks the plan for word searches. PostgreSQL estimates prefix
// queries (word:*) coarsely, so for a rare word it may walk the newest-first
// B-tree and filter every row of the company (measured: 220,000 rows, 280 ms
// at 1M messages; the whole table for a word that only matches old or
// invisible messages). For a common word the walk is right and stops early,
// while reading every match through the GIN index would not be (a bitmap
// of most of the table). A bounded probe tells the two apart: it reads the
// newest rows the walk would read first (same company, sender, room, upper
// date and keyset bounds) and counts matches. Dense words keep the
// planner's choice; for sparse words index and sequential scans are
// disabled for the page statement only, so the matches are read through the
// GIN index and sorted.
func (p postgresSearch) prepare(tx *gorm.DB, a *conversationScope, in messageSearch, after *searchPosition) (func() error, error) {
	none := func() error { return nil }
	if len(in.Terms) == 0 {
		return none, nil
	}
	window := tx.Table("messages AS m").Select("m.search_vector, m.body").
		Where("m.company_id = ? AND NOT m.removed", a.CompanyID)
	if in.Sender != "" {
		window = window.Where("m.sender_id = ?", in.Sender)
	}
	if in.Room != "" {
		window = window.Where("m.conversation_id = ?", in.Room)
	}
	if in.To != "" {
		window = window.Where("m.created_at < ?", in.To)
	}
	if after != nil {
		window = window.Where("(m.created_at < ? OR (m.created_at = ? AND m.id < ?))", after.Key, after.Key, after.ID)
	}
	window = window.Order("m.created_at DESC, m.id DESC").Limit(searchProbeWindow)
	var dense int64
	match, args := p.match("newest", in.Terms)
	if e := tx.Table("(?) AS newest", window).Where(match, args...).Count(&dense).Error; e != nil {
		return none, e
	}
	if dense >= searchProbeDense {
		return none, nil
	}
	set := func(value string) error {
		for _, setting := range []string{"enable_indexscan", "enable_seqscan"} {
			if e := tx.Exec("SET LOCAL " + setting + " TO " + value).Error; e != nil {
				return e
			}
		}
		return nil
	}
	if e := set("off"); e != nil {
		return none, e
	}
	// Back to the configured defaults before any further statement (the
	// per-room re-authorization); a failure fails the request.
	return func() error { return set("DEFAULT") }, nil
}

func (likeSearch) prepare(*gorm.DB, *conversationScope, messageSearch, *searchPosition) (func() error, error) {
	return func() error { return nil }, nil
}

// withVisibleFile keeps messages with at least one attachment in a state the
// room shows (shownMediaStates, shared with projectMessages) that has not
// expired a minute ago. It is a superset of what the projection shows (the
// projection also checks the exact expiry and that the message lists the
// attachment), so filtering in SQL never drops a match; findMessages then
// keeps only messages whose projection shows a file.
func withVisibleFile(q *gorm.DB, now time.Time) *gorm.DB {
	return q.Where("EXISTS (SELECT 1 FROM communication_media f WHERE f.company_id = m.company_id AND f.conversation_id = m.conversation_id AND f.message_id = m.id AND f.state IN ? AND f.expires_at > ?)",
		shownMediaStates, now.Add(-time.Minute).UTC().Format(time.RFC3339Nano))
}

// likeSearch is the SQLite (test and development) fallback with the same
// word-prefix semantics over the same word text.
type likeSearch struct{}

func (likeSearch) matchWords(q *gorm.DB, terms []string) *gorm.DB {
	for _, t := range terms {
		if utf8.RuneCountInString(t) > 1 {
			q = q.Where("(' ' || coalesce(m.search_text, lower(m.body))) LIKE ?", "% "+t+"%")
		} else {
			q = q.Where("(' ' || coalesce(m.search_text, lower(m.body)) || ' ') LIKE ?", "% "+t+" %")
		}
	}
	return q
}

func (likeSearch) withFile(q *gorm.DB) *gorm.DB {
	return q.Where("m.media_ids IS NOT NULL AND m.media_ids NOT IN ('[]', 'null')")
}

// messageSearch is a validated message query.
type messageSearch struct {
	Terms   []string
	Sender  string
	Room    string
	From    string // inclusive lower bound, UTC "2006-01-02T15:04:05"
	To      string // exclusive upper bound, same format
	HasFile bool
	Limit   int
}

// canonical identifies the query and filters a cursor was issued for.
func (q messageSearch) canonical() string {
	return strings.Join([]string{strings.Join(q.Terms, " "), q.Sender, q.Room, q.From, q.To, strconv.FormatBool(q.HasFile)}, "\x1f")
}

func (q messageSearch) filtered() bool {
	return q.Sender != "" || q.Room != "" || q.From != "" || q.To != "" || q.HasFile
}

const searchTimeLayout = "2006-01-02T15:04:05"

// searchBound parses a date (YYYY-MM-DD, a UTC day) or an RFC 3339 instant.
// A date as the upper bound includes that whole day.
func searchBound(raw string, upper bool) (string, error) {
	if raw == "" {
		return "", nil
	}
	if day, e := time.Parse("2006-01-02", raw); e == nil {
		if upper {
			day = day.AddDate(0, 0, 1)
		}
		return day.UTC().Format(searchTimeLayout), nil
	}
	instant, e := time.Parse(time.RFC3339, raw)
	if e != nil {
		return "", invalid("Use a date (YYYY-MM-DD) or a time with an offset for from and to.")
	}
	return instant.UTC().Format(searchTimeLayout), nil
}

func searchLimit(raw string, fallback int) (int, error) {
	if raw == "" {
		return fallback, nil
	}
	n, e := strconv.Atoi(raw)
	if e != nil || n < 1 || n > searchMaxLimit {
		return 0, invalid("Choose a page size between 1 and 50.")
	}
	return n, nil
}

// searchQueryText validates q and returns its words.
func searchQueryText(raw string) ([]string, error) {
	text := strings.TrimSpace(raw)
	if utf8.RuneCountInString(raw) > searchMaxQuery {
		return nil, invalid("Search text can have at most 200 characters.")
	}
	terms := searchTokens(text)
	seen := map[string]bool{}
	unique := []string{}
	for _, t := range terms {
		if !seen[t] {
			seen[t] = true
			unique = append(unique, t)
		}
	}
	if len(unique) > searchMaxTerms {
		return nil, invalid("Search for at most 8 words at a time.")
	}
	return unique, nil
}

func parseMessageSearch(r *http.Request) (messageSearch, error) {
	v := r.URL.Query()
	var q messageSearch
	var e error
	if q.Terms, e = searchQueryText(v.Get("q")); e != nil {
		return q, e
	}
	q.Sender, q.Room = strings.TrimSpace(v.Get("sender")), strings.TrimSpace(v.Get("room"))
	if len(q.Sender) > 80 || len(q.Room) > 80 {
		return q, invalid("Choose a valid person or room filter.")
	}
	if q.From, e = searchBound(strings.TrimSpace(v.Get("from")), false); e != nil {
		return q, e
	}
	if q.To, e = searchBound(strings.TrimSpace(v.Get("to")), true); e != nil {
		return q, e
	}
	if q.From != "" && q.To != "" && q.From >= q.To {
		return q, invalid("The start of the date range must be before its end.")
	}
	switch v.Get("hasFile") {
	case "", "false", "0":
	case "true", "1":
		q.HasFile = true
	default:
		return q, invalid("hasFile must be true or false.")
	}
	if q.Limit, e = searchLimit(v.Get("limit"), searchDefaultLimit); e != nil {
		return q, e
	}
	if len(q.Terms) == 0 && !q.filtered() {
		return q, invalid("Enter words to search for or choose a filter.")
	}
	return q, nil
}

// searchRow is a candidate message read by the scoped query.
type searchRow struct {
	ID             string
	ConversationID string
	SenderID       string
	Body           string
	Format         string
	Sequence       int64
	Revision       int64
	MediaIDs       string
	MentionIDs     string
	MentionAll     bool
	ReplyToID      string
	CreatedAt      string
	UpdatedAt      string
}

const searchRowColumns = "m.id, m.conversation_id, m.sender_id, m.body, m.format, m.sequence, m.revision, m.media_ids, m.mention_ids, m.mention_all, m.reply_to_id, m.created_at, m.updated_at"

// searchPosition is a keyset position: the sort key and id of the last row.
type searchPosition struct {
	Key string
	ID  string
}

// message is the candidate as a Message for projectMessages.
func (m searchRow) message() Message {
	return Message{ID: m.ID, ConversationID: m.ConversationID, SenderID: m.SenderID, Body: m.Body, Format: m.Format, Sequence: m.Sequence, Revision: m.Revision,
		MediaIDs: jsonIDs(m.MediaIDs), MentionIDs: jsonIDs(m.MentionIDs), MentionAll: m.MentionAll, ReplyToID: m.ReplyToID, CreatedAt: m.CreatedAt, UpdatedAt: m.UpdatedAt}
}

// findMessages returns one page of visible messages, newest first, as the
// room projects them (projectMessages: a reply keeps its parent only while
// the parent is visible to the caller, attachments only in a shown state),
// the position after it when a further candidate exists, and the room
// scopes that re-authorized the page.
func findMessages(tx *gorm.DB, backend searchBackend, a *conversationScope, in messageSearch, after *searchPosition) ([]Message, *searchPosition, map[string]*conversationScope, error) {
	scopes := map[string]*conversationScope{}
	if in.Room != "" {
		// A room filter is authorized like a room read and answers what the
		// room read answers: 404 for a room that is unknown or hidden from the
		// caller (the same answer either way), and T020's 403 room_banned for
		// a public channel the caller is banned from (its existence is
		// company-visible; T020.04 tells the banned person why).
		scope, e := conversationAccess(tx, a.UserID, a.CompanyID, in.Room)
		if e != nil {
			return nil, nil, nil, e
		}
		scopes[in.Room] = scope
	}
	rows := []searchRow{}
	restore, e := backend.prepare(tx, a, in, after)
	if e != nil {
		return nil, nil, nil, e
	}
	e = messageSearchStatement(tx, backend, a, in, after, time.Now()).Scan(&rows).Error
	if e2 := restore(); e == nil {
		e = e2
	}
	if e != nil {
		return nil, nil, nil, e
	}
	var next *searchPosition
	if len(rows) > in.Limit {
		rows = rows[:in.Limit]
		last := rows[len(rows)-1]
		next = &searchPosition{last.CreatedAt, last.ID}
	}
	// Re-authorize the page room by room with the room read rule itself.
	kept := rows[:0]
	for _, m := range rows {
		scope, seen := scopes[m.ConversationID]
		if !seen {
			s, e := conversationAccess(tx, a.UserID, a.CompanyID, m.ConversationID)
			var api *apiError
			// Not readable now (hidden, or a ban since the snapshot's SQL):
			// the row is dropped, the request does not fail.
			if e != nil && !(errors.As(e, &api) && (api.Status == 404 || api.Code == "room_banned")) {
				return nil, nil, nil, e
			}
			scope = s
			scopes[m.ConversationID] = s
		}
		if scope == nil || m.Sequence < scope.HistoryFromSequence {
			continue
		}
		kept = append(kept, m)
	}
	// Project the page room by room through the room's own projection, so a
	// result carries exactly what the room would show this caller.
	out := make([]Message, len(kept))
	byRoom := map[string][]int{}
	for i, m := range kept {
		out[i] = m.message()
		byRoom[m.ConversationID] = append(byRoom[m.ConversationID], i)
	}
	for room, indexes := range byRoom {
		batch := make([]Message, len(indexes))
		for j, i := range indexes {
			batch[j] = out[i]
		}
		for j, m := range projectMessages(tx, scopes[room], batch) {
			out[indexes[j]] = m
		}
	}
	if in.HasFile {
		shown := out[:0]
		for _, m := range out {
			if m.shownMedia > 0 {
				shown = append(shown, m)
			}
		}
		out = shown
	}
	return out, next, scopes, nil
}

// messageSearchStatement is the scoped page query: the visibility predicate
// (conversationAccess's rule), every filter and the keyset position precede
// ORDER BY and LIMIT, so the limit counts only visible rows.
func messageSearchStatement(tx *gorm.DB, backend searchBackend, a *conversationScope, in messageSearch, after *searchPosition, now time.Time) *gorm.DB {
	q := tx.Table("messages AS m").Select(searchRowColumns).
		Joins("JOIN conversations c ON c.company_id = m.company_id AND c.id = m.conversation_id").
		Joins("LEFT JOIN conversation_members cm ON cm.company_id = m.company_id AND cm.conversation_id = m.conversation_id AND cm.user_id = ? AND cm.active = ?", a.UserID, true).
		Where("m.company_id = ? AND NOT m.removed AND NOT m.content_purged", a.CompanyID).
		// T020: a full-history public channel the caller is not banned from
		// (publicFullReadSQL), or an active membership from its history floor
		// (a ban ends the membership); nothing for a from_join non-member.
		Where("("+publicFullReadSQL("c", "?")+" OR (cm.user_id IS NOT NULL AND m.sequence >= cm.history_from_sequence))", true, a.UserID)
	if len(in.Terms) > 0 {
		q = backend.matchWords(q, in.Terms)
	}
	if in.Sender != "" {
		q = q.Where("m.sender_id = ?", in.Sender)
	}
	if in.Room != "" {
		q = q.Where("m.conversation_id = ?", in.Room)
	}
	if in.From != "" {
		q = q.Where("m.created_at >= ?", in.From)
	}
	if in.To != "" {
		q = q.Where("m.created_at < ?", in.To)
	}
	if in.HasFile {
		q = withVisibleFile(backend.withFile(q), now)
	}
	if after != nil {
		q = q.Where("(m.created_at < ? OR (m.created_at = ? AND m.id < ?))", after.Key, after.Key, after.ID)
	}
	return q.Order("m.created_at DESC, m.id DESC").Limit(in.Limit + 1)
}

// messageSearchHit is one result: the current revision only.
type messageSearchHit struct {
	ID             string   `json:"id"`
	ConversationID string   `json:"conversationId"`
	SenderID       string   `json:"senderId"`
	Sequence       int64    `json:"sequence"`
	Revision       int64    `json:"revision"`
	Body           string   `json:"body"`
	Format         string   `json:"format,omitempty"`
	MentionIDs     []string `json:"mentionIds"`
	MentionAll     bool     `json:"mentionAll"`
	ReplyToID      string   `json:"replyToId,omitempty"`
	HasFile        bool     `json:"hasFile"`
	CreatedAt      string   `json:"createdAt"`
	UpdatedAt      string   `json:"updatedAt"`
	// Automation (T050): the workflow that posted the message, if any.
	Automation *MessageAutomation `json:"automation,omitempty"`
	// External labels an author from outside the company (T052).
	External *ExternalAuthor `json:"external,omitempty"`
}

// searchRoomHit describes a room in results and in room discovery. It
// carries only what any reader of that room may see.
type searchRoomHit struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Kind     string `json:"kind"`
	Public   bool   `json:"public"`
	Archived bool   `json:"archived"`
	Topic    string `json:"topic,omitempty"`
	Icon     string `json:"icon,omitempty"`
	SpaceID  string `json:"spaceId,omitempty"`
	Joined   bool   `json:"joined"`
}

func jsonIDs(raw string) []string {
	out := []string{}
	if raw != "" {
		_ = json.Unmarshal([]byte(raw), &out)
	}
	if out == nil {
		out = []string{}
	}
	return out
}

func (s *Server) searchMessagesV2(w http.ResponseWriter, r *http.Request) error {
	in, e := parseMessageSearch(r)
	if e != nil {
		return e
	}
	hits := []messageSearchHit{}
	rooms := []searchRoomHit{}
	next := ""
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		after, e := s.parseSearchCursor(a, r.URL.Query().Get("cursor"), "messages", in.canonical())
		if e != nil {
			return e
		}
		rows, more, scopes, e := findMessages(tx, s.searchBackend(tx), a, in, after)
		if e != nil {
			return e
		}
		listed := map[string]bool{}
		for _, m := range rows {
			// m is projected: replyToId only for a visible parent, files only
			// in a state the room shows.
			hits = append(hits, messageSearchHit{ID: m.ID, ConversationID: m.ConversationID, SenderID: m.SenderID, Sequence: m.Sequence, Revision: m.Revision, Body: m.Body, Format: m.Format, MentionIDs: m.MentionIDs, MentionAll: m.MentionAll, ReplyToID: m.ReplyToID, HasFile: m.shownMedia > 0, CreatedAt: m.CreatedAt, UpdatedAt: m.UpdatedAt, Automation: m.Automation, External: m.External})
			if !listed[m.ConversationID] {
				listed[m.ConversationID] = true
				scope := scopes[m.ConversationID]
				rooms = append(rooms, roomHit(scope.Conversation, scope.Joined))
			}
		}
		if more != nil {
			next = s.signSearchCursor(a, "messages", in.canonical(), *more)
		}
		return nil
	})
	if e != nil {
		return e
	}
	w.Header().Set("Cache-Control", "no-store")
	// The query is not echoed: clients derive the highlight words from their
	// own text with the shared rule (search.ts searchTerms).
	out := map[string]any{"results": hits, "rooms": rooms}
	if next != "" {
		out["nextCursor"] = next
	}
	return respond(w, 200, out)
}

func roomHit(c Conversation, joined bool) searchRoomHit {
	h := searchRoomHit{ID: c.ID, Title: c.Title, Kind: c.Kind, Public: c.Public, Archived: c.Archived, Topic: c.Topic, Icon: c.Icon, Joined: joined}
	if c.SpaceID != nil {
		h.SpaceID = *c.SpaceID
	}
	return h
}

// searchCommunication is the legacy endpoint (A20): q only, first 100
// results, full message projection. It keeps its response shape and runs on
// the T023 core, so it gains the same index and visibility rules.
func (s *Server) searchCommunication(w http.ResponseWriter, r *http.Request) error {
	text := strings.TrimSpace(r.URL.Query().Get("q"))
	if !clean(text, searchMaxQuery) {
		return invalid("Search requires 1–200 characters.")
	}
	terms, e := searchQueryText(text)
	if e != nil {
		return e
	}
	rows := []Message{}
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if len(terms) == 0 {
			return nil // punctuation only: nothing can match
		}
		found, _, scopes, e := findMessages(tx, s.searchBackend(tx), a, messageSearch{Terms: terms, Limit: legacySearchLimit}, nil)
		if e != nil || len(found) == 0 {
			return e
		}
		ids := make([]string, len(found))
		for i, hit := range found {
			ids[i] = hit.ID
		}
		full := []Message{}
		if e := tx.Where("company_id = ? AND id IN ?", a.CompanyID, ids).Find(&full).Error; e != nil {
			return e
		}
		byID := map[string]Message{}
		for _, m := range full {
			byID[m.ID] = m
		}
		for _, hit := range found {
			if m, ok := byID[hit.ID]; ok && !m.Removed {
				rows = append(rows, projectMessage(tx, scopes[hit.ConversationID], m))
			}
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"messages": rows})
}

// roomSearchVisible is the discovery rule: rooms the caller is an active
// member of (any kind, archived included), plus public channels that are not
// archived. A private room never appears to a non-member.
func (s *Server) searchRoomsV2(w http.ResponseWriter, r *http.Request) error {
	terms, e := searchQueryText(r.URL.Query().Get("q"))
	if e != nil {
		return e
	}
	limit, e := searchLimit(r.URL.Query().Get("limit"), searchDefaultLimit)
	if e != nil {
		return e
	}
	canonical := "rooms\x1f" + strings.Join(terms, " ")
	hits := []searchRoomHit{}
	next := ""
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		after, e := s.parseSearchCursor(a, r.URL.Query().Get("cursor"), "rooms", canonical)
		if e != nil {
			return e
		}
		type roomRow struct {
			Conversation
			Joined  bool
			SortKey string
		}
		q := tx.Table("conversations AS c").Select("c.*, (cm.user_id IS NOT NULL) AS joined, lower(c.title) AS sort_key").
			Joins("LEFT JOIN conversation_members cm ON cm.company_id = c.company_id AND cm.conversation_id = c.id AND cm.user_id = ? AND cm.active = ?", a.UserID, true).
			// T020: public channels are discoverable unless the caller is
			// banned from them (publicVisibleSQL; from_join included, it can
			// be joined).
			Where("c.company_id = ? AND (cm.user_id IS NOT NULL OR ("+publicVisibleSQL("c", "?")+" AND c.kind = ? AND c.archived = ?))", a.CompanyID, true, a.UserID, "channel", false)
		if len(terms) > 0 {
			// Every word must appear in the title or topic, or (for a direct
			// message or group) in the name of another current participant.
			for _, t := range terms {
				like := "%" + escapeLike(t) + "%"
				q = q.Where("(lower(c.title) LIKE ? ESCAPE '\\' OR lower(c.topic) LIKE ? ESCAPE '\\' OR (c.kind <> ? AND EXISTS (SELECT 1 FROM conversation_members p JOIN users u ON u.id = p.user_id WHERE p.company_id = c.company_id AND p.conversation_id = c.id AND p.active = ? AND p.user_id <> ? AND lower(u.name) LIKE ? ESCAPE '\\')))", like, like, "channel", true, a.UserID, like)
			}
		}
		if after != nil {
			q = q.Where("(lower(c.title) > ? OR (lower(c.title) = ? AND c.id > ?))", after.Key, after.Key, after.ID)
		}
		rows := []roomRow{}
		if e := q.Order("lower(c.title), c.id").Limit(limit + 1).Scan(&rows).Error; e != nil {
			return e
		}
		if len(rows) > limit {
			rows = rows[:limit]
			last := rows[len(rows)-1]
			next = s.signSearchCursor(a, "rooms", canonical, searchPosition{last.SortKey, last.ID})
		}
		for _, row := range rows {
			hits = append(hits, roomHit(row.Conversation, row.Joined))
		}
		return nil
	})
	if e != nil {
		return e
	}
	w.Header().Set("Cache-Control", "no-store")
	out := map[string]any{"rooms": hits}
	if next != "" {
		out["nextCursor"] = next
	}
	return respond(w, 200, out)
}

// personHit is the directory entry every active company member may see.
type personHit struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Title string `json:"title,omitempty"`
}

// searchPeopleV2 searches the caller's company directory: active members of
// this company whose account is not suspended, by name.
func (s *Server) searchPeopleV2(w http.ResponseWriter, r *http.Request) error {
	terms, e := searchQueryText(r.URL.Query().Get("q"))
	if e != nil {
		return e
	}
	limit, e := searchLimit(r.URL.Query().Get("limit"), searchDefaultLimit)
	if e != nil {
		return e
	}
	canonical := "people\x1f" + strings.Join(terms, " ")
	hits := []personHit{}
	next := ""
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		after, e := s.parseSearchCursor(a, r.URL.Query().Get("cursor"), "people", canonical)
		if e != nil {
			return e
		}
		type personRow struct {
			ID      string
			Name    string
			Title   string
			SortKey string
		}
		q := tx.Table("memberships AS mb").Select("u.id, u.name, mb.title, lower(u.name) AS sort_key").
			Joins("JOIN users u ON u.id = mb.user_id").
			Where("mb.company_id = ? AND mb.active = ? AND u.suspended = ?", a.CompanyID, true, false)
		for _, t := range terms {
			q = q.Where("lower(u.name) LIKE ? ESCAPE '\\'", "%"+escapeLike(t)+"%")
		}
		if after != nil {
			q = q.Where("(lower(u.name) > ? OR (lower(u.name) = ? AND u.id > ?))", after.Key, after.Key, after.ID)
		}
		rows := []personRow{}
		if e := q.Order("lower(u.name), u.id").Limit(limit + 1).Scan(&rows).Error; e != nil {
			return e
		}
		if len(rows) > limit {
			rows = rows[:limit]
			last := rows[len(rows)-1]
			next = s.signSearchCursor(a, "people", canonical, searchPosition{last.SortKey, last.ID})
		}
		for _, row := range rows {
			hits = append(hits, personHit{ID: row.ID, Name: row.Name, Title: row.Title})
		}
		return nil
	})
	if e != nil {
		return e
	}
	w.Header().Set("Cache-Control", "no-store")
	out := map[string]any{"people": hits}
	if next != "" {
		out["nextCursor"] = next
	}
	return respond(w, 200, out)
}

// meetingSearchHit is one meeting (a series is one hit) with the date to show:
// the running or next one, else the last one.
type meetingSearchHit struct {
	ID             string `json:"id"`
	OccurrenceID   string `json:"occurrenceId"`
	ConversationID string `json:"conversationId"`
	Title          string `json:"title"`
	Kind           string `json:"kind"`
	CallKind       string `json:"callKind"`
	Recurring      bool   `json:"recurring"`
	OrganizerID    string `json:"organizerId"`
	StartAt        string `json:"startAt"`
	EndAt          string `json:"endAt"`
	TimeZone       string `json:"timeZone"`
	Status         string `json:"status"`
	InvitedCount   int    `json:"invitedCount"`
}

// searchMeetingsV2 finds meetings by the words of their title. It shows what
// the calendar (listMeetings) shows and uses the same checks: the caller is
// invited, or could take over a meeting that lost its organizer, and can open
// the room right now. A meeting the caller only could see in a room is not
// found, exactly as it is not in their calendar.
func (s *Server) searchMeetingsV2(w http.ResponseWriter, r *http.Request) error {
	terms, e := searchQueryText(r.URL.Query().Get("q"))
	if e != nil {
		return e
	}
	if len(terms) == 0 {
		return invalid("Enter words to search for.")
	}
	limit, e := searchLimit(r.URL.Query().Get("limit"), searchDefaultLimit)
	if e != nil {
		return e
	}
	canonical := "meetings\x1f" + strings.Join(terms, " ")
	now := s.meetingNow()
	hits := []meetingSearchHit{}
	next := ""
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		after, e := s.parseSearchCursor(a, r.URL.Query().Get("cursor"), "meetings", canonical)
		if e != nil {
			return e
		}
		titled := func(q *gorm.DB, column string) *gorm.DB {
			for _, t := range terms {
				q = q.Where("lower("+column+") LIKE ? ESCAPE '\\'", "%"+escapeLike(t)+"%")
			}
			return q
		}
		// The recovery rule of the calendar: meetings of someone else that
		// still have a date to come.
		var candidates []ConnectMeeting
		if e := titled(tx, "title").Where("company_id=? AND state=? AND next_series_id='' AND organizer_id<>? AND EXISTS (SELECT 1 FROM connect_meeting_occurrences o WHERE o.company_id=connect_meetings.company_id AND o.meeting_id=connect_meetings.id AND o.state=? AND o.end_at>? AND NOT EXISTS (SELECT 1 FROM connect_meeting_controls c WHERE c.company_id=o.company_id AND c.occurrence_id=o.id AND c.ended_at IS NOT NULL))",
			a.CompanyID, meetingScheduled, a.UserID, meetingScheduled, now).Find(&candidates).Error; e != nil {
			return e
		}
		scopes := map[string]*conversationScope{}
		_, recoveryIDs, e := recoverableMeetings(tx, a, candidates, scopes)
		if e != nil {
			return e
		}
		matching := func() *gorm.DB {
			return titled(tx.Table("connect_meetings AS m"), "m.title").
				Where("m.company_id=? AND (m.id IN ? OR EXISTS (SELECT 1 FROM connect_meeting_invitees i WHERE i.company_id=m.company_id AND i.meeting_id=m.id AND i.user_id=?))", a.CompanyID, recoveryIDs, a.UserID).
				Where("EXISTS (SELECT 1 FROM connect_meeting_occurrences o WHERE o.company_id=m.company_id AND o.meeting_id=m.id AND o.state<>?)", meetingRemoved)
		}
		var rooms []string
		if e := matching().Distinct("m.conversation_id").Order("m.conversation_id").Pluck("m.conversation_id", &rooms).Error; e != nil {
			return e
		}
		readable, e := readableMeetingRooms(tx, a, rooms, scopes)
		if e != nil || len(readable) == 0 {
			return e
		}
		type meetingRow struct {
			ConnectMeeting
			SortKey string
		}
		q := matching().Select("m.*, lower(m.title) AS sort_key").Where("m.conversation_id IN ?", readable)
		if after != nil {
			q = q.Where("(lower(m.title) > ? OR (lower(m.title) = ? AND m.id > ?))", after.Key, after.Key, after.ID)
		}
		rows := []meetingRow{}
		if e := q.Order("lower(m.title), m.id").Limit(limit + 1).Scan(&rows).Error; e != nil {
			return e
		}
		if len(rows) > limit {
			rows = rows[:limit]
			last := rows[len(rows)-1]
			next = s.signSearchCursor(a, "meetings", canonical, searchPosition{last.SortKey, last.ID})
		}
		ids := make([]string, 0, len(rows))
		for _, row := range rows {
			ids = append(ids, row.ID)
		}
		dates, e := meetingSearchDates(tx, a.CompanyID, ids, now)
		if e != nil {
			return e
		}
		people, e := invitedCounts(tx, a.CompanyID, ids)
		if e != nil {
			return e
		}
		for _, row := range rows {
			date := dates[row.ID]
			hits = append(hits, meetingSearchHit{ID: row.ID, OccurrenceID: date.ID, ConversationID: row.ConversationID, Title: row.Title, Kind: row.Kind, CallKind: row.CallKind,
				Recurring: row.RRule != "", OrganizerID: row.OrganizerID, StartAt: date.StartAt.UTC().Format(time.RFC3339), EndAt: date.EndAt.UTC().Format(time.RFC3339),
				TimeZone: date.TimeZone, Status: date.status, InvitedCount: people[row.ID]})
		}
		return nil
	})
	if e != nil {
		return e
	}
	w.Header().Set("Cache-Control", "no-store")
	out := map[string]any{"meetings": hits}
	if next != "" {
		out["nextCursor"] = next
	}
	return respond(w, 200, out)
}

type meetingSearchDate struct {
	ConnectMeetingOccurrence
	status string
}

// meetingSearchDates picks one date per meeting: the first that is not over or
// cancelled, else the last one.
func meetingSearchDates(tx *gorm.DB, companyID string, meetings []string, now time.Time) (map[string]meetingSearchDate, error) {
	out := map[string]meetingSearchDate{}
	if len(meetings) == 0 {
		return out, nil
	}
	var controls []ConnectMeetingControl
	if e := tx.Where("company_id=? AND meeting_id IN ? AND ended_at IS NOT NULL", companyID, meetings).Find(&controls).Error; e != nil {
		return nil, e
	}
	ended := map[string]*time.Time{}
	for _, control := range controls {
		ended[control.OccurrenceID] = control.EndedAt
	}
	var occurrences []ConnectMeetingOccurrence
	if e := tx.Where("company_id=? AND meeting_id IN ? AND state<>?", companyID, meetings, meetingRemoved).Order("start_at, id").Find(&occurrences).Error; e != nil {
		return nil, e
	}
	found := map[string]bool{}
	for _, o := range occurrences {
		if found[o.MeetingID] {
			continue
		}
		found[o.MeetingID] = occurrenceActive(o, ended[o.ID], now)
		out[o.MeetingID] = meetingSearchDate{o, occurrenceLifecycle(o, ended[o.ID], now)}
	}
	return out, nil
}

func escapeLike(s string) string {
	return strings.NewReplacer("\\", "\\\\", "%", "\\%", "_", "\\_").Replace(s)
}

// Search cursors (T023, the T016 model): "c2s.<payload>.<mac>", payload the
// base64url JSON of searchCursorClaims, mac HMAC-SHA256 under a key derived
// from the replay-cursor key with its own label. A cursor is bound to the
// company, user, session, company access epoch, result kind and the exact
// query and filters (as an HMAC tag, so the query text is not in the
// cursor), and expires after searchCursorTTL. It only says where the next
// page starts: visibility is evaluated again for every page. Any mismatch is
// 409 refetch_required with a reason, and the client starts the search over.
type searchCursorClaims struct {
	Version int    `json:"v"`
	Company string `json:"c"`
	User    string `json:"u"`
	Session string `json:"s"`
	Access  int64  `json:"a"`
	Kind    string `json:"k"`
	Query   string `json:"q"`
	Key     string `json:"p"`
	ID      string `json:"i"`
	Issued  int64  `json:"t"`
}

func (s *Server) searchKey() []byte {
	mac := hmac.New(sha256.New, s.replayKey)
	mac.Write([]byte("schach connect search cursor v1"))
	return mac.Sum(nil)
}

func (s *Server) searchMAC(label, payload string) string {
	mac := hmac.New(sha256.New, s.searchKey())
	mac.Write([]byte(label + "\x00" + payload))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (s *Server) searchQueryTag(canonical string) string {
	return s.searchMAC("query", canonical)[:22]
}

func (s *Server) signSearchCursor(a *conversationScope, kind, canonical string, at searchPosition) string {
	b, _ := json.Marshal(searchCursorClaims{
		Version: searchCursorVersion, Company: a.CompanyID, User: a.UserID, Session: s.sessionTag(a.sessionHash),
		Access: a.AccessEpoch, Kind: kind, Query: s.searchQueryTag(canonical), Key: at.Key, ID: at.ID, Issued: time.Now().Unix(),
	})
	payload := base64.RawURLEncoding.EncodeToString(b)
	return searchCursorPrefix + "." + payload + "." + s.searchMAC("cursor", searchCursorPrefix+"."+payload)
}

// parseSearchCursor verifies a cursor against the request that was just
// authorized; nil means the first page.
func (s *Server) parseSearchCursor(a *conversationScope, raw, kind, canonical string) (*searchPosition, error) {
	if raw == "" {
		return nil, nil
	}
	reject := func(reason string) (*searchPosition, error) { return nil, &replayRejection{reason} }
	parts := strings.Split(raw, ".")
	if len(raw) > searchCursorMaxLen || len(parts) != 3 || parts[0] != searchCursorPrefix {
		return nil, invalid("Invalid search cursor.")
	}
	if !hmac.Equal([]byte(s.searchMAC("cursor", searchCursorPrefix+"."+parts[1])), []byte(parts[2])) {
		return reject(replayCursorInvalid)
	}
	b, e := base64.RawURLEncoding.DecodeString(parts[1])
	var c searchCursorClaims
	if e != nil || json.Unmarshal(b, &c) != nil || c.Version != searchCursorVersion || c.ID == "" {
		return reject(replayCursorInvalid)
	}
	switch {
	case c.Company != a.CompanyID || c.User != a.UserID || c.Kind != kind:
		return reject(replayCursorScope)
	case a.sessionHash == "" || c.Session != s.sessionTag(a.sessionHash):
		return reject(replayCursorSession)
	case c.Access != a.AccessEpoch:
		return reject(replayAccessChanged)
	case !hmac.Equal([]byte(c.Query), []byte(s.searchQueryTag(canonical))):
		return reject(replayCursorScope)
	}
	now, issued := time.Now(), time.Unix(c.Issued, 0)
	if now.Sub(issued) > searchCursorTTL || issued.After(now.Add(replayClockSkew)) {
		return reject(replayCursorExpired)
	}
	return &searchPosition{c.Key, c.ID}, nil
}

func (s *Server) searchRoutes() {
	s.route("GET /api/companies/{cid}/connect/v2/search/messages", s.searchMessagesV2)
	s.route("GET /api/companies/{cid}/connect/v2/search/rooms", s.searchRoomsV2)
	s.route("GET /api/companies/{cid}/connect/v2/search/people", s.searchPeopleV2)
	s.route("GET /api/companies/{cid}/connect/v2/search/meetings", s.searchMeetingsV2)
}
