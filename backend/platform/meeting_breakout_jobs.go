package platform

import (
	"context"
	"errors"
	"strings"
	"time"

	"gorm.io/gorm"
)

// T042.04: closing breakout rooms without a request. RunMeetingBreakouts
// runs every second with the other communication jobs (communication
// worker). All its state is in the database, so a restart or another replica
// continues where it stopped, and every step is safe to repeat:
//
//  1. breakout grants whose access is gone end (with provider removal);
//  2. open sets whose deadline passed, or whose call or meeting is over, are
//     closed: everyone's place is the main room again;
//  3. every breakoutPresenceInterval, per open set, the provider is asked who
//     is in which room. No host or co-host in any room for
//     breakoutHostAbsentWindow (a crashed host) closes the set; a guest
//     without a member in its room for guestAloneWindow goes back to the main
//     room. An unanswered provider query changes nothing.

const (
	breakoutPresenceInterval = 10 * time.Second
	breakoutHostAbsentWindow = 5 * time.Minute
	breakoutGrantBatch       = 500
	breakoutSetBatch         = 200
	// What is kept for diagnosis after an opening.
	breakoutAnnouncementRetention = 7 * 24 * time.Hour
	breakoutGrantRetention        = 30 * 24 * time.Hour
	breakoutPruneBatch            = 500
)

func (s *Server) RunMeetingBreakouts(ctx context.Context, now time.Time) (int, error) {
	now = now.UTC()
	revoked, e1 := s.revokeBreakoutGrants(ctx, now)
	closed, e2 := s.closeDueBreakouts(ctx, now)
	var changed int
	var e3 error
	if s.callsConfigured() {
		changed, e3 = s.checkBreakoutPresence(ctx, now)
	}
	return revoked + closed + changed, errors.Join(e1, e2, e3)
}

// withBreakoutSet runs fn on the set under the meeting's room row lock and
// wakes the members it returns.
func (s *Server) withBreakoutSet(ctx context.Context, b ConnectBreakoutSet, fn func(*gorm.DB, *ConnectBreakoutSet) ([]string, error)) error {
	var users []string
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var c Conversation
		if e := lockCommunicationRow(tx, "UPDATE").First(&c, "company_id=? AND id=?", b.CompanyID, b.ConversationID).Error; e != nil {
			return e
		}
		current, e := lockBreakoutSet(tx, b.CompanyID, b.OccurrenceID)
		if e != nil {
			return e
		}
		// Closed or reopened meanwhile: what was seen is about the past.
		if current.State != breakoutOpen || current.Generation != b.Generation {
			return nil
		}
		users, e = fn(tx, &current)
		return e
	})
	if e != nil {
		return e
	}
	for _, user := range users {
		s.realtime.publishUser(b.CompanyID, user)
	}
	return nil
}

// revokeBreakoutGrants re-authorizes active breakout grants, oldest check
// first, and ends those whose access is gone. Host actions, removals and
// closings end grants in their own commit; this bounds everything else (a
// session, device, company or room membership that ended) to about a second.
func (s *Server) revokeBreakoutGrants(ctx context.Context, now time.Time) (int, error) {
	var grants []ConnectBreakoutGrant
	if e := s.db.WithContext(ctx).Where("active=?", true).Order("checked_at,id").Limit(breakoutGrantBatch).Find(&grants).Error; e != nil {
		return 0, e
	}
	n := 0
	var failures []error
	for _, g := range grants {
		if ctx.Err() != nil {
			break
		}
		item, cancel := context.WithTimeout(ctx, communicationJobItemDeadline)
		revoked, e := s.revokeBreakoutGrantIfDenied(item, g, now)
		cancel()
		if e != nil {
			failures = append(failures, e)
		} else if revoked {
			n++
		}
	}
	return n, errors.Join(failures...)
}

func (s *Server) revokeBreakoutGrantIfDenied(ctx context.Context, g ConnectBreakoutGrant, now time.Time) (bool, error) {
	// checked_at first, so a failing grant goes to the back of the next pass.
	if e := s.db.WithContext(ctx).Model(&ConnectBreakoutGrant{}).Where("id=?", g.ID).Update("checked_at", now).Error; e != nil {
		return false, e
	}
	company := g.CompanyID
	if g.PrincipalKind == principalGuest {
		company = ""
	}
	e := s.withAuthorizedBreakoutGrant(ctx, liveKitClaims{Subject: g.Identity, Video: map[string]any{"room": g.MediaRoom}}, company, g.RoomID, false, nil)
	if e == nil {
		return false, nil
	}
	var refused *apiError
	if !errors.As(e, &refused) {
		return false, e
	}
	e = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var c Conversation
		if e := lockCommunicationRow(tx, "UPDATE").First(&c, "company_id=? AND id=?", g.CompanyID, g.ConversationID).Error; e != nil {
			return e
		}
		return endBreakoutGrantsLocked(tx, tx.Where("id=?", g.ID))
	})
	return e == nil, e
}

// closeDueBreakouts closes every open set that has a reason to (idempotent:
// a set closes once).
func (s *Server) closeDueBreakouts(ctx context.Context, now time.Time) (int, error) {
	var open []ConnectBreakoutSet
	if e := s.db.WithContext(ctx).Where("state=?", breakoutOpen).Order("id").Find(&open).Error; e != nil {
		return 0, e
	}
	n := 0
	var failures []error
	for _, b := range open {
		if ctx.Err() != nil {
			break
		}
		item, cancel := context.WithTimeout(ctx, communicationJobItemDeadline)
		reason, e := breakoutCloseReason(s.db.WithContext(item), b, now)
		if e == nil && reason != "" {
			e = s.withBreakoutSet(item, b, func(tx *gorm.DB, current *ConnectBreakoutSet) ([]string, error) {
				// Decided again under the lock: a moderator may just have
				// cancelled the countdown.
				reason, e := breakoutCloseReason(tx, *current, now)
				if e != nil || reason == "" {
					return nil, e
				}
				n++
				return closeBreakoutsLocked(tx, current, reason, breakoutSystemActor, now)
			})
		}
		cancel()
		if e != nil {
			failures = append(failures, e)
		}
	}
	return n, errors.Join(failures...)
}

// checkBreakoutPresence asks the provider about the sets due for a check.
func (s *Server) checkBreakoutPresence(ctx context.Context, now time.Time) (int, error) {
	var due []ConnectBreakoutSet
	if e := s.db.WithContext(ctx).Where("state=? AND (presence_checked_at IS NULL OR presence_checked_at<=?)", breakoutOpen, now.Add(-breakoutPresenceInterval)).
		Order("presence_checked_at,id").Limit(breakoutSetBatch).Find(&due).Error; e != nil {
		return 0, e
	}
	n := 0
	var failures []error
	for _, b := range due {
		if ctx.Err() != nil {
			break
		}
		if e := s.db.WithContext(ctx).Model(&ConnectBreakoutSet{}).Where("id=?", b.ID).Update("presence_checked_at", now).Error; e != nil {
			failures = append(failures, e)
			continue
		}
		changed, e := s.checkBreakoutSetPresence(ctx, b, now)
		if e != nil {
			failures = append(failures, e)
		}
		n += changed
	}
	return n, errors.Join(failures...)
}

func (s *Server) checkBreakoutSetPresence(ctx context.Context, b ConnectBreakoutSet, now time.Time) (int, error) {
	db := s.db.WithContext(ctx)
	var call CommunicationCall
	if e := db.First(&call, "company_id=? AND id=?", b.CompanyID, b.CallID).Error; e != nil {
		return 0, e
	}
	var grants []ConnectBreakoutGrant
	if e := db.Where("set_id=? AND active=?", b.ID, true).Order("id").Find(&grants).Error; e != nil {
		return 0, e
	}
	media := map[string]bool{call.Room: true}
	for _, g := range grants {
		media[g.MediaRoom] = true
	}
	present := map[string]bool{}
	withMember := map[string]bool{}
	for room := range media {
		item, cancel := context.WithTimeout(ctx, communicationJobItemDeadline)
		identities, e := s.callRoomIdentities(item, room)
		cancel()
		if e != nil {
			return 0, e
		}
		for _, identity := range identities {
			present[identity] = true
			if identity != "" && !strings.HasPrefix(identity, guestIdentityPrefix) {
				withMember[room] = true
			}
		}
	}
	changed := 0
	var alone []string
	for _, g := range grants {
		if g.PrincipalKind != principalGuest || g.JoinedAt == nil {
			continue
		}
		since := g.AloneSince
		if withMember[g.MediaRoom] {
			if since != nil {
				if e := db.Model(&ConnectBreakoutGrant{}).Where("id=?", g.ID).Update("alone_since", nil).Error; e != nil {
					return changed, e
				}
			}
		} else if since == nil {
			if e := db.Model(&ConnectBreakoutGrant{}).Where("id=?", g.ID).Update("alone_since", now).Error; e != nil {
				return changed, e
			}
		} else if now.Sub(*since) >= guestAloneWindow {
			alone = append(alone, g.ID)
		}
	}
	e := s.withBreakoutSet(ctx, b, func(tx *gorm.DB, current *ConnectBreakoutSet) ([]string, error) {
		moderators, e := breakoutModeratorIdentities(tx, *current)
		if e != nil {
			return nil, e
		}
		here := false
		for _, identity := range moderators {
			here = here || present[identity]
		}
		since := current.ModeratorAbsentSince
		switch {
		case here && since != nil:
			e = tx.Model(&ConnectBreakoutSet{}).Where("id=?", current.ID).Update("moderator_absent_since", nil).Error
		case !here && since == nil:
			e = tx.Model(&ConnectBreakoutSet{}).Where("id=?", current.ID).Update("moderator_absent_since", now).Error
		case !here && now.Sub(*since) >= breakoutHostAbsentWindow:
			changed++
			return closeBreakoutsLocked(tx, current, breakoutReasonHostAbsent, breakoutSystemActor, now)
		}
		if e != nil {
			return nil, e
		}
		for _, id := range alone {
			var g ConnectBreakoutGrant
			if e := tx.Where("id=? AND active=?", id, true).Limit(1).Find(&g).Error; e != nil {
				return nil, e
			}
			place, e := readBreakoutAssignment(tx, b.CompanyID, b.OccurrenceID, g.PrincipalID)
			if e != nil {
				return nil, e
			}
			if g.ID == "" || !place.InRoom || place.Generation != g.Generation {
				continue // Moved meanwhile.
			}
			if e := returnToMain(tx, *current, place, breakoutReturnedAlone, breakoutSystemActor, now); e != nil {
				return nil, e
			}
			changed++
		}
		return nil, nil
	})
	return changed, e
}

// breakoutModeratorIdentities are the live provider identities, in the main
// room and the breakout rooms, of the occurrence's host and co-hosts.
func breakoutModeratorIdentities(tx *gorm.DB, b ConnectBreakoutSet) ([]string, error) {
	var m ConnectMeeting
	if e := tx.First(&m, "company_id=? AND id=?", b.CompanyID, b.MeetingID).Error; e != nil {
		return nil, e
	}
	c, e := readMeetingControl(tx, m, ConnectMeetingOccurrence{ID: b.OccurrenceID})
	if e != nil {
		return nil, e
	}
	var cohosts []string
	if e := tx.Model(&ConnectMeetingParticipant{}).Where("company_id=? AND occurrence_id=? AND role=?", b.CompanyID, b.OccurrenceID, meetingRoleCohost).Pluck("principal_id", &cohosts).Error; e != nil {
		return nil, e
	}
	people := []string{}
	for _, id := range append(cohosts, meetingHostOf(m, c)) {
		role, _, e := memberRoleIn(tx, m, c, id)
		if e != nil {
			return nil, e
		}
		if moderatorRole(role) {
			people = append(people, id)
		}
	}
	out := []string{}
	if len(people) == 0 {
		return out, nil
	}
	e = tx.Raw(`SELECT identity FROM communication_call_grants WHERE company_id=? AND call_id=? AND active=? AND user_id IN ?
UNION ALL SELECT identity FROM connect_breakout_grants WHERE set_id=? AND active=? AND principal_id IN ?`, b.CompanyID, b.CallID, true, people, b.ID, true, people).Scan(&out).Error
	return out, e
}

// breakoutOccupancy is how many people the provider has in the call's open
// breakout rooms: a main room that is empty because everyone is in a breakout
// room does not end the call. SEAM (T028): every rule that ends a call
// because nobody is in it asks this too.
func (s *Server) breakoutOccupancy(ctx context.Context, companyID, callID string) (int, error) {
	b, e := openBreakoutSetForCall(s.db.WithContext(ctx), companyID, callID)
	if e != nil || b.ID == "" {
		return 0, e
	}
	var rooms []string
	if e := s.db.WithContext(ctx).Model(&ConnectBreakoutGrant{}).Where("set_id=? AND active=?", b.ID, true).Distinct().Order("media_room").Pluck("media_room", &rooms).Error; e != nil {
		return 0, e
	}
	total := 0
	for _, room := range rooms {
		n, e := s.liveKitRoomOccupancy(ctx, room)
		if e != nil {
			return 0, e
		}
		total += n
	}
	return total, nil
}

// pruneMeetingBreakouts deletes old announcements and ended breakout grants,
// a bounded batch of each per run (run with the minute retention job).
func (s *Server) pruneMeetingBreakouts(ctx context.Context, now time.Time) (int, error) {
	db := s.db.WithContext(ctx)
	count := 0
	for _, old := range []struct {
		model any
		where string
		args  []any
	}{
		{&ConnectBreakoutAnnouncement{}, "created_at<?", []any{now.Add(-breakoutAnnouncementRetention)}},
		{&ConnectBreakoutGrant{}, "active=? AND created_at<?", []any{false, now.Add(-breakoutGrantRetention)}},
	} {
		var ids []string
		if e := db.Model(old.model).Where(old.where, old.args...).Order("created_at,id").Limit(breakoutPruneBatch).Pluck("id", &ids).Error; e != nil {
			return count, e
		}
		if len(ids) == 0 {
			continue
		}
		deleted := db.Where("id IN ?", ids).Delete(old.model)
		if deleted.Error != nil {
			return count, deleted.Error
		}
		count += int(deleted.RowsAffected)
	}
	return count, nil
}
