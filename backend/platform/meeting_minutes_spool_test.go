package platform

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

func testMinutesSpool(t *testing.T, root string, limit int64) *minutesSpool {
	t.Helper()
	p, e := openMinutesSpool(root, limit)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(p.close)
	return p
}

// wait puts a sentence of ms milliseconds into the line.
func (p *minutesSpool) wait(t *testing.T, session, user string, at time.Time, ms int) minutesSentence {
	t.Helper()
	d := time.Duration(ms) * time.Millisecond
	draft, e := p.write(minutesSentence{Session: session, User: user, Version: 1, At: at, End: at.Add(d)}, tone(700, d))
	if e != nil {
		t.Fatal(e)
	}
	if e := draft.commit(); e != nil {
		t.Fatal(e)
	}
	return draft.sentence
}

func sentenceUsers(list []minutesSentence) (out []string) {
	for _, m := range list {
		out = append(out, m.User)
	}
	return out
}

// The line keeps sentences in the order of their time, whoever came first,
// with private modes, and finds them again after a restart with their tries.
func TestMinutesSpoolKeepsTheOrderAndSurvivesARestart(t *testing.T) {
	root := filepath.Join(t.TempDir(), "minutes")
	p := testMinutesSpool(t, root, 0)
	begin := time.Now().UTC().Truncate(time.Microsecond)
	p.wait(t, "cap_1", "third", begin.Add(2*time.Second), 100)
	first := p.wait(t, "cap_1", "first", begin, 100)
	p.wait(t, "cap_1", "second", begin.Add(time.Second), 100)
	p.wait(t, "cap_0", "other", begin.Add(time.Minute), 100)
	if got := sentenceUsers(p.oldest("cap_1", -1)); !slices.Equal(got, []string{"first", "second", "third"}) {
		t.Fatalf("order %v", got)
	}
	if got := p.sessions(); !slices.Equal(got, []string{"cap_1", "cap_0"}) {
		t.Fatalf("the session that waits longest is not first: %v", got)
	}
	for path, mode := range map[string]os.FileMode{root: 0700, filepath.Join(root, "cap_1"): 0700, p.path("cap_1", first.file()): 0600} {
		if info, e := os.Stat(path); e != nil || info.Mode().Perm() != mode {
			t.Fatalf("mode %v, want %v (%v)", info.Mode().Perm(), mode, e)
		}
	}
	pcm, e := p.read(first)
	if e != nil || !slices.Equal(pcm, tone(700, 100*time.Millisecond)) {
		t.Fatalf("sound %d samples, %v", len(pcm), e)
	}
	if e := p.retry(first, begin, begin.Add(time.Minute)); e != nil {
		t.Fatal(e)
	}
	// A crash while a sentence was written leaves a half file behind.
	half := p.path("cap_1", minutesTempPrefix+first.file())
	if e := os.WriteFile(half, []byte{1}, 0600); e != nil {
		t.Fatal(e)
	}
	bytes := p.bytes
	p.close()
	p = testMinutesSpool(t, root, 0)
	list := p.oldest("cap_1", -1)
	if !slices.Equal(sentenceUsers(list), []string{"first", "second", "third"}) || p.bytes != bytes || p.count("cap_0") != 1 {
		t.Fatalf("after a restart %v, %d bytes, want %d", list, p.bytes, bytes)
	}
	if got := list[0]; got.Tries != 1 || !got.First.Equal(begin) || !got.Next.Equal(begin.Add(time.Minute)) || !got.At.Equal(first.At) || !got.End.Equal(first.End) || got.Version != 1 {
		t.Fatalf("the try was forgotten: %+v", got)
	}
	if _, e := os.Stat(half); !errors.Is(e, os.ErrNotExist) {
		t.Fatal("a half-written sentence stayed")
	}
	// A settled session leaves nothing behind.
	for _, m := range list {
		if e := p.delete(m); e != nil {
			t.Fatal(e)
		}
	}
	if _, e := os.Stat(filepath.Join(root, "cap_1")); !errors.Is(e, os.ErrNotExist) || p.count("cap_1") != 0 {
		t.Fatal("the folder of a settled session stayed")
	}
	p.drop("cap_0")
	if p.bytes != 0 || len(p.sessions()) != 0 || len(p.used) != 0 {
		t.Fatalf("bytes left %d", p.bytes)
	}
}

// A sentence that does not fit is refused, and room is free again when a
// sentence leaves. A name never leads out of the root.
func TestMinutesSpoolLimitsAndNames(t *testing.T) {
	p := testMinutesSpool(t, filepath.Join(t.TempDir(), "minutes"), 7000)
	now := time.Now().UTC()
	one := p.wait(t, "cap_1", "u1", now, 100) // 3200 bytes
	p.wait(t, "cap_2", "u1", now, 100)
	sentence := minutesSentence{Session: "cap_1", User: "u2", At: now, End: now}
	if _, e := p.write(sentence, tone(1, 100*time.Millisecond)); !errors.Is(e, errMinutesSpoolFull) {
		t.Fatalf("over the limit: %v", e)
	}
	if e := p.delete(one); e != nil {
		t.Fatal(e)
	}
	draft, e := p.write(sentence, tone(1, 100*time.Millisecond))
	if e != nil {
		t.Fatal("no room after a sentence left:", e)
	}
	draft.discard()
	if p.bytes != 3200 || p.count("cap_1") != 0 {
		t.Fatalf("a discarded sentence counts: %d", p.bytes)
	}
	p.used["cap_3"] = minutesSessionBytes
	if _, e := p.write(minutesSentence{Session: "cap_3", User: "u", At: now}, []int16{1}); !errors.Is(e, errMinutesSpoolFull) {
		t.Fatalf("over the limit of one meeting: %v", e)
	}
	for _, name := range []string{"", "..", "../x", "a/b", `a\b`, "a.b", "ä"} {
		if _, e := p.write(minutesSentence{Session: name, User: "u", At: now}, []int16{1}); e == nil {
			t.Errorf("accepted the session %q", name)
		}
		if _, e := p.write(minutesSentence{Session: "cap_1", User: name, At: now}, []int16{1}); e == nil {
			t.Errorf("accepted the speaker %q", name)
		}
	}
}

// One process at a time has a root, and a root that is not private or not
// there is refused without its path in the error.
func TestMinutesSpoolRoot(t *testing.T) {
	root := filepath.Join(t.TempDir(), "minutes")
	p := testMinutesSpool(t, root, 0)
	if _, e := openMinutesSpool(root, 0); !errors.Is(e, errMinutesSpoolTaken) {
		t.Fatalf("a second owner: %v", e)
	}
	p.close()
	testMinutesSpool(t, root, 0)
	public, file, link := filepath.Join(t.TempDir(), "public"), filepath.Join(t.TempDir(), "file"), filepath.Join(t.TempDir(), "link")
	if e := errors.Join(os.Mkdir(public, 0700), os.Chmod(public, 0755), os.WriteFile(file, nil, 0600), os.Symlink(root, link)); e != nil {
		t.Fatal(e)
	}
	for _, bad := range []string{"", "minutes", filepath.Join(t.TempDir(), "missing", "minutes"), public, file, link} {
		if _, e := openMinutesSpool(bad, 0); !errors.Is(e, errMinutesSpoolRoot) || e.Error() != errMinutesSpoolRoot.Error() {
			t.Errorf("root %q: %v", bad, e)
		}
	}
}

func TestMinutesSpoolSweepAndDamage(t *testing.T) {
	p := testMinutesSpool(t, filepath.Join(t.TempDir(), "minutes"), 0)
	now := time.Now().UTC()
	p.wait(t, "cap_1", "old", now.Add(-25*time.Hour), 100)
	p.wait(t, "cap_1", "older", now.Add(-26*time.Hour), 100)
	fresh := p.wait(t, "cap_1", "fresh", now.Add(-23*time.Hour), 100)
	p.wait(t, "cap_2", "fresh", now, 100)
	if got := p.sweep(now.Add(-minutesKept)); len(got) != 1 || got["cap_1"] != 2 || p.count("cap_1") != 1 || p.count("cap_2") != 1 {
		t.Fatalf("swept %v", got)
	}
	if e := os.Truncate(p.path("cap_1", fresh.file()), 3); e != nil {
		t.Fatal(e)
	}
	if _, e := p.read(fresh); !errors.Is(e, errMinutesSound) {
		t.Fatalf("damaged sound: %v", e)
	}
}
