package platform

import (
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
	byLocal := map[string]*ConnectMeetingOccurrence{}
	for i := range existing {
		byLocal[existing[i].RecurrenceLocal] = &existing[i]
	}
	kept := map[string]bool{}
	for _, p := range plans {
		kept[p.local] = true
		o, found := byLocal[p.local]
		if !found {
			row := ConnectMeetingOccurrence{ID: newID("mocc"), CompanyID: m.CompanyID, MeetingID: m.ID, ConversationID: m.ConversationID, RecurrenceLocal: p.local, TimeZone: m.TimeZone,
				LocalStart: p.local, StartAt: p.start, EndAt: p.end, Resolution: p.resolution, State: meetingScheduled, Version: 1, Sequence: m.Sequence,
				ReminderAt: meetingReminderAt(p.start, m.ReminderMinutes, now)}
			if e := tx.Create(&row).Error; e != nil {
				return e
			}
			continue
		}
		if !o.StartAt.After(now) || o.CallID != "" {
			continue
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
		if o.State != meetingCancelled {
			updates["reminder_at"] = meetingReminderAt(start, m.ReminderMinutes, now)
		}
		changed := o.State == meetingRemoved || (!o.Overridden && (!o.StartAt.Equal(p.start) || !o.EndAt.Equal(p.end) || o.TimeZone != m.TimeZone))
		if changed {
			updates["version"], updates["sequence"] = o.Version+1, m.Sequence
		}
		if e := tx.Model(&ConnectMeetingOccurrence{}).Where("id=?", o.ID).Updates(updates).Error; e != nil {
			return e
		}
	}
	for _, o := range existing {
		if kept[o.RecurrenceLocal] || o.State == meetingRemoved || !o.StartAt.After(now) || o.CallID != "" {
			continue
		}
		if e := tx.Model(&ConnectMeetingOccurrence{}).Where("id=?", o.ID).Updates(map[string]any{"state": meetingRemoved, "version": o.Version + 1, "sequence": m.Sequence,
			"reminder_at": nil, "reminder_lease_token": "", "reminder_lease_until": nil}).Error; e != nil {
			return e
		}
	}
	return nil
}
