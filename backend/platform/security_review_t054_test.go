package platform

import (
	"errors"
	"os"
	"testing"
)

// Review of T054: a hold keeps a recording from its host, as it does from
// retention; release lets the host delete it.
func TestHeldRecordingCannotBeDeletedByItsHost(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.ready(fakeMP4("held"))
	rec := f.rec(id)
	hold := holdOn(t, f.s, f.cid, rec.ConversationID, "recordings", "")
	if st, b, _ := req(t, f.s, "DELETE", f.root+"/recordings/"+id, nil, f.ownerC); st != 409 || errorCode(b) != "on_hold" {
		t.Fatalf("held delete: %d %v", st, b)
	}
	if got := f.rec(id); got.State != recordingReady {
		t.Fatalf("held recording %+v", got)
	}
	if _, e := f.store.Stat(t.Context(), rec.ArtifactKey); e != nil {
		t.Fatalf("held bytes gone: %v", e)
	}
	releaseHold(t, f.s, hold)
	financeOK(t, f.s, "DELETE", f.root+"/recordings/"+id, nil, f.ownerC)
	if _, e := f.store.Stat(t.Context(), rec.ArtifactKey); !errors.Is(e, os.ErrNotExist) {
		t.Fatalf("bytes after delete: %v", e)
	}
}

// A hold on transcripts, or on the call's recordings, keeps the transcript
// text from its host.
func TestHeldTranscriptCannotBeDeletedByItsHost(t *testing.T) {
	f := newCaptionFixture(t)
	id, _ := f.captioned()
	room := f.session(id).ConversationID
	segments := len(f.segments(id))
	if segments == 0 {
		t.Fatal("fixture has no text")
	}
	for _, kind := range []string{"transcripts", "recordings"} {
		hold := holdOn(t, f.s, f.cid, room, kind, "")
		if st, b, _ := req(t, f.s, "DELETE", f.root+"/transcripts/"+id, nil, f.ownerC); st != 409 || errorCode(b) != "on_hold" {
			t.Fatalf("held by %s: %d %v", kind, st, b)
		}
		if f.session(id).State != captionEnded || len(f.segments(id)) != segments {
			t.Fatalf("held by %s: text lost", kind)
		}
		releaseHold(t, f.s, hold)
	}
	financeOK(t, f.s, "DELETE", f.root+"/transcripts/"+id, nil, f.ownerC)
	if len(f.segments(id)) != 0 {
		t.Fatal("text survived the delete")
	}
}

// Production never builds an emailed link from the request's Host header:
// without PUBLIC_BASE_URL nothing is queued (fail closed), and the reset
// answer does not depend on whether the address has an account.
func TestEmailLinksNeedPublicBaseInProduction(t *testing.T) {
	f := newInvitationFixture(t)
	f.s.opts.PublicBaseURL = ""
	f.s.opts.Production = true
	if st, b := f.invite(t, f.founder, "new@example.com", "member"); st != 503 || errorCode(b) != "email_links_unconfigured" {
		t.Fatalf("invitation: %d %v", st, b)
	}
	var invitations, resets, outbox int64
	f.s.db.Model(&CompanyInvitation{}).Count(&invitations)
	for _, email := range []string{"founder@example.com", "nobody@example.com"} {
		if st, b, _ := req(t, f.s, "POST", "/api/auth/password-reset/request", map[string]any{"email": email}, nil); st != 503 || errorCode(b) != "email_links_unconfigured" {
			t.Fatalf("reset for %s: %d %v", email, st, b)
		}
	}
	f.s.db.Model(&PasswordResetToken{}).Count(&resets)
	f.s.db.Model(&EmailOutbox{}).Count(&outbox)
	if invitations != 0 || resets != 0 || outbox != 0 {
		t.Fatalf("queued without a base: %d invitations, %d resets, %d emails", invitations, resets, outbox)
	}
}
