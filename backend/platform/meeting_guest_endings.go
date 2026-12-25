package platform

import (
	"context"
	"time"

	"gorm.io/gorm"
)

// T037 fix 2: a guest's access, once ended, stays ended.
//
// Guest access is checked on every request (guestDenial), but a check that
// is only computed can come back: T036 revives a removed occurrence when a
// series edit generates it again, a removed host can be re-added, and an
// occurrence can be moved later. So every final denial is persisted the
// first time it is seen, by a guest request or by the revocation job: the
// guest moves to state removed with the reason (meeting_cancelled,
// occurrence_removed, occurrence_cancelled, meeting_ended, host_unavailable,
// link_revoked) and its call grants end with provider removal. Nothing ever
// moves a guest out of removed. A revived occurrence therefore needs a new
// link, a new redemption and a new admission; after host_unavailable the
// occurrence's links stay valid, so the same link can be redeemed again (into
// the lobby) once the organizer can host again.

// isLiveGuest: the guest still has access unless a denial says otherwise.
func isLiveGuest(g ConnectMeetingGuest) bool {
	return g.State == guestWaiting || g.State == guestAdmitted
}

// endGuestForGood persists a final denial for one live guest: state removed
// with the reason, its grants ended (provider removal queued), audited. The
// caller holds the room and guest row locks (g is the locked row).
func endGuestForGood(tx *gorm.DB, g ConnectMeetingGuest, reason string, now time.Time) error {
	if e := endGuestsLocked(tx, []ConnectMeetingGuest{g}, guestRemoved, reason, "", now); e != nil {
		return e
	}
	return connectAudit(tx, g.CompanyID, "", "meeting:"+g.MeetingID, "connect_meeting_guest_removed", map[string]any{"guestId": g.ID, "state": g.State}, map[string]any{"guestId": g.ID, "state": guestRemoved, "reason": reason})
}

// finalizeGuestDenial persists the guest's denial, if it still has one, in
// its own transaction (company reference, then room and guest, as
// revokeMeetingGuestGrant locks them). It reports whether the guest was ended.
func (s *Server) finalizeGuestDenial(ctx context.Context, guestID string) (bool, error) {
	ended := false
	// T040: an ended guest's raised hand is lowered in this commit; its hands
	// frame goes out after it.
	ctx, frames := withMeetingHandFrames(ctx)
	defer s.sendMeetingHandFrames(frames)
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var g ConnectMeetingGuest
		if e := tx.Where("id=?", guestID).Limit(1).Find(&g).Error; e != nil || g.ID == "" {
			return e
		}
		if e := lockCompanyReference(tx, g.CompanyID); e != nil {
			return e
		}
		var c Conversation
		if e := lockCommunicationRow(tx, "UPDATE").First(&c, "company_id=? AND id=?", g.CompanyID, g.ConversationID).Error; e != nil {
			return e
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&g, "id=?", g.ID).Error; e != nil {
			return e
		}
		if !isLiveGuest(g) {
			return nil
		}
		gc, e := loadGuestContext(tx, g)
		if e != nil {
			return e
		}
		now := time.Now().UTC()
		denial, e := guestDenial(tx, gc, now)
		if e != nil || denial == "" {
			return e
		}
		ended = true
		return endGuestForGood(tx, g, denial, now)
	})
	return ended && e == nil, e
}

// endOccurrenceGuests is the hook every meeting write that removes or
// cancels an occurrence calls in its own transaction (after the occurrence
// row is written): the occurrence's open links are revoked and its live
// guests are removed with reason (grants and provider removal included), so
// reviving the occurrence later brings none of them back.
//
// Call sites (T036, meetings.go): scheduleOccurrences' removal loop
// ("occurrence_removed"), cancelMeeting for one occurrence
// ("occurrence_cancelled"). The whole-meeting cancel calls endMeetingGuests.
// T036's final series-split code must call it wherever it removes or cancels
// occurrences (see the T037 evidence, merge notes).
//
// Lock order: the caller holds the room, meeting and occurrence rows; then
// links, then guests, then grants (redemption locks occurrence, then link).
func endOccurrenceGuests(tx *gorm.DB, occurrenceID, reason string) error {
	return endGuestsWhere(tx, "occurrence_id", occurrenceID, reason)
}

// endMeetingGuests ends every open link and live guest of the meeting (the
// whole-meeting cancel: no occurrence of it admits guests any more).
func endMeetingGuests(tx *gorm.DB, meetingID, reason string) error {
	return endGuestsWhere(tx, "meeting_id", meetingID, reason)
}

func endGuestsWhere(tx *gorm.DB, column, id, reason string) error {
	now := time.Now().UTC()
	var links []ConnectMeetingGuestLink
	if e := lockCommunicationRow(tx, "UPDATE").Where(column+"=? AND revoked_at IS NULL", id).Order("id").Find(&links).Error; e != nil {
		return e
	}
	for _, l := range links {
		if e := tx.Model(&ConnectMeetingGuestLink{}).Where("id=?", l.ID).Updates(map[string]any{"revoked_at": now, "revoked_by": ""}).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, l.CompanyID, "", "meeting:"+l.MeetingID, "connect_meeting_guest_link_revoked", map[string]any{"linkId": l.ID}, map[string]any{"linkId": l.ID, "state": "revoked", "reason": reason}); e != nil {
			return e
		}
	}
	var guests []ConnectMeetingGuest
	if e := lockCommunicationRow(tx, "UPDATE").Where(column+"=? AND state IN ?", id, []string{guestWaiting, guestAdmitted}).Order("id").Find(&guests).Error; e != nil {
		return e
	}
	for _, g := range guests {
		if e := endGuestForGood(tx, g, reason, now); e != nil {
			return e
		}
	}
	return nil
}

// guestSweepInterval is how often the sweep re-checks one live guest. A
// guest's own requests and its grant's re-authorization are checked (and
// persisted) at once; the sweep only bounds guests that do neither.
const guestSweepInterval = 10 * time.Second

// sweepMeetingGuests is the revocation job's pass over live guests (with or
// without a call grant) not checked for guestSweepInterval, oldest check
// first: each one whose access is gone is ended for good
// (finalizeGuestDenial), so a guest that makes no request is ended too.
// Only the guests it checks get a new checked_at.
func (s *Server) sweepMeetingGuests(ctx context.Context, now time.Time) (int, error) {
	now = now.UTC()
	var guests []ConnectMeetingGuest
	if e := s.db.WithContext(ctx).Where("state IN ? AND checked_at<=?", []string{guestWaiting, guestAdmitted}, now.Add(-guestSweepInterval)).Order("checked_at,id").Limit(200).Find(&guests).Error; e != nil {
		return 0, e
	}
	if len(guests) == 0 {
		return 0, nil
	}
	ids := make([]string, 0, len(guests))
	for _, g := range guests {
		ids = append(ids, g.ID)
	}
	if e := s.db.WithContext(ctx).Model(&ConnectMeetingGuest{}).Where("id IN ?", ids).Update("checked_at", now).Error; e != nil {
		return 0, e
	}
	// One host check per occurrence in this pass (T039: the host is per
	// occurrence; after a transfer it is not the organizer).
	hostOK := map[string]bool{}
	n := 0
	for _, g := range guests {
		if ctx.Err() != nil {
			return n, ctx.Err()
		}
		gc, e := loadGuestContext(s.db.WithContext(ctx), g)
		if e != nil {
			return n, e
		}
		denial := guestRecordDenial(gc)
		if denial == "" {
			denial = occurrenceScheduleDenial(gc.Meeting, gc.Occurrence, now)
		}
		if denial == "" {
			ok, seen := hostOK[gc.Occurrence.ID]
			if !seen {
				if ok, e = meetingOccurrenceHostAvailable(s.db.WithContext(ctx), gc.Meeting, gc.Occurrence.ID); e != nil {
					return n, e
				}
				hostOK[gc.Occurrence.ID] = ok
			}
			if !ok {
				denial = "host_unavailable"
			}
		}
		if denial == "" {
			continue
		}
		ended, e := s.finalizeGuestDenial(ctx, g.ID)
		if e != nil {
			return n, e
		}
		if ended {
			n++
		}
	}
	return n, nil
}
