package platform

import "testing"

func TestDirectCallHangupEndsForBothParticipants(t *testing.T) {
	for _, side := range []string{"caller", "callee"} {
		t.Run(side, func(t *testing.T) {
			f := newLifecycleFixture(t, "dm")
			caller, callee := f.active(t)
			if st, b := f.token(t, f.webC, f.web); st != 200 {
				t.Fatalf("callee could not get a join grant: %d %v", st, b)
			}
			cookie, device, reservation := f.ownerC, f.ownerDevice, caller
			if side == "callee" {
				cookie, device, reservation = f.webC, f.web, callee
			}

			f.mustReport(t, cookie, device, reservation, 2, "left", "user_left")

			for _, other := range []string{f.owner, f.member} {
				if p := f.participant(t, other); p.State != participantLeft {
					t.Fatalf("ended call still has a participant in %q", p.State)
				}
			}
			call := f.load(t)
			if call.State != "ended" || call.Phase != callPhaseEnded || call.EndReason != "participant_hung_up" || call.EndedAt == "" {
				t.Fatalf("unexpected call outcome: %+v", call)
			}
			if st, b := f.report(t, cookie, device, reservation, 2, "left", "user_left"); st != 410 || errorCode(b) != "call_ended" {
				t.Fatalf("repeated hang-up: %d %v", st, b)
			}
			if audiences := f.audiences(t, eventCallEnded); len(audiences) != 1 || len(audiences[0]) != 2 {
				t.Fatalf("expected one terminal event for both participants, got %v", audiences)
			}
			var activeGrants, cleanupJobs int64
			f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND active=?", f.call, true).Count(&activeGrants)
			f.s.db.Model(&CommunicationCallJob{}).Where("call_id=? AND operation=?", f.call, "DeleteRoom").Count(&cleanupJobs)
			if activeGrants != 0 || cleanupJobs != 1 {
				t.Fatalf("expected no join grants and one room cleanup job, got %d and %d", activeGrants, cleanupJobs)
			}
		})
	}
}

func TestDirectCallHangupRequiresAnAnswerReservation(t *testing.T) {
	f := newLifecycleFixture(t, "dm")
	f.token(t, f.ownerC, f.ownerDevice)
	if st, b := f.report(t, f.webC, f.web, "no-reservation", 1, "left", "user_left"); st != 409 || errorCode(b) != "stale_reservation" {
		t.Fatalf("unanswered callee reported a hang-up: %d %v", st, b)
	}
	if call := f.load(t); call.State != "active" || call.Phase != callPhaseRinging {
		t.Fatalf("unanswered callee ended a ringing call: %+v", call)
	}

	st, code, reservation := f.answer(t, f.webC, f.web)
	if st != 200 {
		t.Fatalf("callee could not answer: %d %s", st, code)
	}
	f.mustReport(t, f.webC, f.web, reservation, 1, "left", "user_left")
	if call := f.load(t); call.Phase != callPhaseEnded {
		t.Fatalf("answered callee could not hang up before media connected: %+v", call)
	}
}
