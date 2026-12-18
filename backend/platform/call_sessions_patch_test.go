package platform

import "testing"

// Batch 2 integration (T034 review): an archived voice room is read-only
// until restored, and a PATCH that changes nothing writes nothing (no version
// bump, no audit row, no event).
func TestVoiceRoomPatchRefusesArchivedChangesAndIgnoresNoOps(t *testing.T) {
	f := newHuddleFixture(t, "channel")
	room := financeOK(t, f.s, "POST", f.roomPath(), map[string]any{"name": "Standup", "kind": "audio"}, f.aliceC)["voiceRoom"].(map[string]any)
	version := room["version"]
	audits := func() int {
		return len(connectAudits(t, f.s, f.cid, "connect_voice_room_updated")) +
			len(connectAudits(t, f.s, f.cid, "connect_voice_room_archived")) +
			len(connectAudits(t, f.s, f.cid, "connect_voice_room_restored"))
	}
	events := func() int64 { return f.eventCount(t, eventCallSessionChanged, "") }

	// No-op: the same name, no archive flag; and archived=false on an open room.
	beforeAudits, beforeEvents := audits(), events()
	for _, body := range []map[string]any{
		{"expectedVersion": version, "name": "Standup"},
		{"expectedVersion": version, "name": "  Standup  "},
		{"expectedVersion": version, "archived": false},
		{"expectedVersion": version},
	} {
		b := financeOK(t, f.s, "PATCH", f.roomPath(), body, f.aliceC)
		if got := b["voiceRoom"].(map[string]any)["version"]; got != version {
			t.Fatalf("a no-op PATCH %v bumped the version to %v", body, got)
		}
	}
	if audits() != beforeAudits || events() != beforeEvents {
		t.Fatal("a no-op PATCH wrote an audit row or an event")
	}

	// Archive, then a rename of the archived room is refused.
	archived := financeOK(t, f.s, "PATCH", f.roomPath(), map[string]any{"expectedVersion": version, "archived": true}, f.aliceC)["voiceRoom"].(map[string]any)
	version = archived["version"]
	st, b, _ := req(t, f.s, "PATCH", f.roomPath(), map[string]any{"expectedVersion": version, "name": "Renamed"}, f.aliceC)
	if st != 409 || errorCode(b) != "voice_room_archived" {
		t.Fatalf("an archived voice room was renamed: %d %v", st, b)
	}
	st, b, _ = req(t, f.s, "PATCH", f.roomPath(), map[string]any{"expectedVersion": version, "name": "Renamed", "archived": true}, f.aliceC)
	if st != 409 || errorCode(b) != "voice_room_archived" {
		t.Fatalf("an archived voice room was renamed while staying archived: %d %v", st, b)
	}
	// Archiving it again is a no-op.
	beforeAudits = audits()
	if got := financeOK(t, f.s, "PATCH", f.roomPath(), map[string]any{"expectedVersion": version, "archived": true}, f.aliceC)["voiceRoom"].(map[string]any)["version"]; got != version {
		t.Fatal("re-archiving bumped the version", got)
	}
	if audits() != beforeAudits {
		t.Fatal("re-archiving wrote an audit row")
	}
	var stored CommunicationVoiceRoom
	if e := f.s.db.First(&stored, "id=?", room["id"]).Error; e != nil || stored.Name != "Standup" || stored.State != voiceRoomArchived {
		t.Fatalf("stored room changed %+v %v", stored, e)
	}

	// Restoring (with a rename) is the one change it accepts.
	restored := financeOK(t, f.s, "PATCH", f.roomPath(), map[string]any{"expectedVersion": version, "archived": false, "name": "Daily"}, f.aliceC)["voiceRoom"].(map[string]any)
	if restored["state"] != voiceRoomOpen || restored["name"] != "Daily" || restored["version"] == version {
		t.Fatalf("restore %v", restored)
	}
	if len(connectAudits(t, f.s, f.cid, "connect_voice_room_restored")) != 1 {
		t.Fatal("restore not audited")
	}
}
