package platform

import (
	"encoding/json"
	"fmt"
	"time"

	"gorm.io/gorm"
)

// T036: the series/occurrence engine: expanding a series into occurrences
// and reconciling stored occurrences with an edited series.

type meetingPlan struct {
	local      string
	start, end time.Time
	resolution string
}

// planOccurrences expands and resolves the series of m.
func planOccurrences(m ConnectMeeting, rec *meetingRecurrence) ([]meetingPlan, error) {
	zone, e := loadMeetingZone(m.TimeZone)
	if e != nil {
		return nil, e
	}
	start, ok := parseWallTime(m.LocalStart)
	if !ok {
		return nil, invalid("Choose a valid start (YYYY-MM-DDTHH:MM).")
	}
	walls, e := expandRecurrence(start, rec)
	if e != nil {
		return nil, e
	}
	plans := make([]meetingPlan, 0, len(walls))
	for _, w := range walls {
		at, resolution := resolveWallTime(w, zone)
		plans = append(plans, meetingPlan{local: w.String(), start: at, end: at.Add(time.Duration(m.DurationMinutes) * time.Minute), resolution: resolution})
	}
	return plans, nil
}

// scheduleOccurrences reconciles the stored occurrences of m with its rule.
// Occurrences that started (or have a call) are history and never change.
// A future occurrence keeps its ID when the series still generates its
// recurrence wall time; it moves (new version and reminder) when the times
// changed, unless the organizer rescheduled it individually. Future
// occurrences the series no longer generates are removed.
func scheduleOccurrences(tx *gorm.DB, m *ConnectMeeting, now time.Time) error {
	rec := meetingRecurrenceOf(*m)
	plans, e := planOccurrences(*m, rec)
	if e != nil {
		return e
	}
	if rec != nil {
		m.RRule = rec.rrule(plans[len(plans)-1].start)
	} else {
		m.RRule = ""
	}
	var existing []ConnectMeetingOccurrence
	if e := tx.Where("company_id=? AND meeting_id=?", m.CompanyID, m.ID).Find(&existing).Error; e != nil {
		return e
	}
	ended, e := endedMeetingOccurrences(tx, *m)
	if e != nil {
		return e
	}
	byLocal := map[string]*ConnectMeetingOccurrence{}
	for i := range existing {
		byLocal[existing[i].RecurrenceLocal] = &existing[i]
	}
	kept := map[string]bool{}
	for _, p := range plans {
		kept[p.local] = true
		o, found := byLocal[p.local]
		if !found {
			// Never create an occurrence in the past (with the minute of clock
			// skew a new start may have, as validFutureStart; an instant
			// meeting starts now): a running series is split instead.
			if p.start.Before(now.Add(-time.Minute)) {
				return invalid("This change would put a meeting in the past. Choose a later start.")
			}
			row := ConnectMeetingOccurrence{ID: newID("mocc"), CompanyID: m.CompanyID, MeetingID: m.ID, ConversationID: m.ConversationID, RecurrenceLocal: p.local, TimeZone: m.TimeZone,
				LocalStart: p.local, StartAt: p.start, EndAt: p.end, Resolution: p.resolution, State: meetingScheduled, Version: 1, Sequence: m.Sequence,
				ReminderAt: meetingReminderAt(p.start, m.ReminderMinutes, now)}
			if e := tx.Create(&row).Error; e != nil {
				return e
			}
			continue
		}
		if occurrenceIsHistory(*o, now) || ended[o.ID] != nil {
			continue
		}
		if !o.Overridden && p.start.Before(now.Add(-time.Minute)) {
			return invalid("This change would put a meeting in the past. Choose a later start.")
		}
		updates := map[string]any{"reminder_lease_token": "", "reminder_lease_until": nil, "reminder_attempts": 0}
		if o.State == meetingRemoved {
			updates["state"] = meetingScheduled
		}
		if !o.Overridden {
			updates["time_zone"], updates["local_start"], updates["start_at"], updates["end_at"], updates["resolution"] = m.TimeZone, p.local, p.start, p.end, p.resolution
		}
		start := p.start
		if o.Overridden {
			start = o.StartAt
		}
		changed := o.State == meetingRemoved || (!o.Overridden && (!o.StartAt.Equal(p.start) || !o.EndAt.Equal(p.end) || o.TimeZone != m.TimeZone))
		if changed {
			updates["version"], updates["sequence"] = o.Version+1, m.Sequence
		}
		// One reminder per occurrence version: a reminder already sent for this
		// version is not re-armed (a new lead time alone sends nothing twice);
		// a moved occurrence has a new version and gets a new reminder.
		if o.State != meetingCancelled && (changed || o.RemindedVersion != o.Version) {
			updates["reminder_at"] = meetingReminderAt(start, m.ReminderMinutes, now)
		}
		if e := tx.Model(&ConnectMeetingOccurrence{}).Where("id=?", o.ID).Updates(updates).Error; e != nil {
			return e
		}
	}
	for _, o := range existing {
		if kept[o.RecurrenceLocal] || o.State == meetingRemoved || occurrenceIsHistory(o, now) || ended[o.ID] != nil {
			continue
		}
		if e := tx.Model(&ConnectMeetingOccurrence{}).Where("id=?", o.ID).Updates(map[string]any{"state": meetingRemoved, "version": o.Version + 1, "sequence": m.Sequence,
			"reminder_at": nil, "reminder_lease_token": "", "reminder_lease_until": nil}).Error; e != nil {
			return e
		}
		// T037: a removed occurrence's guests and links end for good.
		if e := endOccurrenceGuests(tx, o.ID, "occurrence_removed"); e != nil {
			return e
		}
	}
	return nil
}

// occurrenceIsHistory: an occurrence that started (or had a call started for
// it) is history. It never changes again: not its time, its answers or its
// reminders.
func occurrenceIsHistory(o ConnectMeetingOccurrence, now time.Time) bool {
	return !o.StartAt.After(now) || o.CallID != ""
}

// seriesHistory lists the occurrences of m that are history.
func seriesHistory(tx *gorm.DB, m ConnectMeeting, now time.Time) ([]ConnectMeetingOccurrence, error) {
	var rows []ConnectMeetingOccurrence
	if e := tx.Where("company_id=? AND meeting_id=? AND state<>?", m.CompanyID, m.ID, meetingRemoved).Order("recurrence_local, id").Find(&rows).Error; e != nil {
		return nil, e
	}
	ended, e := endedMeetingOccurrences(tx, m)
	if e != nil {
		return nil, e
	}
	out := []ConnectMeetingOccurrence{}
	for _, o := range rows {
		if occurrenceIsHistory(o, now) || ended[o.ID] != nil {
			out = append(out, o)
		}
	}
	return out, nil
}

// seriesEdit is a "this and following" change of a running series.
type seriesEdit struct {
	next       ConnectMeeting     // the series fields after the edit (title, zone, duration, reminder)
	rule       *meetingRecurrence // the edited rule (nil: keep the current rule)
	localStart string             // the new first start ("" : the next meeting the rule generates)
	invitees   *[]string          // the new attendees (nil: the current ones)
}

// splitSeries applies a time or rule edit to a series that already has
// history ("this and following", RFC 5545 style): the current series ends at
// its last held occurrence (UNTIL; its past occurrences, answers and reminders
// are untouched), its other occurrences are removed, and a new series linked
// to it (previous_series_id / next_series_id) starts at the first meeting
// after both now and the held ones. No occurrence is ever created in the past.
//
// COUNT counts every meeting of the series, the held ones included: a series
// of 10 with 3 held continues as a series of 7.
//
// An occurrence whose slot (RECURRENCE-ID) is before the split stays with the
// old series even if it was moved after the split (slotsBeforeSplit): the old
// series' UNTIL covers its slot, it keeps its time, answers and reminder, and
// it can still be moved, cancelled and answered on its own.
//
// The exceptions of the removed future occurrences carry over to the new
// series by the civil date of their slot (carryExceptions): a cancelled
// meeting stays cancelled, a moved one keeps its time and per-occurrence
// answers are copied, also when the time of day or zone changes. Exceptions on
// dates the new rule generates nothing on are dropped and audited. Series answers
// start again at needs_action (the time or rule changed, as in iTIP).
func (s *Server) splitSeries(tx *gorm.DB, a *conversationScope, current ConnectMeeting, history []ConnectMeetingOccurrence, edit seriesEdit, now time.Time) (ConnectMeeting, error) {
	var next ConnectMeeting
	if current.Kind != "recurring" {
		return next, meetingStartedError()
	}
	zone, e := loadMeetingZone(edit.next.TimeZone)
	if e != nil {
		return next, e
	}
	rule := edit.rule
	if rule == nil {
		rule = meetingRecurrenceOf(current)
	}
	if rule == nil {
		return next, invalid("This series has no repeat rule.")
	}
	rec := *rule
	rec.ByDay = append([]string(nil), rule.ByDay...)
	// Every new meeting starts after now and after the last held one (a call
	// may have started early).
	threshold := now
	for _, o := range history {
		if o.StartAt.After(threshold) {
			threshold = o.StartAt
		}
	}
	// The old series ends at its last held slot at the earliest: a held
	// meeting may have been moved earlier from a later slot (held on Friday the
	// 7th for slot Monday the 17th). cutoff is the later of the threshold and
	// that slot. Occurrences whose slot (RECURRENCE-ID) is not after cutoff stay
	// with the old series, as in iCalendar (RECURRENCE-ID <= UNTIL belongs to
	// the old master), even when they were moved to a time after the split;
	// every new meeting's slot is after cutoff, so no slot is generated twice.
	oldZone, e := loadMeetingZone(current.TimeZone)
	if e != nil {
		return next, e
	}
	cutoff := threshold
	for _, o := range history {
		if w, ok := parseWallTime(o.RecurrenceLocal); ok {
			if at, _ := resolveWallTime(w, oldZone); at.After(cutoff) {
				cutoff = at
			}
		}
	}
	kept, e := slotsBeforeSplit(tx, current, oldZone, cutoff, now)
	if e != nil {
		return next, e
	}
	var anchor wallTime
	if edit.localStart != "" {
		w, ok := parseWallTime(edit.localStart)
		if !ok || w.Year < 2000 {
			return next, invalid("Choose a valid start (YYYY-MM-DDTHH:MM).")
		}
		if at, _ := resolveWallTime(w, zone); !at.After(cutoff) {
			return next, invalid("Choose a start after now and after the meetings of this series that already took place or were moved: after " + cutoff.In(zone).Format(wallTimeLayout) + ".")
		}
		anchor = w
	} else {
		// The next meeting the edited rule generates, in phase with the
		// series' first date and at its time of day.
		from, ok := parseWallTime(current.LocalStart)
		if !ok {
			return next, invalid("Choose a valid start (YYYY-MM-DDTHH:MM).")
		}
		if rec.Frequency == "weekly" && len(rec.ByDay) == 0 {
			rec.ByDay = []string{weekdayCode(from.naive().Weekday())}
		}
		found := false
		horizon := wallFrom(cutoff.In(zone)).naive().AddDate(0, 0, maxMeetingSpanDays)
		walkRecurrence(from, rec, horizon, func(t time.Time) bool {
			if at, _ := resolveWallTime(wallFrom(t), zone); at.After(cutoff) {
				anchor, found = wallFrom(t), true
				return false
			}
			return true
		})
		if !found {
			return next, invalid("The changed series has no meetings after now.")
		}
	}
	if rec.Count > 0 {
		remaining := rec.Count - len(history) - len(kept)
		if remaining < 1 {
			return next, invalid(fmt.Sprintf("This series already had %d meetings. Choose more meetings or a last date.", len(history)+len(kept)))
		}
		rec.Count = remaining
	}
	if e := rec.normalize(anchor); e != nil {
		return next, e
	}
	// End the current series at its last slot before the split: the last held
	// slot, or a later slot that stays with it (kept); all are <= cutoff < the
	// new anchor.
	last := history[len(history)-1]
	keptIDs := []string{}
	for _, o := range append(append([]ConnectMeetingOccurrence(nil), history...), kept...) {
		if o.RecurrenceLocal > last.RecurrenceLocal {
			last = o
		}
	}
	for _, o := range kept {
		keptIDs = append(keptIDs, o.ID)
	}
	ended := meetingRecurrenceOf(current)
	if ended == nil {
		return next, invalid("This series has no repeat rule.")
	}
	lastWall, _ := parseWallTime(last.RecurrenceLocal)
	lastAt, _ := resolveWallTime(lastWall, oldZone)
	ended.Count, ended.Until = 0, lastWall.date()
	endedRaw, _ := json.Marshal(ended)
	stamp := now.Format(time.RFC3339Nano)
	next = ConnectMeeting{ID: newID("mtg"), CompanyID: current.CompanyID, ConversationID: current.ConversationID, OrganizerID: current.OrganizerID, PreviousSeriesID: current.ID,
		Title: edit.next.Title, Description: edit.next.Description, Kind: "recurring", CallKind: current.CallKind, TimeZone: edit.next.TimeZone, LocalStart: anchor.String(), DurationMinutes: edit.next.DurationMinutes,
		ReminderMinutes: edit.next.ReminderMinutes, State: meetingScheduled, Version: 1, Sequence: 0, CreatedAt: stamp, UpdatedAt: stamp, ProjectID: edit.next.ProjectID,
		TakeMinutes: edit.next.TakeMinutes}
	next.RetryKey, next.RequestHash = "series:"+next.ID, "series"
	raw, _ := json.Marshal(rec)
	next.Recurrence = string(raw)
	sequence := current.Sequence + 1
	// The exceptions of the occurrences about to be removed carry over to the
	// new series (read before they are removed).
	exceptions, e := futureExceptions(tx, current, keptIDs, now)
	if e != nil {
		return next, e
	}
	removing := func() *gorm.DB {
		q := tx.Model(&ConnectMeetingOccurrence{}).Where("company_id=? AND meeting_id=? AND state<>? AND start_at>? AND call_id=''", current.CompanyID, current.ID, meetingRemoved, now)
		if len(keptIDs) > 0 {
			q = q.Where("id NOT IN ?", keptIDs)
		}
		return q
	}
	// T037: the ids are read first (same filter, same transaction) so the
	// guests and links of every occurrence the split removes end for good.
	var removedIDs []string
	if e := removing().Order("id").Pluck("id", &removedIDs).Error; e != nil {
		return next, e
	}
	if e := removing().
		Updates(map[string]any{"state": meetingRemoved, "version": gorm.Expr("version+1"), "sequence": sequence, "reminder_at": nil, "reminder_lease_token": "", "reminder_lease_until": nil}).Error; e != nil {
		return next, e
	}
	for _, id := range removedIDs {
		if e := endOccurrenceGuests(tx, id, "occurrence_removed"); e != nil {
			return next, e
		}
	}
	if e := tx.Model(&ConnectMeeting{}).Where("id=? AND version=?", current.ID, current.Version).Updates(map[string]any{"recurrence": string(endedRaw), "rrule": ended.rrule(lastAt),
		"next_series_id": next.ID, "version": current.Version + 1, "sequence": sequence, "updated_at": stamp}).Error; e != nil {
		return next, e
	}
	if e := createMeetingRow(tx, &next); e != nil {
		return next, e
	}
	if e := scheduleOccurrences(tx, &next, now); e != nil {
		return next, e
	}
	if e := tx.Model(&ConnectMeeting{}).Where("id=?", next.ID).Update("rrule", next.RRule).Error; e != nil {
		return next, e
	}
	// Attendees carry over and answer again: the time or rule changed.
	attendees := []string{}
	if edit.invitees != nil {
		attendees = *edit.invitees
	} else if e := tx.Model(&ConnectMeetingInvitee{}).Where("company_id=? AND meeting_id=? AND role=?", current.CompanyID, current.ID, "attendee").Order("user_id").Pluck("user_id", &attendees).Error; e != nil {
		return next, e
	}
	rows := []ConnectMeetingInvitee{{MeetingID: next.ID, UserID: next.OrganizerID, CompanyID: next.CompanyID, Role: "organizer", Response: meetingAccepted, Version: 1, UpdatedAt: stamp}}
	for _, id := range attendees {
		if id != next.OrganizerID {
			rows = append(rows, ConnectMeetingInvitee{MeetingID: next.ID, UserID: id, CompanyID: next.CompanyID, Role: "attendee", Response: meetingNeedsAction, Version: 1, UpdatedAt: stamp})
		}
	}
	if e := tx.Create(&rows).Error; e != nil {
		return next, e
	}
	people := map[string]bool{}
	for _, row := range rows {
		people[row.UserID] = true
	}
	carried, dropped, e := carryExceptions(tx, a, current, next, exceptions, people, edit.localStart != "", now)
	if e != nil {
		return next, e
	}
	if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_split", map[string]any{"version": current.Version, "rrule": current.RRule},
		map[string]any{"version": current.Version + 1, "rrule": ended.rrule(lastAt), "nextSeriesId": next.ID, "sequence": sequence, "carriedExceptions": carried, "droppedExceptions": dropped, "keptOccurrences": len(kept)}); e != nil {
		return next, e
	}
	if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+next.ID, "connect_meeting_created", nil, map[string]any{"conversationId": next.ConversationID, "kind": next.Kind, "timeZone": next.TimeZone,
		"localStart": next.LocalStart, "rrule": next.RRule, "invitees": len(rows) - 1, "previousSeriesId": current.ID}); e != nil {
		return next, e
	}
	return next, s.deliverMeetingInvitations(tx, a, next.ID, attendees)
}

// seriesException is a future occurrence of a series that differs from what
// its rule generates: cancelled, moved, or answered on its own.
type seriesException struct {
	Occurrence ConnectMeetingOccurrence
	Answers    []ConnectMeetingResponse
}

// futureOccurrences lists the occurrences of m that are not history (not
// started, no call) and not removed, except the ones named in skip.
func futureOccurrences(tx *gorm.DB, m ConnectMeeting, skip []string, now time.Time) ([]ConnectMeetingOccurrence, error) {
	q := tx.Where("company_id=? AND meeting_id=? AND state<>? AND start_at>? AND call_id=''", m.CompanyID, m.ID, meetingRemoved, now)
	if len(skip) > 0 {
		q = q.Where("id NOT IN ?", skip)
	}
	var rows []ConnectMeetingOccurrence
	return rows, q.Order("recurrence_local, id").Find(&rows).Error
}

// slotsBeforeSplit: the occurrences of m that are not history but whose slot
// (the rule wall time, resolved in the series zone) is not after threshold.
// They were moved to a later time (or the threshold is a meeting that started
// early); they stay with the old series.
func slotsBeforeSplit(tx *gorm.DB, m ConnectMeeting, zone *time.Location, threshold, now time.Time) ([]ConnectMeetingOccurrence, error) {
	rows, e := futureOccurrences(tx, m, nil, now)
	if e != nil {
		return nil, e
	}
	out := []ConnectMeetingOccurrence{}
	for _, o := range rows {
		w, ok := parseWallTime(o.RecurrenceLocal)
		if !ok {
			continue
		}
		if at, _ := resolveWallTime(w, zone); !at.After(threshold) {
			out = append(out, o)
		}
	}
	return out, nil
}

// futureExceptions lists the exceptions among the future (not history)
// occurrences of m that leave it (skip: those that stay).
func futureExceptions(tx *gorm.DB, m ConnectMeeting, skip []string, now time.Time) ([]seriesException, error) {
	rows, e := futureOccurrences(tx, m, skip, now)
	if e != nil {
		return nil, e
	}
	if len(rows) == 0 {
		return nil, nil
	}
	ids := make([]string, 0, len(rows))
	for _, o := range rows {
		ids = append(ids, o.ID)
	}
	var answers []ConnectMeetingResponse
	if e := tx.Where("company_id=? AND meeting_id=? AND occurrence_id IN ?", m.CompanyID, m.ID, ids).Order("occurrence_id, user_id").Find(&answers).Error; e != nil {
		return nil, e
	}
	byOccurrence := map[string][]ConnectMeetingResponse{}
	for _, r := range answers {
		byOccurrence[r.OccurrenceID] = append(byOccurrence[r.OccurrenceID], r)
	}
	out := []seriesException{}
	for _, o := range rows {
		if o.State == meetingCancelled || o.Overridden || len(byOccurrence[o.ID]) > 0 {
			out = append(out, seriesException{Occurrence: o, Answers: byOccurrence[o.ID]})
		}
	}
	return out, nil
}

// carryExceptions applies the exceptions of the ended series to the
// occurrence of the new one on the same civil date of its slot (each in its
// series' zone; a rule generates at most one occurrence per date, so a new
// time of day or zone keeps the exceptions):
//   - a cancelled occurrence stays cancelled, with no reminder;
//   - a moved occurrence keeps its moved start and end (and zone), with a
//     reminder for that time, unless the edit itself set that occurrence's
//     time: an explicit new first start on its date (then it takes the new
//     first start and its own answers, given for the moved time, are not
//     kept);
//   - per-occurrence answers are copied for the people still invited.
//
// An exception on a date the new rule generates nothing on is dropped and
// audited (connect_meeting_exception_dropped), as is a move the edit reset.
func carryExceptions(tx *gorm.DB, a *conversationScope, current, next ConnectMeeting, exceptions []seriesException, people map[string]bool, explicitStart bool, now time.Time) (int, int, error) {
	if len(exceptions) == 0 {
		return 0, 0, nil
	}
	var rows []ConnectMeetingOccurrence
	if e := tx.Where("company_id=? AND meeting_id=?", next.CompanyID, next.ID).Find(&rows).Error; e != nil {
		return 0, 0, e
	}
	byDate := map[string]ConnectMeetingOccurrence{}
	for _, o := range rows {
		byDate[slotDate(o.RecurrenceLocal)] = o
	}
	stamp := now.Format(time.RFC3339Nano)
	carried, dropped := 0, 0
	drop := func(old ConnectMeetingOccurrence, answers int, reason string) error {
		dropped++
		return connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_exception_dropped",
			map[string]any{"occurrenceId": old.ID, "recurrenceLocal": old.RecurrenceLocal, "state": old.State, "moved": old.Overridden, "localStart": old.LocalStart, "answers": answers},
			map[string]any{"nextSeriesId": next.ID, "reason": reason})
	}
	for _, x := range exceptions {
		old := x.Occurrence
		target, found := byDate[slotDate(old.RecurrenceLocal)]
		if !found {
			if e := drop(old, len(x.Answers), "not_generated"); e != nil {
				return 0, 0, e
			}
			continue
		}
		reset := old.Overridden && old.State != meetingCancelled && explicitStart && target.RecurrenceLocal == next.LocalStart
		updates := map[string]any{}
		start := target.StartAt
		if old.Overridden && !reset {
			updates["time_zone"], updates["local_start"], updates["start_at"], updates["end_at"], updates["resolution"], updates["overridden"] = old.TimeZone, old.LocalStart, old.StartAt, old.EndAt, old.Resolution, true
			start = old.StartAt
		}
		if old.State == meetingCancelled {
			updates["state"], updates["reminder_at"] = meetingCancelled, nil
		} else if old.Overridden && !reset {
			updates["reminder_at"] = meetingReminderAt(start, next.ReminderMinutes, now)
		}
		if len(updates) > 0 {
			if e := tx.Model(&ConnectMeetingOccurrence{}).Where("id=?", target.ID).Updates(updates).Error; e != nil {
				return 0, 0, e
			}
		}
		if reset {
			// The edit chose this meeting's time: the move and the answers given
			// to the moved time do not apply any more.
			if e := drop(old, len(x.Answers), "edited"); e != nil {
				return 0, 0, e
			}
			continue
		}
		for _, r := range x.Answers {
			if !people[r.UserID] {
				continue
			}
			if e := tx.Create(&ConnectMeetingResponse{OccurrenceID: target.ID, UserID: r.UserID, CompanyID: next.CompanyID, MeetingID: next.ID, Response: r.Response, UpdatedAt: stamp}).Error; e != nil {
				return 0, 0, e
			}
		}
		carried++
	}
	return carried, dropped, nil
}

// slotDate is the civil date (YYYY-MM-DD) of a recurrence wall time.
func slotDate(local string) string {
	if len(local) < 10 {
		return local
	}
	return local[:10]
}
