package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"time"

	"gorm.io/gorm"
	"schach.local/workspace/backend/platform"
)

func newServer(db *gorm.DB, store platform.MediaStore) (*platform.Server, error) {
	return platform.New(db, platform.Options{AllowedOrigins: []string{"http://localhost:5173"}, MediaStore: store})
}

// BackfillReport is the T055.02 restart check: an interrupted pass (one
// small batch, as if the process were killed), the resumed run to the end,
// then a repeat that must write nothing.
type BackfillReport struct {
	SearchInterrupted  int    `json:"searchInterrupted"`
	SearchResumed      int    `json:"searchResumed"`
	SearchRepeat       int    `json:"searchRepeat"`
	SearchPending      int64  `json:"searchPendingAfter"`
	ThreadsInterrupted int    `json:"threadsInterrupted"`
	ThreadsResumed     int    `json:"threadsResumed"`
	ThreadsRepeat      int    `json:"threadsRepeat"`
	DurationMS         int64  `json:"durationMs"`
	Skipped            string `json:"skipped,omitempty"`
	Pass               bool   `json:"pass"`
}

func backfillRestart(ctx context.Context, db *gorm.DB) (r BackfillReport, e error) {
	started := time.Now()
	defer func() { r.DurationMS = time.Since(started).Milliseconds() }()
	if !columnExists(db, "messages", "search_text") || !tableExists(db, "communication_thread_backfill") {
		r.Skipped, r.Pass = "the search (76) or thread (78) backfill columns are not in this schema", true
		return r, nil
	}
	var s *platform.Server
	if s, e = newServer(db, nil); e != nil {
		return r, e
	}
	if r.SearchInterrupted, e = s.RunSearchBackfill(ctx, 25); e != nil {
		return r, fmt.Errorf("interrupted search pass: %w", e)
	}
	if r.SearchResumed, e = platform.BackfillSearchText(ctx, db, nil); e != nil {
		return r, fmt.Errorf("resumed search backfill: %w", e)
	}
	if r.SearchRepeat, e = platform.BackfillSearchText(ctx, db, nil); e != nil {
		return r, fmt.Errorf("repeated search backfill: %w", e)
	}
	if e = db.WithContext(ctx).Raw("SELECT count(*) FROM messages WHERE search_text IS NULL").Scan(&r.SearchPending).Error; e != nil {
		return r, e
	}
	if r.ThreadsInterrupted, _, e = s.RunThreadBackfill(ctx, 2); e != nil {
		return r, fmt.Errorf("interrupted thread pass: %w", e)
	}
	if r.ThreadsResumed, e = platform.BackfillThreads(ctx, db, nil); e != nil {
		return r, fmt.Errorf("resumed thread backfill: %w", e)
	}
	if r.ThreadsRepeat, e = platform.BackfillThreads(ctx, db, nil); e != nil {
		return r, fmt.Errorf("repeated thread backfill: %w", e)
	}
	r.Pass = r.SearchPending == 0 && r.SearchRepeat == 0 && r.ThreadsRepeat == 0
	return r, nil
}

// Probe is one HTTP request of the tenant isolation spot check.
type Probe struct {
	Name   string `json:"name"`
	Path   string `json:"path"`
	Want   int    `json:"want"`
	Got    int    `json:"got"`
	Pass   bool   `json:"pass"`
	Detail string `json:"detail,omitempty"`
}

// TenancyReport is the application-level isolation spot check, through the
// real routes and authorization of the head release.
type TenancyReport struct {
	Probes []Probe `json:"probes"`
	Pass   bool    `json:"pass"`
}

func call(s http.Handler, method, path string, body any, cookie *http.Cookie) (*httptest.ResponseRecorder, error) {
	var b bytes.Buffer
	if body != nil {
		if e := json.NewEncoder(&b).Encode(body); e != nil {
			return nil, e
		}
	}
	r := httptest.NewRequest(method, path, &b)
	r.Header.Set("Content-Type", "application/json")
	if cookie != nil {
		r.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	return w, nil
}

func signIn(s http.Handler, email, password string) (*http.Cookie, error) {
	w, e := call(s, "POST", "/api/auth/login", map[string]any{"email": email, "password": password}, nil)
	if e != nil {
		return nil, e
	}
	if w.Code != http.StatusOK || len(w.Result().Cookies()) == 0 {
		return nil, fmt.Errorf("sign-in as %s returned %d", email, w.Code)
	}
	return w.Result().Cookies()[0], nil
}

// spotCheckTenancy signs in as company 1's owner and as the member shared
// by every company, and probes own and foreign tenant routes. Outsiders
// must get the uniform 404.
func spotCheckTenancy(db *gorm.DB, store platform.MediaStore, password string, media map[string][]string) (TenancyReport, error) {
	r := TenancyReport{}
	s, e := newServer(db, store)
	if e != nil {
		return r, e
	}
	owner, e := signIn(s, fixtureOwnerEmail(1), password)
	if e != nil {
		return r, e
	}
	shared, e := signIn(s, platform.ConnectFixtureSharedEmail, password)
	if e != nil {
		return r, e
	}
	probe := func(name, path string, cookie *http.Cookie, want int) {
		w, e := call(s, "GET", path, nil, cookie)
		p := Probe{Name: name, Path: path, Want: want}
		if e != nil {
			p.Detail = e.Error()
		} else {
			p.Got = w.Code
		}
		p.Pass = p.Got == want
		r.Probes = append(r.Probes, p)
	}
	own, other := fixtureCompany(1), fixtureCompany(2)
	probe("owner lists own rooms", "/api/companies/"+own+"/conversations", owner, http.StatusOK)
	probe("owner reads own room", "/api/companies/"+own+"/conversations/"+fixtureGroup(1)+"/messages", owner, http.StatusOK)
	probe("owner lists another tenant's rooms", "/api/companies/"+other+"/conversations", owner, http.StatusNotFound)
	probe("owner reads another tenant's room", "/api/companies/"+other+"/conversations/"+fixtureGroup(2)+"/messages", owner, http.StatusNotFound)
	probe("owner names another tenant's room under own company", "/api/companies/"+own+"/conversations/"+fixtureGroup(2)+"/messages", owner, http.StatusNotFound)
	// Positive control: the uploader reads its own media, byte for byte, so
	// the 404s below are authorization, not a broken route or store.
	if ids := media[own]; len(ids) > 0 {
		path := "/api/companies/" + own + "/conversations/" + fixtureGroup(1) + "/media/" + ids[0] + "/download"
		p := Probe{Name: "owner downloads own media (bytes match the row)", Path: path, Want: http.StatusOK}
		w, e := call(s, "GET", path, nil, owner)
		if e != nil {
			p.Detail = e.Error()
		} else {
			p.Got = w.Code
			var want string
			db.Raw("SELECT sha256 FROM communication_media WHERE id = ?", ids[0]).Scan(&want)
			sum := sha256.Sum256(w.Body.Bytes())
			if got := hex.EncodeToString(sum[:]); got != want {
				p.Detail = "body sha256 " + got + " differs from the row's " + want
			}
		}
		p.Pass = p.Got == http.StatusOK && p.Detail == ""
		r.Probes = append(r.Probes, p)
	}
	if ids := media[other]; len(ids) > 0 {
		probe("owner downloads another tenant's media", "/api/companies/"+other+"/conversations/"+fixtureGroup(2)+"/media/"+ids[0]+"/download", owner, http.StatusNotFound)
		probe("owner names another tenant's media under own room", "/api/companies/"+own+"/conversations/"+fixtureGroup(1)+"/media/"+ids[0]+"/download", owner, http.StatusNotFound)
	}
	probe("shared member lists company 2 rooms", "/api/companies/"+other+"/conversations", shared, http.StatusOK)
	probe("signed-out request", "/api/companies/"+own+"/conversations", nil, http.StatusUnauthorized)
	r.Pass = true
	for _, p := range r.Probes {
		r.Pass = r.Pass && p.Pass
	}
	return r, nil
}

// ReconcileReport is the T047.04 reconcile of a restored database against
// its restored, isolated object store.
type ReconcileReport struct {
	First      platform.MediaReconcilePlan `json:"firstDryRun"`
	AfterAge   platform.MediaReconcilePlan `json:"dryRunAfterSafeAge"`
	Applied    platform.MediaReconcilePlan `json:"applied"`
	Final      platform.MediaReconcilePlan `json:"finalDryRun"`
	DurationMS int64                       `json:"durationMs"`
	Pass       bool                        `json:"pass"`
}

// reconcileRestored expects every restored row's bytes to verify, and the
// object uploaded between the database dump and the object copy (expectOrphans)
// to be a row-less orphan: left alone while young, moved aside once past the
// safe age. The clock is advanced for that, not the files.
func reconcileRestored(ctx context.Context, db *gorm.DB, store platform.MediaStore, expectOrphans int) (r ReconcileReport, e error) {
	started := time.Now()
	defer func() { r.DurationMS = time.Since(started).Milliseconds() }()
	var s *platform.Server
	if s, e = newServer(db, store); e != nil {
		return r, e
	}
	now := time.Now()
	later := now.Add(25 * time.Hour)
	if r.First, e = s.ReconcileMediaStore(ctx, now, false, 0); e != nil {
		return r, e
	}
	if r.AfterAge, e = s.ReconcileMediaStore(ctx, later, false, 0); e != nil {
		return r, e
	}
	if r.Applied, e = s.ReconcileMediaStore(ctx, later, true, expectOrphans+10); e != nil {
		return r, e
	}
	if r.Final, e = s.ReconcileMediaStore(ctx, later, false, 0); e != nil {
		return r, e
	}
	r.Pass = r.First.MarkUnavailable.Count == 0 && r.First.Unverified.Count == 0 && r.First.RecentOrphans.Count == expectOrphans &&
		r.First.Changes() == 0 && r.AfterAge.MoveAside.Count == expectOrphans && r.Applied.Refused == "" && r.Applied.Failures == 0 &&
		r.Final.Changes() == 0 && r.Final.RecentOrphans.Count == 0
	return r, nil
}
