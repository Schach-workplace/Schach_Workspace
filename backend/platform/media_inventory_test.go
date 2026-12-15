package platform

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

// T012.04: a paired backup/restore is verified by comparing every DB media row
// with the stored object's size and SHA-256, and every stored object with a row.
func TestVerifyMediaInventoryPairsRowsWithStoredChecksums(t *testing.T) {
	f, add := newMediaFixture(t)
	s, store := f.s, f.store
	add("clean", []byte("verified clean"), true)
	add("uploaded", []byte("verified uploaded"), true)
	add("rejected", []byte("verified rejected"), true)
	add("reserved", []byte("no bytes expected"), false)
	add("unavailable", []byte("known missing"), false)
	missing := add("clean", []byte("missing bytes"), false)
	resized := add("clean", []byte("resized bytes"), true)
	if err := os.WriteFile(filepath.Join(store.root, resized), []byte("short"), 0600); err != nil {
		t.Fatal(err)
	}
	altered := add("clean", []byte("altered bytes"), true)
	if err := os.WriteFile(filepath.Join(store.root, altered), []byte("ALTERED BYTES"), 0600); err != nil {
		t.Fatal(err)
	}
	purged := add("purged", []byte("purged but present"), true)
	orphan := newID("med")
	if err := store.Put(t.Context(), orphan, bytes.NewReader([]byte("no row"))); err != nil {
		t.Fatal(err)
	}

	report, err := s.VerifyMediaInventory(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if report.Verified != 3 || report.Unavailable != 1 || report.RowsChecked != 7 || report.ObjectsChecked != 7 {
		t.Fatalf("counts %+v", report)
	}
	for name, check := range map[string]struct {
		issue MediaInventoryIssue
		id    string
	}{
		"missing":          {report.Missing, missing},
		"sizeMismatch":     {report.SizeMismatch, resized},
		"checksumMismatch": {report.ChecksumMismatch, altered},
		"orphaned":         {report.Orphaned, orphan},
		"purgedWithBytes":  {report.PurgedWithBytes, purged},
	} {
		if check.issue.Count != 1 || len(check.issue.Sample) != 1 || check.issue.Sample[0] != check.id {
			t.Fatalf("%s: %+v", name, check.issue)
		}
	}
	if report.Consistent() {
		t.Fatal("drift reported as consistent")
	}

	// Repairing the drift yields a consistent paired inventory; the check never mutates.
	for _, id := range []string{missing, resized, altered} {
		if err := s.db.Model(&CommunicationMedia{}).Where("id=?", id).Update("state", "unavailable").Error; err != nil {
			t.Fatal(err)
		}
		_ = store.Delete(t.Context(), id)
	}
	_ = store.Delete(t.Context(), purged)
	_ = store.Delete(t.Context(), orphan)
	report, err = s.VerifyMediaInventory(t.Context())
	if err != nil || !report.Consistent() || report.Verified != 3 || report.Unavailable != 4 {
		t.Fatalf("repaired inventory %+v %v", report, err)
	}
	if mediaState(t, s, missing) != "unavailable" {
		t.Fatal("verification changed state")
	}
}
