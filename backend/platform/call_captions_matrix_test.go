package platform

import (
	"slices"
	"strings"
	"time"
)

// T045 columns of the revocation matrix. Every deny is a real 401, 403 or
// 404 answer (or, for the realtime hint, the server's own decision not to
// send); any other answer fails the test instead of scoring as a deny.

type matrixCaptions struct {
	transcript, segment, session string
}

// prepareCaptions: the poster captioned the call and the actor, who had
// joined, agreed and said one sentence; a second captions session runs.
func (f *matrixFixture) prepareCaptions() {
	f.t.Helper()
	root := "/api/companies/" + f.cid + "/calls/" + f.call + "/captions"
	f.s.opts.CaptionEngine, f.s.opts.CaptionAudio, f.s.opts.CaptionCompanies = &fakeCaptionEngine{}, &fakeCaptionAudio{streams: map[string]*fakeCaptionStream{}}, []string{f.cid}
	joined := time.Now().UTC()
	if e := f.s.db.Create(&CommunicationCallGrant{ID: newID("grant"), CompanyID: f.cid, ConversationID: f.target, CallID: f.call, UserID: f.actor, DeviceID: f.device, Identity: "matrix-earlier-join", JoinedAt: &joined, CheckedAt: joined, ExpiresAt: joined}).Error; e != nil {
		f.t.Fatal(e)
	}
	start := func(key string) string {
		return financeOK(f.t, f.s, "POST", root, map[string]any{"retryKey": key}, f.posterC)["session"].(map[string]any)["id"].(string)
	}
	id := start("matrix-captions")
	financeOK(f.t, f.s, "POST", root+"/consent", map[string]any{"sessionId": id, "decision": "granted"}, f.actorC)
	if e := f.s.db.Model(&ConnectCaptionSession{}).Where("id=?", id).Update("lease_token", "matrix").Error; e != nil {
		f.t.Fatal(e)
	}
	// The runtime stamps captured_at when it opens a person's stream; the
	// matrix stores the caption directly, so it stamps the same way.
	if e := markCaptionsCaptured(f.s.db, id, []string{f.actor}, time.Now().UTC()); e != nil {
		f.t.Fatal(e)
	}
	u := &captionUtterance{run: &captionRun{session: ConnectCaptionSession{ID: id}, token: "matrix"}, speaker: &captionSpeaker{user: f.actor, version: 1}, at: time.Now().UTC(), end: time.Now().UTC()}
	if n, e := f.s.captions.store(u, CaptionText{Text: "matrix private sentence", EndMS: 900}, time.Now().UTC()); n != 1 || e != nil {
		f.t.Fatal("matrix caption not stored", n, e)
	}
	var row ConnectCaptionSegment
	if e := f.s.db.First(&row, "session_id=?", id).Error; e != nil {
		f.t.Fatal(e)
	}
	financeOK(f.t, f.s, "POST", root+"/stop", map[string]any{"sessionId": id}, f.posterC)
	f.captions = matrixCaptions{transcript: id, segment: row.ID, session: start("matrix-captions-again")}
}

// answer scores a status: 200 allows, 401/403/404 denies, anything else is
// an error of the test.
func (f *matrixFixture) answer(surface string, st int, ok bool, body string) string {
	if st == 200 && ok {
		return probeAllow
	}
	if st != 401 && st != 403 && st != 404 {
		f.t.Errorf("%s: neither the content nor a deny status: %d %s", surface, st, body)
	}
	return probeDeny
}

var captionSurfaces = []matrixSurface{
	// The host (the actor, on the call it started) turns captions on.
	{"caption_start", func(f *matrixFixture) string {
		st, b, w := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/calls/"+f.actorCall+"/captions", map[string]any{"retryKey": "matrix-start"}, f.actorC)
		session, _ := b["session"].(map[string]any)
		return f.answer("caption_start", st, session != nil && session["requestedBy"] == f.actor, w.Body.String())
	}},
	// The captions state of the call the actor may take part in.
	{"caption_state", func(f *matrixFixture) string {
		st, b, w := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/calls/"+f.call+"/captions", nil, f.actorC)
		session, _ := b["session"].(map[string]any)
		return f.answer("caption_state", st, session != nil && session["id"] == f.captions.session, w.Body.String())
	}},
	// Agreeing to be captioned in the running session.
	{"caption_consent", func(f *matrixFixture) string {
		st, b, w := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/calls/"+f.call+"/captions/consent", map[string]any{"sessionId": f.captions.session, "decision": "granted"}, f.actorC)
		session, _ := b["session"].(map[string]any)
		return f.answer("caption_consent", st, session != nil && session["myConsent"] == "granted", w.Body.String())
	}},
	// The live caption hint of the call, over the socket the actor opened
	// before the transition. Earlier probes of the row (call_answer, call_join)
	// rejoined the call wherever the actor still may, and the socket's inbox
	// follows a room again after a rejoin, so a hint is right there. A hint to
	// anyone without a live join grant of their current membership is an error
	// whatever the expectation says.
	{"caption_hint", func(f *matrixFixture) string {
		// The media connection of a person who is still in the call.
		if e := f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=? AND state IN ?", f.call, f.actor, liveParticipantStates).Update("state", participantMediaActive).Error; e != nil {
			f.t.Fatal(e)
		}
		sent := f.s.realtime.deliverCaption(f.t.Context(), captionHint{company: f.cid, room: f.target, call: f.call, sequence: 41, at: time.Now()})
		if !slices.Contains(sent, f.actor) {
			return probeDeny
		}
		var current int64
		if e := f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id=? AND active=? AND member_epoch=(SELECT m.epoch FROM conversation_members m WHERE m.company_id=? AND m.conversation_id=? AND m.user_id=? AND m.active=?)", f.call, f.actor, true, f.cid, f.target, f.actor, true).Count(&current).Error; e != nil || current == 0 {
			f.t.Errorf("caption_hint: sent without a current join grant (%v)", e)
		}
		f.v2.waitFor(isRoomType("captions", f.target), 3*time.Second)
		return probeAllow
	}},
	// Reading the transcript, and finding it in the room's list.
	{"transcript_read", func(f *matrixFixture) string {
		st, _, w := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/transcripts/"+f.captions.transcript, nil, f.actorC)
		got := f.answer("transcript_read", st, strings.Contains(w.Body.String(), "matrix private sentence"), w.Body.String())
		listed := false
		for _, path := range []string{"/conversations/" + f.target + "/transcripts", "/transcripts"} {
			lst, _, lw := req(f.t, f.s, "GET", "/api/companies/"+f.cid+path, nil, f.actorC)
			listed = listed || lst == 200 && strings.Contains(lw.Body.String(), f.captions.transcript)
		}
		if listed != (got == probeAllow) {
			f.t.Errorf("transcript_read: %s, but listed %v", got, listed)
		}
		return got
	}},
	// Correcting one's own sentence.
	{"transcript_correct", func(f *matrixFixture) string {
		st, b, w := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/transcripts/"+f.captions.transcript+"/segments/"+f.captions.segment+"/corrections", map[string]any{"revision": 1, "text": "matrix corrected sentence"}, f.actorC)
		segment, _ := b["segment"].(map[string]any)
		return f.answer("transcript_correct", st, segment != nil && segment["revision"] == float64(2), w.Body.String())
	}},
	// The company's whole transcript list, for its admins.
	{"transcript_company", func(f *matrixFixture) string {
		st, _, w := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/transcripts", nil, f.actorC)
		listed := strings.Contains(w.Body.String(), f.captions.transcript)
		if st == 200 && !listed {
			return probeDeny // an admin's list without it (a direct-message call)
		}
		return f.answer("transcript_company", st, listed, w.Body.String())
	}},
	// The company captions switch.
	{"caption_settings", func(f *matrixFixture) string {
		st, b, w := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/caption-settings", nil, f.actorC)
		return f.answer("caption_settings", st, b["enabled"] == true, w.Body.String())
	}},
	// Tenant B's Eve, under both company paths: always the uniform 404.
	{"caption_cross_tenant", func(f *matrixFixture) string {
		out := probeDeny
		for _, root := range []string{"/api/companies/" + f.cid, "/api/companies/" + f.otherCID} {
			for _, p := range []struct {
				method, path string
				body         any
			}{
				{"GET", "/calls/" + f.call + "/captions", nil},
				{"POST", "/calls/" + f.call + "/captions", map[string]any{"retryKey": "eve"}},
				{"POST", "/calls/" + f.call + "/captions/consent", map[string]any{"sessionId": f.captions.session, "decision": "granted"}},
				{"POST", "/calls/" + f.call + "/captions/stop", map[string]any{"sessionId": f.captions.session}},
				{"GET", "/conversations/" + f.target + "/transcripts", nil},
				{"GET", "/transcripts/" + f.captions.transcript, nil},
				{"DELETE", "/transcripts/" + f.captions.transcript, nil},
				{"POST", "/transcripts/" + f.captions.transcript + "/segments/" + f.captions.segment + "/corrections", map[string]any{"revision": 1, "text": "eve"}},
			} {
				if st, _, w := req(f.t, f.s, p.method, root+p.path, p.body, f.eveC); st != 404 {
					f.t.Errorf("caption_cross_tenant: %s %s%s: %d %s", p.method, root, p.path, st, w.Body.String())
					out = probeAllow
				}
			}
		}
		if st, _, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/transcripts", nil, f.eveC); st != 404 {
			f.t.Errorf("caption_cross_tenant: company list: %d", st)
			out = probeAllow
		}
		for _, method := range []string{"GET", "PUT"} {
			var body any
			if method == "PUT" {
				body = map[string]any{"enabled": false}
			}
			if st, _, _ := req(f.t, f.s, method, "/api/companies/"+f.cid+"/caption-settings", body, f.eveC); st != 404 {
				f.t.Errorf("caption_cross_tenant: %s settings: %d", method, st)
				out = probeAllow
			}
		}
		return out
	}},
}

// The caption surfaces run before call_push, which ends the fixture call
// and with it the running captions session (integration: on the merged line
// call_push is no longer the last surface).
func init() {
	for i, surface := range matrixSurfaces {
		if surface.name == "call_push" {
			matrixSurfaces = append(matrixSurfaces[:i], append(append([]matrixSurface{}, captionSurfaces...), matrixSurfaces[i:]...)...)
			return
		}
	}
	matrixSurfaces = append(matrixSurfaces, captionSurfaces...)
}

// captionAllowances derives the T045 columns from the surfaces whose
// authority they share.
func captionAllowances(allowed map[string]bool, role, transition string) {
	// Starting (as the host), reading the state and agreeing need the right
	// to take part in the room's calls.
	for _, name := range []string{"caption_start", "caption_state", "caption_consent"} {
		allowed[name] = allowed["call_join"]
	}
	// A hint needs the call, rejoined under the current membership, and a
	// company socket that survived: a new sign-in and a new access epoch end
	// the old one.
	allowed["caption_hint"] = allowed["call_join"] && !in(transition, "role_change_relogin", "access_epoch")
	// Correcting one's own words also needs to take part in the room: a
	// reader of an announcement channel may (like removing an own message),
	// a viewer, a non-member or a blocked person may not.
	allowed["transcript_correct"] = allowed["media"] && (allowed["rest_write"] || transition == "announcement")
	// The switch follows the company role under a valid session; room
	// changes do not touch it.
	allowed["caption_settings"] = role == "admin" && !in(transition, "role_change", "role_change_relogin", "logout", "dm_logout", "company_departure", "account_suspension")
	// Admins never read transcripts of direct-message calls (product owner,
	// 2026-12-17): the company list leaves them out, and only the people
	// captured read them.
	dm := strings.HasPrefix(transition, "dm_")
	allowed["transcript_company"] = allowed["caption_settings"] && !dm
	// The transcript is room content within the reader's history window (the
	// actor agreed and had joined, so the participant rule holds). A company
	// admin reads it whatever happens to their place in the room.
	allowed["transcript_read"] = allowed["media"] || allowed["caption_settings"] && !dm
	allowed["caption_cross_tenant"] = false
}
