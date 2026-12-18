package platform

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
)

// T052.04: the revocation matrix of the external principal. One guest holds
// everything it can hold (session, open socket, running download, posted file,
// unposted upload); a second guest of the same channel, invited by another
// admin, holds its own session. Each row applies one transition and probes:
//   - ext_session, ext_read, ext_write, ext_upload, ext_media: the guest's
//     requests (every deny is a real 401 or 403 and returns no content);
//   - ext_socket, ext_download: what was already running when the transition
//     committed (a deny also records how long it took to end);
//   - ext_unposted: the bytes of the upload the guest never posted;
//   - ext_invite: the used invitation link (must deny in every row);
//   - member_routes: the guest credential against company data, and other
//     tenants (must deny in every row; the full sweep is
//     TestExternalCredentialIsRejectedByEveryOtherRoute);
//   - other_guest: the second guest, which only company-wide or channel-wide
//     transitions may touch.

var externalMatrixSurfaces = []string{"ext_session", "ext_read", "ext_write", "ext_upload", "ext_media", "ext_socket", "ext_download", "ext_unposted", "ext_invite", "member_routes", "other_guest"}

const externalMatrixSecret = "Quarterly vendor terms"

type externalMatrixFixture struct {
	*externalFixture
	token, guest        string
	guestC, otherC      *http.Cookie
	secret, media       string
	bigID, unposted     string
	big                 []byte
	otherCID, otherRoom string
	socket              *v2Client
	download            chan externalDownload
	at                  time.Time
	latency             map[string]time.Duration
}

type externalDownload struct {
	n     int
	ended time.Time
}

func newExternalMatrixFixture(t *testing.T) *externalMatrixFixture {
	t.Helper()
	f := &externalMatrixFixture{externalFixture: newExternalFixture(t), download: make(chan externalDownload, 1), latency: map[string]time.Duration{}}
	s := f.s
	f.token, f.guest = f.invite("Matrix Vendor", nil)
	f.guestC = f.accept(f.token)
	// The second guest's sponsor is the owner.
	out := financeOK(t, s, "POST", f.guestsPath(), map[string]any{"name": "Other Vendor", "organization": "Else Ltd"}, f.ownerC)
	f.otherC = f.accept(out["token"].(string))
	f.media = uploadCleanTestMedia(t, s, f.ownerC, f.cid, f.channel, "terms.txt", []byte(externalMatrixSecret))
	financeOK(t, s, "POST", f.root+"/conversations/"+f.channel+"/messages", map[string]any{"clientMessageId": "terms", "body": externalMatrixSecret, "mediaIds": []string{f.media}}, f.ownerC)
	f.unposted = f.upload(f.guestC, "draft.txt", []byte("never posted"))
	f.big = bytes.Repeat([]byte("0123456789abcdef"), 3<<15) // 1.5 MiB: about 2 s at the slow store's pace
	f.bigID = uploadCleanTestMedia(t, s, f.ownerC, f.cid, f.channel, "big.txt", f.big)
	financeOK(t, s, "POST", f.root+"/conversations/"+f.channel+"/messages", map[string]any{"clientMessageId": "big", "body": "big.txt", "mediaIds": []string{f.bigID}}, f.ownerC)
	// Tenant B, whose owner is the same person, with the pilot on and an
	// external guest of its own channel.
	f.otherCID = financeOK(t, s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "ext-matrix-b", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)["id"].(string)
	financeOK(t, s, "PUT", "/api/companies/"+f.otherCID+"/connect/v2/features/external_channels", map[string]any{"enabled": true}, f.ownerC)
	f.otherRoom = newConversation(t, s, f.ownerC, f.otherCID, []string{f.owner}, "channel")

	s.opts.MediaStore = slowMediaStore{MediaStore: s.opts.MediaStore, chunk: 16 << 10, delay: 20 * time.Millisecond}
	f.server = httptest.NewServer(s)
	t.Cleanup(f.server.Close)
	ctx, cancel := context.WithTimeout(t.Context(), 60*time.Second)
	t.Cleanup(cancel)
	f.socket = f.dial(ctx, f.guestC)
	started := make(chan int, 1)
	go func() {
		r, _ := http.NewRequestWithContext(ctx, "GET", f.server.URL+"/api/external/media/"+f.bigID+"/download", nil)
		r.AddCookie(f.guestC)
		response, e := http.DefaultClient.Do(r)
		if e != nil {
			started <- 0
			return
		}
		started <- response.StatusCode
		n, _ := io.Copy(io.Discard, response.Body)
		_ = response.Body.Close()
		f.download <- externalDownload{int(n), time.Now()}
	}()
	if st := <-started; st != 200 {
		t.Fatalf("matrix download %d", st)
	}
	return f
}

// refused asserts a real refusal that carries none of the channel's content.
func (f *externalMatrixFixture) refused(surface string, w *httptest.ResponseRecorder, want ...int) string {
	f.t.Helper()
	if !slices.Contains(want, w.Code) {
		f.t.Errorf("%s: denied with %d %s, want %v", surface, w.Code, w.Body.String(), want)
	}
	if strings.Contains(w.Body.String(), externalMatrixSecret) || strings.Contains(w.Body.String(), "Private coordination") {
		f.t.Errorf("%s: a refusal carries content: %s", surface, w.Body.String())
	}
	return probeDeny
}

func (f *externalMatrixFixture) probe(name string) string {
	ext := func(method, path string, body any) *httptest.ResponseRecorder {
		_, _, w := req(f.t, f.s, method, path, body, f.guestC)
		return w
	}
	switch name {
	case "ext_session":
		if w := ext("GET", "/api/external/session", nil); w.Code != 200 {
			return f.refused(name, w, 401)
		}
		return probeAllow
	case "ext_read":
		w := ext("GET", "/api/external/messages", nil)
		if w.Code != 200 {
			return f.refused(name, w, 401)
		}
		return verdict(strings.Contains(w.Body.String(), externalMatrixSecret))
	case "ext_write":
		if w := ext("POST", "/api/external/messages", map[string]any{"clientMessageId": newID("cm"), "body": "Matrix guest note"}); w.Code != 200 {
			return f.refused(name, w, 401, 403)
		}
		return probeAllow
	case "ext_upload":
		if w := ext("POST", "/api/external/media", map[string]any{"fileName": "n.txt", "size": 1, "sha256": strings.Repeat("a", 64)}); w.Code != 200 {
			return f.refused(name, w, 401, 403)
		}
		return probeAllow
	case "ext_media":
		w := ext("GET", "/api/external/media/"+f.media+"/download", nil)
		if w.Code != 200 {
			return f.refused(name, w, 401)
		}
		return verdict(w.Body.String() == externalMatrixSecret)
	case "ext_socket":
		select {
		case <-f.socket.closed:
			f.latency[name] = time.Since(f.at)
			return probeDeny
		case <-time.After(1500 * time.Millisecond):
		}
		return probeAllow
	case "ext_download":
		select {
		case d := <-f.download:
			if d.n == len(f.big) {
				return probeAllow
			}
			f.latency[name] = d.ended.Sub(f.at)
			return probeDeny
		case <-time.After(20 * time.Second):
			f.t.Error("the running download never ended")
			return probeAllow
		}
	case "ext_unposted":
		var m CommunicationMedia
		f.s.db.First(&m, "id=?", f.unposted)
		reader, e := f.s.opts.MediaStore.Open(withMediaCompany(f.t.Context(), f.cid), f.unposted)
		if e == nil {
			_ = reader.Close()
		}
		if (m.State == "purged") != (e != nil) {
			f.t.Errorf("unposted upload is %s, bytes present %v", m.State, e == nil)
		}
		return verdict(m.State == "clean")
	case "ext_invite":
		f.s.externalInvites = newAttemptLimiter(externalInviteAddressLimit)
		_, _, w := req(f.t, f.s, "POST", "/api/external/accept", map[string]any{"token": f.token, "accept": true, "noticeVersion": 1}, nil)
		if w.Code != 200 {
			return f.refused(name, w, 404)
		}
		return probeAllow
	case "member_routes":
		b := "/api/companies/" + f.otherCID
		for _, path := range []string{"/api/auth/session", "/api/companies", f.root + "/workspace", f.root + "/bootstrap", f.root + "/tasks", f.root + "/expenses", f.root + "/reports/tasks/summary", f.root + "/goals",
			f.root + "/conversations", f.root + "/conversations/" + f.channel, f.root + "/conversations/" + f.channel + "/messages", f.root + "/conversations/" + f.channel + "/media/" + f.media + "/download", f.root + "/conversations/" + f.channel + "/receipts",
			f.root + "/conversations/" + f.other + "/messages", f.root + "/communication/search?q=terms", f.root + "/connect/v2/search/people?q=a", f.root + "/connect/v2/nav", f.root + "/connect/v2/stream",
			b + "/workspace", b + "/conversations", b + "/conversations/" + f.otherRoom + "/messages", b + "/conversations/" + f.otherRoom + "/external-guests"} {
			_, _, w := req(f.t, f.s, "GET", path, nil, f.guestC)
			if w.Code < 400 {
				f.t.Errorf("guest reached %s: %d", path, w.Code)
				return probeAllow
			}
			f.refused(name+" "+path, w, 401)
		}
		return probeDeny
	case "other_guest":
		st, _, w := req(f.t, f.s, "GET", "/api/external/messages", nil, f.otherC)
		if st != 200 {
			return f.refused(name, w, 401)
		}
		return verdict(strings.Contains(w.Body.String(), externalMatrixSecret))
	}
	f.t.Fatalf("unknown external surface %s", name)
	return ""
}

func TestRevocationMatrixExternal(t *testing.T) {
	skipTimingInShort(t)
	all := []string{"ext_session", "ext_read", "ext_write", "ext_upload", "ext_media", "ext_socket", "ext_download", "ext_unposted", "other_guest"}
	other := []string{"other_guest"}
	set := func(f *externalMatrixFixture, model any, where string, args []any, values map[string]any) {
		f.t.Helper()
		if e := f.s.db.Model(model).Where(where, args...).Updates(values).Error; e != nil {
			f.t.Fatal(e)
		}
	}
	transitions := []struct {
		name   string
		reason string
		apply  func(f *externalMatrixFixture)
		allows []string
	}{
		{"none", "", func(*externalMatrixFixture) {}, all},
		{"guest_revoked", "revoked", func(f *externalMatrixFixture) { f.revoke(f.guest) }, other},
		{"guest_left", "left", func(f *externalMatrixFixture) {
			financeOK(f.t, f.s, "POST", "/api/external/leave", map[string]any{}, f.guestC)
		}, other},
		{"other_guest_revoked", "", func(f *externalMatrixFixture) {
			var g ConnectExternalGuest
			f.s.db.First(&g, "display_name=?", "Other Vendor")
			f.revoke(g.ID)
		}, slices.DeleteFunc(slices.Clone(all), func(v string) bool { return v == "other_guest" })},
		{"grant_expired", "expired", func(f *externalMatrixFixture) {
			set(f, &ConnectExternalGuest{}, "id=?", []any{f.guest}, map[string]any{"expires_at": time.Now().UTC().Add(-time.Second)})
		}, other},
		// Losing the sponsor ends that sponsor's guests only.
		{"sponsor_removed_from_room", "sponsor_unavailable", func(f *externalMatrixFixture) {
			set(f, &ConversationMember{}, "conversation_id=? AND user_id=?", []any{f.channel, f.admin}, map[string]any{"active": false, "left_at": nowString()})
		}, other},
		{"sponsor_company_departure", "sponsor_unavailable", func(f *externalMatrixFixture) {
			financeOK(f.t, f.s, "PATCH", f.root+"/people/"+f.admin, map[string]any{"active": false}, f.ownerC)
		}, other},
		{"sponsor_no_longer_admin", "sponsor_unavailable", func(f *externalMatrixFixture) {
			set(f, &Membership{}, "company_id=? AND user_id=?", []any{f.cid, f.admin}, map[string]any{"role": "member"})
		}, other},
		{"sponsor_suspended", "sponsor_unavailable", func(f *externalMatrixFixture) {
			set(f, &User{}, "id=?", []any{f.admin}, map[string]any{"suspended": true})
		}, other},
		{"sponsor_logout", "", func(f *externalMatrixFixture) {
			financeOK(f.t, f.s, "POST", "/api/auth/logout", nil, f.adminC)
		}, all},
		{"channel_archived", "channel_closed", func(f *externalMatrixFixture) {
			financeOK(f.t, f.s, "PATCH", f.root+"/conversations/"+f.channel, map[string]any{"expectedVersion": 1, "archived": true}, f.ownerC)
		}, nil},
		// Archiving ended the grants for good; reopening revives nothing.
		{"channel_reopened", "channel_closed", func(f *externalMatrixFixture) {
			financeOK(f.t, f.s, "PATCH", f.root+"/conversations/"+f.channel, map[string]any{"expectedVersion": 1, "archived": true}, f.ownerC)
			if n, e := f.s.RunExternalGuestSweep(f.t.Context(), time.Now().UTC().Add(time.Minute)); e != nil || n != 2 {
				f.t.Fatalf("sweep after archive %d %v", n, e)
			}
			financeOK(f.t, f.s, "PATCH", f.root+"/conversations/"+f.channel, map[string]any{"expectedVersion": 2, "archived": false}, f.ownerC)
		}, nil},
		{"announcement", "", func(f *externalMatrixFixture) {
			set(f, &Conversation{}, "id=?", []any{f.channel}, map[string]any{"posting_policy": "announcement"})
		}, slices.DeleteFunc(slices.Clone(all), func(v string) bool { return in(v, "ext_write", "ext_upload") })},
		// Only this company's flag goes off; tenant B keeps the pilot on, so the
		// guest surfaces exist and answer 401.
		{"feature_off", "feature_off", func(f *externalMatrixFixture) { f.flag(false) }, nil},
	}
	var table strings.Builder
	table.WriteString("\n| external guest / transition | " + strings.Join(externalMatrixSurfaces, " | ") + " | deny latency |\n|---|")
	table.WriteString(strings.Repeat("---|", len(externalMatrixSurfaces)+1) + "\n")
	for _, tr := range transitions {
		t.Run(tr.name, func(t *testing.T) {
			f := newExternalMatrixFixture(t)
			f.at = time.Now()
			tr.apply(f)
			// The fixture's recheck is 50 ms; production's is 1 s.
			table.WriteString("| external / " + tr.name + " |")
			for _, name := range externalMatrixSurfaces {
				got, want := f.probe(name), verdict(in(name, tr.allows...))
				mark := got
				if got != want {
					t.Errorf("%s: %s %s, want %s", tr.name, name, got, want)
					mark += " (UNEXPECTED, want " + want + ")"
				}
				table.WriteString(" " + mark + " |")
			}
			parts := []string{}
			for _, name := range []string{"ext_socket", "ext_download"} {
				if d, ok := f.latency[name]; ok {
					parts = append(parts, fmt.Sprintf("%s %.0f ms", name, float64(d.Microseconds())/1000))
				}
			}
			table.WriteString(" " + strings.Join(parts, ", ") + " |\n")
			g := f.row(f.guest)
			if tr.reason == "" && g.State != externalActive || tr.reason != "" && (g.State != externalEnded || g.EndReason != tr.reason) {
				t.Errorf("%s: grant %s (%s), want reason %q", tr.name, g.State, g.EndReason, tr.reason)
			}
		})
	}
	t.Log(table.String())
}
