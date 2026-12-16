package platform

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// reconcileRig seeds every kind of drift T047.04 repairs.
type reconcileRig struct {
	*multipartRig
	files                                    *FileMediaStore
	missing, restorable, purged, stale       string
	orphanOld, orphanNew, strayParts, intact string
}

func newReconcileRig(t *testing.T) *reconcileRig {
	t.Helper()
	r := &reconcileRig{multipartRig: newMultipartRig(t, nil, 16)}
	r.files = r.store.(*FileMediaStore)
	ctx := t.Context()
	old := time.Now().Add(-2 * mediaOrphanSafeAge)
	r.intact = r.upload(r.ownerC, "intact.txt", []byte("intact bytes stay as they are"))
	// A clean file whose bytes were lost (restore skew).
	r.missing = r.upload(r.ownerC, "lost.txt", []byte("these bytes go missing"))
	if e := r.files.Delete(ctx, r.missing); e != nil {
		t.Fatal(e)
	}
	// An unavailable file whose bytes came back intact.
	r.restorable = r.upload(r.ownerC, "back.txt", []byte("these bytes come back"))
	r.s.db.Model(&CommunicationMedia{}).Where("id=?", r.restorable).Update("state", "unavailable")
	// A purged file whose bytes were never deleted.
	r.purged = r.upload(r.ownerC, "gone.txt", []byte("purged but still stored"))
	r.s.db.Model(&CommunicationMedia{}).Where("id=?", r.purged).Update("state", "purged")
	// Row-less bytes, old and new.
	r.orphanOld, r.orphanNew = newID("med"), newID("med")
	for _, key := range []string{r.orphanOld, r.orphanNew} {
		if e := r.files.Put(ctx, key, bytes.NewReader([]byte("row-less"))); e != nil {
			t.Fatal(e)
		}
	}
	if e := os.Chtimes(filepath.Join(r.files.root, r.orphanOld), old, old); e != nil {
		t.Fatal(e)
	}
	// An open upload session whose reservation expired.
	r.stale, _ = r.reserve(r.ownerC, "stale.txt", multipartFixture)
	p := r.part(multipartFixture, 16, 1)
	if st, b := r.putPart(r.ownerC, r.stale, 1, p, sha256Hex(p)); st != 200 {
		t.Fatal(st, b)
	}
	r.s.db.Model(&CommunicationMedia{}).Where("id=?", r.stale).Update("expires_at", time.Now().Add(-time.Hour).UTC().Format(time.RFC3339Nano))
	// Parts on disk that no session owns.
	r.strayParts = newID("med")
	if _, e := r.files.BeginMultipart(ctx, r.strayParts); e != nil {
		t.Fatal(e)
	}
	if e := os.Chtimes(filepath.Join(r.files.root, mediaPartsDirectory, r.strayParts), old, old); e != nil {
		t.Fatal(e)
	}
	return r
}

func exists(path string) bool { _, e := os.Stat(path); return e == nil }

func TestReconcileMediaStoreDryRunThenApply(t *testing.T) {
	r := newReconcileRig(t)
	now := time.Now()
	plan, e := r.s.ReconcileMediaStore(t.Context(), now, false, 0)
	if e != nil {
		t.Fatal(e)
	}
	want := map[string]MediaInventoryIssue{
		"markUnavailable":   plan.MarkUnavailable,
		"restore":           plan.Restore,
		"deletePurgedBytes": plan.DeletePurgedBytes,
		"moveAside":         plan.MoveAside,
		"recentOrphans":     plan.RecentOrphans,
		"abortUploads":      plan.AbortUploads,
		"abortMultiparts":   plan.AbortMultiparts,
	}
	expect := map[string]string{"markUnavailable": r.missing, "restore": r.restorable, "deletePurgedBytes": r.purged, "moveAside": r.orphanOld, "recentOrphans": r.orphanNew, "abortUploads": r.stale, "abortMultiparts": r.strayParts}
	for name, issue := range want {
		if issue.Count != 1 || issue.Sample[0] != expect[name] {
			t.Errorf("dry run %s = %+v, want %s", name, issue, expect[name])
		}
	}
	if !plan.DryRun || plan.Applied || plan.Changes() != 6 {
		t.Fatalf("plan %+v", plan)
	}
	// A dry run changes nothing.
	if r.state(r.missing) != "clean" || r.state(r.restorable) != "unavailable" || !exists(filepath.Join(r.files.root, r.orphanOld)) || !exists(filepath.Join(r.files.root, r.purged)) || r.sessionState(r.stale) != "open" || !exists(filepath.Join(r.files.root, mediaPartsDirectory, r.strayParts)) {
		t.Fatal("dry run changed state")
	}
	// A change limit below the plan refuses to apply.
	if refused, _ := r.s.ReconcileMediaStore(t.Context(), now, true, 3); refused.Refused == "" || refused.Applied {
		t.Fatalf("change limit not enforced: %+v", refused)
	}
	applied, e := r.s.ReconcileMediaStore(t.Context(), now, true, 0)
	if e != nil || !applied.Applied || applied.Failures != 0 {
		t.Fatalf("apply %+v %v", applied, e)
	}
	if r.state(r.missing) != "unavailable" || r.state(r.restorable) != "clean" || r.state(r.intact) != "clean" {
		t.Fatalf("states %s %s %s", r.state(r.missing), r.state(r.restorable), r.state(r.intact))
	}
	if exists(filepath.Join(r.files.root, r.orphanOld)) || !exists(filepath.Join(r.files.root, mediaOrphanDirectory, r.orphanOld)) {
		t.Fatal("old orphan not moved aside")
	}
	if !exists(filepath.Join(r.files.root, r.orphanNew)) {
		t.Fatal("recent orphan touched")
	}
	if exists(filepath.Join(r.files.root, r.purged)) {
		t.Fatal("purged bytes kept")
	}
	if r.sessionState(r.stale) != "aborted" || r.partRows(r.stale) != 0 || exists(filepath.Join(r.files.root, mediaPartsDirectory, r.stale)) {
		t.Fatal("stale upload not aborted")
	}
	if exists(filepath.Join(r.files.root, mediaPartsDirectory, r.strayParts)) {
		t.Fatal("stray parts kept")
	}
	if r.audits(r.missing, "connect_media_reconciled") != 1 || r.audits(r.restorable, "connect_media_reconciled") != 1 {
		t.Fatal("reconcile state changes not audited")
	}
	// Converged: a second dry run plans nothing but the recent orphan.
	again, e := r.s.ReconcileMediaStore(t.Context(), now, false, 0)
	if e != nil || again.Changes() != 0 || again.RecentOrphans.Count != 1 {
		t.Fatalf("not converged: %+v %v", again, e)
	}
}

// An empty store while clean rows exist is an unmounted or unrestored
// volume: nothing is marked unavailable.
func TestReconcileMediaStoreRefusesEmptyStore(t *testing.T) {
	r := newMultipartRig(t, nil, 16)
	mid := r.upload(r.ownerC, "notes.txt", multipartFixture)
	empty, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	r.s.opts.MediaStore = empty
	plan, e := r.s.ReconcileMediaStore(t.Context(), time.Now(), true, 0)
	if e != nil || plan.Refused == "" || plan.Applied {
		t.Fatalf("empty store plan %+v %v", plan, e)
	}
	if r.state(mid) != "clean" {
		t.Fatal("row changed against an empty store")
	}
}

// The background pass aborts sessions without a live reservation and
// backend multipart uploads no session owns, but keeps live uploads.
func TestRunMediaReconcileAbortsStaleUploads(t *testing.T) {
	r := newReconcileRig(t)
	live, _ := r.reserve(r.ownerC, "live.txt", multipartFixture)
	p := r.part(multipartFixture, 16, 1)
	r.putPart(r.ownerC, live, 1, p, sha256Hex(p))
	old := time.Now().Add(-2 * mediaOrphanSafeAge)
	_ = os.Chtimes(filepath.Join(r.files.root, mediaPartsDirectory, live), old, old)
	result, e := r.s.RunMediaReconcile(t.Context(), time.Now())
	if e != nil {
		t.Fatal(e)
	}
	if result.UploadsAborted != 1 || result.MultipartsAborted != 1 {
		t.Fatalf("result %+v", result)
	}
	if r.sessionState(live) != "open" || !exists(filepath.Join(r.files.root, mediaPartsDirectory, live)) {
		t.Fatal("live upload aborted")
	}
	if r.sessionState(r.stale) != "aborted" {
		t.Fatal("stale session kept")
	}
}
