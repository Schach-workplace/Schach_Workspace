package platform

import (
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
)

// T036.04: ICS export (RFC 5545) of one meeting for the caller.
//
// One VEVENT per series (UID <meeting id>@schach.connect) with DTSTART in the
// meeting's IANA zone, DURATION and the canonical RRULE; cancelled single
// occurrences are EXDATEs (by their original RECURRENCE-ID wall time) and
// rescheduled ones are override VEVENTs with the same UID and a
// RECURRENCE-ID. Every component carries the series SEQUENCE, which rises
// with every update or cancellation, so an importing calendar replaces what
// it has. A VTIMEZONE built from the server's tzdata covers the span of the
// series, so clients do not depend on their own zone database. A cancelled
// series is exported with STATUS:CANCELLED.
//
// No addresses of people are exported (no ORGANIZER/ATTENDEE mailto: URIs):
// the file is a personal calendar copy, not an iTIP scheduling message.

func (s *Server) meetingICS(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var body string
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var current ConnectMeeting
		if a.previewOnly() || tx.First(&current, "company_id=? AND id=? AND conversation_id=?", a.CompanyID, m.ID, a.Conversation.ID).Error != nil {
			return missing()
		}
		chain, e := meetingSeriesChain(tx, current)
		if e != nil {
			return e
		}
		body, e = meetingCalendar(chain, time.Now().UTC())
		return e
	})
	if e != nil {
		return e
	}
	w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="meeting.ics"`)
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(200)
	_, e = w.Write([]byte(body))
	return e
}

// meetingSeries is one series of a meeting and its stored occurrences.
type meetingSeries struct {
	Meeting     ConnectMeeting
	Occurrences []ConnectMeetingOccurrence
}

// maxMeetingChain bounds how many linked series ("this and following" edits)
// one export follows.
const maxMeetingChain = 50

// meetingSeriesChain is current with every series it was split from or into,
// oldest first, all in the same room.
func meetingSeriesChain(tx *gorm.DB, current ConnectMeeting) ([]meetingSeries, error) {
	chain := []ConnectMeeting{current}
	seen := map[string]bool{current.ID: true}
	link := func(id string) (ConnectMeeting, bool, error) {
		var m ConnectMeeting
		if id == "" || seen[id] || len(seen) >= maxMeetingChain {
			return m, false, nil
		}
		e := tx.First(&m, "company_id=? AND conversation_id=? AND id=?", current.CompanyID, current.ConversationID, id).Error
		if e == gorm.ErrRecordNotFound {
			return m, false, nil
		}
		if e != nil {
			return m, false, e
		}
		seen[id] = true
		return m, true, nil
	}
	for {
		m, ok, e := link(chain[0].PreviousSeriesID)
		if e != nil {
			return nil, e
		}
		if !ok {
			break
		}
		chain = append([]ConnectMeeting{m}, chain...)
	}
	for {
		m, ok, e := link(chain[len(chain)-1].NextSeriesID)
		if e != nil {
			return nil, e
		}
		if !ok {
			break
		}
		chain = append(chain, m)
	}
	out := make([]meetingSeries, 0, len(chain))
	for _, m := range chain {
		var rows []ConnectMeetingOccurrence
		if e := tx.Where("company_id=? AND meeting_id=?", m.CompanyID, m.ID).Order("start_at, id").Find(&rows).Error; e != nil {
			return nil, e
		}
		out = append(out, meetingSeries{Meeting: m, Occurrences: rows})
	}
	return out, nil
}

// icsText escapes a TEXT value (RFC 5545 3.3.11).
func icsText(v string) string {
	v = strings.ReplaceAll(v, "\\", "\\\\")
	v = strings.ReplaceAll(v, ";", "\\;")
	v = strings.ReplaceAll(v, ",", "\\,")
	v = strings.ReplaceAll(v, "\r\n", "\\n")
	v = strings.ReplaceAll(v, "\n", "\\n")
	return strings.ReplaceAll(v, "\r", "\\n")
}

// icsFold folds a content line at 75 octets without splitting a UTF-8
// character (RFC 5545 3.1).
func icsFold(line string) string {
	var b strings.Builder
	width := 0
	for _, r := range line {
		size := utf8.RuneLen(r)
		if width+size > 75 {
			b.WriteString("\r\n ")
			width = 1
		}
		b.WriteRune(r)
		width += size
	}
	b.WriteString("\r\n")
	return b.String()
}

func icsLocal(local string) string {
	w, _ := parseWallTime(local)
	return w.naive().Format("20060102T150405")
}

func icsOffset(seconds int) string {
	sign := "+"
	if seconds < 0 {
		sign, seconds = "-", -seconds
	}
	out := fmt.Sprintf("%s%02d%02d", sign, seconds/3600, seconds%3600/60)
	if seconds%60 != 0 {
		out += fmt.Sprintf("%02d", seconds%60)
	}
	return out
}

// icsTimezone emits a VTIMEZONE for zone covering [from, to]: the period in
// effect at from, then one observance per transition (DTSTART in the local
// time before the transition, per RFC 5545 3.6.5).
func icsTimezone(zone *time.Location, from, to time.Time) []string {
	lines := []string{"BEGIN:VTIMEZONE", "TZID:" + zone.String()}
	observance := func(start time.Time, fromOffset int) {
		name, offset := start.In(zone).Zone()
		kind := "STANDARD"
		if start.In(zone).IsDST() {
			kind = "DAYLIGHT"
		}
		local := start.Add(time.Duration(fromOffset) * time.Second).UTC().Format("20060102T150405")
		lines = append(lines, "BEGIN:"+kind, "DTSTART:"+local, "TZOFFSETFROM:"+icsOffset(fromOffset), "TZOFFSETTO:"+icsOffset(offset))
		if name != "" && !strings.HasPrefix(name, "+") && !strings.HasPrefix(name, "-") {
			lines = append(lines, "TZNAME:"+icsText(name))
		}
		lines = append(lines, "END:"+kind)
	}
	cursor := from
	_, offset := cursor.In(zone).Zone()
	observance(cursor, offset)
	for i := 0; i < 64; i++ {
		_, end := cursor.In(zone).ZoneBounds()
		if end.IsZero() || end.After(to) || !end.After(cursor) {
			break
		}
		_, before := end.Add(-time.Second).In(zone).Zone()
		observance(end, before)
		cursor = end
	}
	return append(lines, "END:VTIMEZONE")
}

// meetingCalendar renders the ICS document of a meeting: one VEVENT master
// per series (a "this and following" edit makes a new series with its own
// UID; the old one ends with its RRULE UNTIL), deterministic for a given stamp
// so tests compare it exactly. EXDATE and RECURRENCE-ID lines are written only
// for wall times their own series' rule generates.
func meetingCalendar(chain []meetingSeries, stamp time.Time) (string, error) {
	dtstamp := stamp.UTC().Format("20060102T150405Z")
	var first, last time.Time
	zones := map[string]bool{}
	for _, series := range chain {
		m := series.Meeting
		zone, e := loadMeetingZone(m.TimeZone)
		if e != nil {
			return "", e
		}
		w, _ := parseWallTime(m.LocalStart)
		start, _ := resolveWallTime(w, zone)
		spans := []time.Time{start, start.Add(time.Duration(m.DurationMinutes) * time.Minute)}
		for _, o := range series.Occurrences {
			spans = append(spans, o.StartAt, o.EndAt)
			zones[o.TimeZone] = true
		}
		for _, t := range spans {
			if first.IsZero() || t.Before(first) {
				first = t
			}
			if t.After(last) {
				last = t
			}
		}
		zones[m.TimeZone] = true
	}
	lines := []string{"BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Schach//Connect Meetings//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"}
	names := make([]string, 0, len(zones))
	for name := range zones {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		z, e := loadMeetingZone(name)
		if e != nil {
			return "", e
		}
		lines = append(lines, icsTimezone(z, first.AddDate(0, 0, -1), last.AddDate(0, 0, 1))...)
	}
	for _, series := range chain {
		events, e := seriesEvents(series.Meeting, series.Occurrences, dtstamp)
		if e != nil {
			return "", e
		}
		lines = append(lines, events...)
	}
	lines = append(lines, "END:VCALENDAR")
	var b strings.Builder
	for _, line := range lines {
		b.WriteString(icsFold(line))
	}
	return b.String(), nil
}

// seriesEvents is the VEVENT master of one series and its overrides.
func seriesEvents(m ConnectMeeting, occurrences []ConnectMeetingOccurrence, dtstamp string) ([]string, error) {
	uid := m.ID + "@schach.connect"
	status := "CONFIRMED"
	if m.State == meetingCancelled {
		status = "CANCELLED"
	}
	sequence := fmt.Sprintf("SEQUENCE:%d", m.Sequence)
	event := func(extra ...string) []string {
		out := []string{"BEGIN:VEVENT", "UID:" + uid, "DTSTAMP:" + dtstamp, sequence}
		out = append(out, extra...)
		out = append(out, "SUMMARY:"+icsText(m.Title))
		if m.Description != "" {
			out = append(out, "DESCRIPTION:"+icsText(m.Description))
		}
		return append(out, "END:VEVENT")
	}
	visible := []ConnectMeetingOccurrence{}
	for _, o := range occurrences {
		if o.State != meetingRemoved {
			visible = append(visible, o)
		}
	}
	master := []string{"DTSTART;TZID=" + m.TimeZone + ":" + icsLocal(m.LocalStart), fmt.Sprintf("DURATION:PT%dM", m.DurationMinutes)}
	if m.RRule == "" {
		if len(visible) == 1 {
			// A single meeting is its one occurrence, wherever it was moved.
			o := visible[0]
			master = []string{"DTSTART;TZID=" + o.TimeZone + ":" + icsLocal(o.LocalStart), fmt.Sprintf("DURATION:PT%dM", int(o.EndAt.Sub(o.StartAt)/time.Minute))}
			if o.State == meetingCancelled {
				status = "CANCELLED"
			}
		}
		master = append(master, "STATUS:"+status)
		return event(master...), nil
	}
	// The wall times this series' own rule generates.
	generated := map[string]bool{}
	if plans, e := planOccurrences(m, meetingRecurrenceOf(m)); e == nil {
		for _, p := range plans {
			generated[p.local] = true
		}
	} else {
		// A rule this release no longer accepts: trust the stored rows.
		for _, o := range occurrences {
			generated[o.RecurrenceLocal] = true
		}
	}
	master = append(master, "RRULE:"+m.RRule)
	if m.State != meetingCancelled {
		for _, o := range occurrences {
			// A generated wall time that is not held at all (cancelled, or
			// removed by an edit) is excluded from the rule.
			if generated[o.RecurrenceLocal] && o.State != meetingScheduled {
				master = append(master, "EXDATE;TZID="+m.TimeZone+":"+icsLocal(o.RecurrenceLocal))
			}
		}
	}
	master = append(master, "STATUS:"+status)
	out := event(master...)
	if m.State == meetingCancelled {
		return out, nil
	}
	for _, o := range occurrences {
		if !o.Overridden || o.State != meetingScheduled || !generated[o.RecurrenceLocal] {
			continue
		}
		minutes := int(o.EndAt.Sub(o.StartAt) / time.Minute)
		out = append(out, event(
			"RECURRENCE-ID;TZID="+m.TimeZone+":"+icsLocal(o.RecurrenceLocal),
			"DTSTART;TZID="+o.TimeZone+":"+icsLocal(o.LocalStart),
			fmt.Sprintf("DURATION:PT%dM", minutes),
			"STATUS:CONFIRMED")...)
	}
	return out, nil
}
