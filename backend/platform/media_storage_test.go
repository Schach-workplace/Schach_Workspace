package platform

import (
	"context"
	"errors"
	"io"
	"os"
	"strings"
	"testing"
)

func TestFileMediaStoreCommitsAndReplaces(t *testing.T) {
	store, err := NewFileMediaStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	key := "med_0123456789abcdef0123456789abcdef"
	read := func(want string) {
		t.Helper()
		object, err := store.Open(ctx, key)
		if err != nil {
			t.Fatal(err)
		}
		defer object.Close()
		got, err := io.ReadAll(object)
		if err != nil || string(got) != want {
			t.Fatalf("read = %q, %v; want %q", got, err, want)
		}
	}
	if err := store.Put(ctx, key, strings.NewReader("original object")); err != nil {
		t.Fatalf("initial commit: %v", err)
	}
	read("original object")
	if err := store.Put(ctx, key, strings.NewReader("replacement")); err != nil {
		t.Fatalf("replacement commit: %v", err)
	}
	read("replacement")
	ctxCancelled, cancel := context.WithCancel(ctx)
	defer cancel()
	cancel()
	if err := store.Put(ctxCancelled, key, strings.NewReader("cancelled replacement")); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled commit: %v", err)
	}
	read("replacement")
	entries, err := os.ReadDir(store.root)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != key {
		t.Fatalf("unexpected files after commit and cancellation: %v", entries)
	}
}
