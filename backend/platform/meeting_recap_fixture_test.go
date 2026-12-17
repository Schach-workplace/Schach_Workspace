package platform

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"
)

// fakeTranscripts implements TranscriptSource in memory with one transcript,
// following T045's rules: people of the meeting (here everyone in the room
// but those denied) and company admins may read it, withdrawn segments are
// listed without text, and Current gives a reason once it is gone.
type fakeTranscripts struct {
	mu      sync.Mutex
	current TranscriptSnapshot
	company string
	gone    string          // reason, once deleted or expired
	denied  map[string]bool // people who did not take part
	minSeq  int64           // the transcript's room history sequence (0: none)
}

func (f *fakeTranscripts) readable(a *conversationScope) bool {
	return a.CompanyID == f.company && a.Conversation.ID == f.current.ConversationID && f.gone == "" && (f.minSeq == 0 || f.minSeq >= a.HistoryFromSequence) &&
		(!f.denied[a.UserID] || leadership(a.CompanyRole))
}

func (f *fakeTranscripts) ForCall(_ *gorm.DB, a *conversationScope, callID string) ([]TranscriptSnapshot, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if callID != f.current.CallID || !f.readable(a) {
		return nil, nil
	}
	header := f.current
	header.Segments = nil
	return []TranscriptSnapshot{header}, nil
}

func (f *fakeTranscripts) CanRead(_ *gorm.DB, a *conversationScope, transcriptID string) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return transcriptID == f.current.ID && f.readable(a), nil
}

// Participants: everyone in the company but those denied; T046 itself checks
// who has access to the room.
func (f *fakeTranscripts) Participants(tx *gorm.DB, companyID, transcriptID string) ([]string, int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if companyID != f.company || transcriptID != f.current.ID || f.gone != "" {
		return nil, 0, nil
	}
	var ids []string
	if e := tx.Model(&Membership{}).Where("company_id=?", companyID).Pluck("user_id", &ids).Error; e != nil {
		return nil, 0, e
	}
	people := []string{}
	for _, id := range ids {
		if !f.denied[id] {
			people = append(people, id)
		}
	}
	if f.minSeq == 0 {
		return people, math.MaxInt64, nil
	}
	return people, f.minSeq, nil
}

func (f *fakeTranscripts) Current(_ *gorm.DB, companyID, transcriptID string) (TranscriptSnapshot, string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if transcriptID == "cap_broken" {
		return TranscriptSnapshot{}, "", errors.New("broken store")
	}
	if companyID != f.company || transcriptID != f.current.ID {
		return TranscriptSnapshot{}, recapSourceDeleted, nil
	}
	if f.gone != "" {
		return TranscriptSnapshot{}, f.gone, nil
	}
	out := f.current
	out.Segments = append([]TranscriptSegment(nil), f.current.Segments...)
	return out, "", nil
}

// AuditRead does what T045's auditTranscriptRead does: the reader rule again
// (uniform 404), then one audit row for a company admin's read.
func (f *fakeTranscripts) AuditRead(tx *gorm.DB, a *conversationScope, transcriptID string) error {
	// T045's transcriptAccess: a company admin's access does not depend on
	// the room or its history window.
	f.mu.Lock()
	admin := captionAdminReader(a) && a.CompanyID == f.company && transcriptID == f.current.ID && f.gone == ""
	f.mu.Unlock()
	if ok, _ := f.CanRead(tx, a, transcriptID); !ok && !admin {
		return missing()
	}
	if !captionAdminReader(a) {
		return nil
	}
	return connectAudit(tx, a.CompanyID, a.UserID, "call:"+f.current.CallID, "connect_call_transcript_read", nil, map[string]any{"sessionId": transcriptID})
}

func (f *fakeTranscripts) change(id string, fn func(*TranscriptSegment)) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for i := range f.current.Segments {
		if f.current.Segments[i].SegmentID == id {
			fn(&f.current.Segments[i])
		}
	}
}

// correct, withdraw and remove are what T045's writers do.
func (f *fakeTranscripts) correct(id, text string) {
	f.change(id, func(s *TranscriptSegment) {
		s.Revision++
		s.Text, s.TextHash = text, transcriptTextHash(text)
	})
}

func (f *fakeTranscripts) withdraw(id string) {
	f.change(id, func(s *TranscriptSegment) { s.Text, s.TextHash, s.ConsentState = "", "", transcriptConsentWithdrawn })
}

func (f *fakeTranscripts) remove(reason string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.gone = reason
}

func newFakeTranscripts(cid, room, call, host string, segments ...TranscriptSegment) *fakeTranscripts {
	started := time.Now().UTC().Add(-time.Hour)
	ended, expires := started.Add(30*time.Minute), started.Add(90*24*time.Hour)
	f := &fakeTranscripts{company: cid, denied: map[string]bool{}, current: TranscriptSnapshot{ID: "cap_1", CallID: call, ConversationID: room, OccurrenceID: "occ_1", RequestedBy: host, State: "ended", Complete: true, Revision: 1, StartedAt: started, EndedAt: &ended, ExpiresAt: &expires}}
	for i, seg := range segments {
		seg.Sequence, seg.SessionID, seg.CallID, seg.OccurrenceID = int64(i+1), "cap_1", call, "occ_1"
		f.current.Segments = append(f.current.Segments, seg)
	}
	return f
}

func testSegment(id string, start int64, speaker, text string) TranscriptSegment {
	return TranscriptSegment{SegmentID: id, Revision: 1, SpeakerID: speaker, StartMS: start, EndMS: start + 4000, Text: text, TextHash: transcriptTextHash(text), ConsentState: transcriptConsentGranted}
}

// fakeRecapModel answers with a fixed raw body, or a useful default, and
// keeps what it was asked. With a limit it refuses longer input, like a
// model whose context is full.
type fakeRecapModel struct {
	mu       sync.Mutex
	raw      string
	answer   func(GroundedInput) string
	limit    int
	in       []GroundedInput
	accepted []GroundedInput
}

func (m *fakeRecapModel) Generate(_ context.Context, in GroundedInput) (ProviderOutput, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.in = append(m.in, in)
	size := 0
	for _, source := range in.Sources {
		size += len(source.Text)
	}
	if m.limit > 0 && size > m.limit {
		return ProviderOutput{}, intelligenceError(422, "source_too_large")
	}
	m.accepted = append(m.accepted, in)
	raw := m.raw
	if m.answer != nil {
		raw = m.answer(in)
	}
	if raw == "" {
		raw = `{"summary":[{"text":"The team agreed the launch plan.","sourceKeys":["t1"],"confidence":"supported"}],"actionItems":[` +
			`{"title":"Send the launch plan","description":"Share it with the client.","sourceKeys":["t1","t2"],"unresolved":["owner"]},` +
			`{"title":"Book the venue","description":"","sourceKeys":["t3"],"unresolved":["owner","dueDate"]}]}`
	}
	return ProviderOutput{Raw: json.RawMessage(raw)}, nil
}

type recapFixture struct {
	t               *testing.T
	s               *Server
	src             *fakeTranscripts
	model           *fakeRecapModel
	cid, room, call string
	owner, member   string
	ownerC, memberC *http.Cookie
	outsider        string
	outsiderC       *http.Cookie
	root            string
}

func newRecapFixture(t *testing.T) *recapFixture {
	t.Helper()
	s, c, cid, owner, uid, mc := conversationFixture(t)
	configureTestLiveKit(s, newMatrixLiveKit(t).server.URL)
	f := &recapFixture{t: t, s: s, cid: cid, owner: owner, member: uid, ownerC: c, memberC: mc, model: &fakeRecapModel{}}
	f.outsider = addPerson(t, s, c, cid, "recap-outsider@example.com", "member")
	f.outsiderC = login(t, s, "recap-outsider@example.com")
	f.room = newConversation(t, s, c, cid, []string{owner, uid}, "group")
	f.call = financeOK(t, s, "POST", "/api/companies/"+cid+"/conversations/"+f.room+"/calls", map[string]any{"kind": "audio", "retryKey": "recap"}, c)["id"].(string)
	f.src = newFakeTranscripts(cid, f.room, f.call, owner,
		testSegment("seg_1", 65000, owner, "We agreed the launch plan."),
		testSegment("seg_2", 70000, uid, "I will send the plan to the client."),
		testSegment("seg_3", 125000, uid, "Someone should book the venue."),
		testSegment("seg_4", 200000, owner, "Unselected private aside."),
	)
	s.opts.Transcripts = f.src
	s.opts.Intelligence = &IntelligenceConfig{Summary: f.model, Identity: ProviderIdentity{Name: "fixture", Version: "1"}}
	f.root = "/api/companies/" + cid + "/calls/" + f.call
	return f
}

func recapSelectionBody(src *fakeTranscripts, key string, ids ...string) map[string]any {
	chosen := []map[string]any{}
	for _, seg := range src.current.Segments {
		if containsString(ids, seg.SegmentID) {
			chosen = append(chosen, map[string]any{"segmentId": seg.SegmentID, "revision": seg.Revision, "textHash": seg.TextHash})
		}
	}
	return map[string]any{"retryKey": key, "transcriptId": src.current.ID, "segments": chosen, "optIn": map[string]any{"accepted": true, "policyVersion": intelligencePolicy}}
}

func (f *recapFixture) selection(key string, ids ...string) map[string]any {
	return recapSelectionBody(f.src, key, ids...)
}

// changed is what a transcript writer calls in its own transaction.
func (f *recapFixture) changed(tx *gorm.DB, ids []string, reason string) error {
	return recapTranscriptHook(f.src)(tx, f.cid, "cap_1", ids, reason)
}

func (f *recapFixture) run() {
	f.t.Helper()
	lease, e := f.s.claimIntelligence(f.t.Context())
	if e != nil || lease == nil {
		f.t.Fatalf("no recap job to run: %v", e)
	}
	_ = f.s.runIntelligenceLease(f.t.Context(), *lease)
}

func (f *recapFixture) get(id string, c *http.Cookie) map[string]any {
	f.t.Helper()
	return financeOK(f.t, f.s, "GET", f.root+"/recaps/"+id, nil, c)["recap"].(map[string]any)
}

// draft creates and generates a recap of segments 1-3.
func (f *recapFixture) draft(key string) map[string]any {
	f.t.Helper()
	st, b, w := req(f.t, f.s, "POST", f.root+"/recaps", f.selection(key, "seg_1", "seg_2", "seg_3"), f.ownerC)
	if st != 202 {
		f.t.Fatal(st, w.Body.String())
	}
	f.run()
	v := f.get(b["recap"].(map[string]any)["id"].(string), f.ownerC)
	if v["state"] != "draft" || v["draft"] == nil {
		f.t.Fatalf("no draft: %v", v)
	}
	return v
}

// recapReviewBody is what the author submits: the draft, with an owner per item.
func recapReviewBody(v map[string]any, owner string, recipients ...string) map[string]any {
	draft := v["draft"].(map[string]any)
	summary := []map[string]any{}
	for _, raw := range asList(draft["summary"]) {
		line := raw.(map[string]any)
		summary = append(summary, map[string]any{"text": line["text"], "segmentIds": line["segmentIds"]})
	}
	items := []map[string]any{}
	for _, raw := range asList(draft["actionItems"]) {
		item := raw.(map[string]any)
		items = append(items, map[string]any{"title": item["title"], "description": item["description"], "segmentIds": item["segmentIds"], "ownerId": owner})
	}
	if recipients == nil {
		recipients = []string{}
	}
	basis := map[string]any{}
	for k, x := range draft["basis"].(map[string]any) {
		basis[k] = x
	}
	return map[string]any{"intelligenceBasis": basis, "summary": summary, "items": items, "recipientIds": recipients}
}

func (f *recapFixture) review(v map[string]any, recipients ...string) map[string]any {
	return recapReviewBody(v, f.member, recipients...)
}

func (f *recapFixture) approveBody(v map[string]any, recipients ...string) (string, map[string]any) {
	f.t.Helper()
	id := v["id"].(string)
	body := f.review(v, recipients...)
	p := financeOK(f.t, f.s, "POST", f.root+"/recaps/"+id+"/preview", body, f.ownerC)
	if p["reviewHash"] == "" || len(asList(p["blockedUserIds"])) != 0 {
		f.t.Fatalf("preview %v", p)
	}
	body["intelligenceBasis"].(map[string]any)["reviewHash"] = p["reviewHash"]
	body["approved"] = true
	return id, body
}

func (f *recapFixture) approve(v map[string]any, recipients ...string) map[string]any {
	f.t.Helper()
	id, body := f.approveBody(v, recipients...)
	return financeOK(f.t, f.s, "POST", f.root+"/recaps/"+id+"/approve", body, f.ownerC)["recap"].(map[string]any)
}

func (f *recapFixture) itemPath(recap map[string]any, n int) string {
	return f.root + "/recaps/" + recap["id"].(string) + "/items/" + asList(recap["items"])[n].(map[string]any)["id"].(string)
}

func (f *recapFixture) task(recap map[string]any, n int) (int, map[string]any) {
	f.t.Helper()
	st, p, _ := req(f.t, f.s, "POST", f.itemPath(recap, n)+"/task-preview", nil, f.ownerC)
	if st != 200 {
		return st, p
	}
	hash, _ := p["reviewHash"].(string)
	st, b, _ := req(f.t, f.s, "POST", f.itemPath(recap, n)+"/task", map[string]any{"reviewHash": hash, "confirmAudience": true}, f.ownerC)
	return st, b
}

func (f *recapFixture) count(model any, query string, args ...any) int64 {
	f.t.Helper()
	var n int64
	if e := f.s.db.Model(model).Where(query, args...).Count(&n).Error; e != nil {
		f.t.Fatal(e)
	}
	return n
}

// errorCode reads the API error code in either envelope.
func recapErrorCode(b map[string]any) string {
	if inner, ok := b["error"].(map[string]any); ok {
		code, _ := inner["code"].(string)
		return code
	}
	code, _ := b["code"].(string)
	return code
}
