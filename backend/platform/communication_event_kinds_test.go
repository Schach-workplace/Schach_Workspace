package platform

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
)

// Connect 2.0 T010 / C07: producer, invalidation and client registries must
// agree on every event-kind spelling.
func TestCommunicationEventKindsMatchSharedRegistry(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "shared", "communication", "events.ts"))
	if err != nil {
		t.Fatalf("read shared registry: %v", err)
	}
	block := regexp.MustCompile(`(?s)COMMUNICATION_EVENT_KINDS = \[(.*?)\] as const`).FindSubmatch(raw)
	if block == nil {
		t.Fatal("COMMUNICATION_EVENT_KINDS not found in shared registry")
	}
	shared := []string{}
	for _, m := range regexp.MustCompile(`"([a-z_]+)"`).FindAllSubmatch(block[1], -1) {
		shared = append(shared, string(m[1]))
	}
	version := regexp.MustCompile(`COMMUNICATION_EVENT_SCHEMA_VERSION = (\d+)`).FindSubmatch(raw)
	if version == nil || string(version[1]) != "3" || communicationEventSchemaVersion != 3 {
		t.Fatalf("schema version drift: shared=%q go=%d", version, communicationEventSchemaVersion)
	}
	goKinds := append([]string(nil), communicationEventKinds...)
	sort.Strings(shared)
	sort.Strings(goKinds)
	if strings.Join(shared, ",") != strings.Join(goKinds, ",") {
		t.Fatalf("event kinds drift\nshared: %v\ngo:     %v", shared, goKinds)
	}
}

func TestEveryEmittedCommunicationEventKindIsRegistered(t *testing.T) {
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	registered := map[string]bool{}
	for _, k := range communicationEventKinds {
		registered[k] = true
	}
	emit := regexp.MustCompile(`appendCommunicationEvent(?:WithCall)?\(tx, [^,]+, "([a-z_]+)"`)
	assign := regexp.MustCompile(`kind :?= "([a-z_]+)"`)
	variableEmit := regexp.MustCompile(`appendCommunicationEvent(?:WithCall)?\(tx, [^,]+, kind,`)
	seen := 0
	for _, name := range files {
		if strings.HasSuffix(name, "_test.go") {
			continue
		}
		src, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(src), `"record_updated"`) {
			t.Errorf("%s uses unregistered spelling record_updated; producers emit record_revised", name)
		}
		patterns := []*regexp.Regexp{emit}
		if variableEmit.Match(src) {
			// Only files that emit a computed kind assign it to `kind`.
			patterns = append(patterns, assign)
		}
		for _, re := range patterns {
			for _, m := range re.FindAllSubmatch(src, -1) {
				seen++
				if !registered[string(m[1])] {
					t.Errorf("%s emits unregistered event kind %q", name, m[1])
				}
			}
		}
	}
	if seen < 15 {
		t.Fatalf("expected to find the event producers, found %d literals", seen)
	}
}

func TestRecordRevisionInvalidatesIntelligence(t *testing.T) {
	if !communicationEventInvalidatesIntelligence(eventRecordRevised) {
		t.Fatal("record_revised must invalidate derived intelligence (C07)")
	}
	if communicationEventPurgesIntelligence(eventRecordRevised) {
		t.Fatal("a revision invalidates but does not purge")
	}
	if communicationEventInvalidatesIntelligence(eventMessageCreated) {
		t.Fatal("new messages do not invalidate existing intelligence")
	}
}
