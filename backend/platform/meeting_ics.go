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
		var occurrences []ConnectMeetingOccurrence
		if e := tx.Where("company_id=? AND meeting_id=? AND state<>?", a.CompanyID, current.ID, meetingRemoved).Order("start_at, id").Find(&occurrences).Error; e != nil {
			return e
		}
		var e error
		body, e = meetingCalendar(current, occurrences, time.Now().UTC())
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

// meetingCalendar renders the ICS document of m (deterministic for a given
// stamp, so tests compare it exactly).
func meetingCalendar(m ConnectMeeting, occurrences []ConnectMeetingOccurrence, stamp time.Time) (string, error) {
	zone, e := loadMeetingZone(m.TimeZone)
	if e != nil {
		return "", e
	}
	uid := m.ID + "@schach.connect"
	dtstamp := stamp.UTC().Format("20060102T150405Z")
	status := "CONFIRMED"
	if m.State == meetingCancelled {
		status = "CANCELLED"
	}
	series, _ := parseWallTime(m.LocalStart)
	seriesStart, _ := resolveWallTime(series, zone)
	first, last := seriesStart, seriesStart.Add(time.Duration(m.DurationMinutes)*time.Minute)
	zones := map[string]bool{m.TimeZone: true}
	for _, o := range occurrences {
		if o.StartAt.Before(first) {
			first = o.StartAt
		}
		if o.EndAt.After(last) {
			last = o.EndAt
		}
		zones[o.TimeZone] = true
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
	duration := fmt.Sprintf("PT%dM", m.DurationMinutes)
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
	master := []string{"DTSTART;TZID=" + m.TimeZone + ":" + icsLocal(m.LocalStart), "DURATION:" + duration}
	if m.RRule != "" {
		master = append(master, "RRULE:"+m.RRule)
	} else if len(occurrences) == 1 {
		// A single meeting is its one occurrence, wherever it was moved.
		o := occurrences[0]
		master = []string{"DTSTART;TZID=" + o.TimeZone + ":" + icsLocal(o.LocalStart), fmt.Sprintf("DURATION:PT%dM", int(o.EndAt.Sub(o.StartAt)/time.Minute))}
		if o.State == meetingCancelled {
			status = "CANCELLED"
		}
	}
	for _, o := range occurrences {
		if o.State == meetingCancelled && m.RRule != "" && m.State != meetingCancelled {
			master = append(master, "EXDATE;TZID="+m.TimeZone+":"+icsLocal(o.RecurrenceLocal))
		}
	}
	master = append(master, "STATUS:"+status)
	lines = append(lines, event(master...)...)
	for _, o := range occurrences {
		if m.RRule == "" || !o.Overridden || o.State != meetingScheduled || m.State == meetingCancelled {
			continue
		}
		minutes := int(o.EndAt.Sub(o.StartAt) / time.Minute)
		lines = append(lines, event(
			"RECURRENCE-ID;TZID="+m.TimeZone+":"+icsLocal(o.RecurrenceLocal),
			"DTSTART;TZID="+o.TimeZone+":"+icsLocal(o.LocalStart),
			fmt.Sprintf("DURATION:PT%dM", minutes),
			"STATUS:CONFIRMED")...)
	}
	lines = append(lines, "END:VCALENDAR")
	var b strings.Builder
	for _, line := range lines {
		b.WriteString(icsFold(line))
	}
	return b.String(), nil
}
